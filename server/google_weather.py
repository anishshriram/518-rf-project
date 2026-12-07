"""Current conditions from Google's Weather API, for comparison with the tag.

Each lookup may be billed to the key's owner, so answers are kept for 5 minutes,
coordinates are rounded to about 1 km, and lookups for places other than the
station are limited per hour.
"""

import os
import threading
import time
from collections import deque
from datetime import datetime, timezone

import httpx

CURRENT_CONDITIONS_URL = "https://weather.googleapis.com/v1/currentConditions:lookup"
CACHE_S = 300
OTHER_PLACES_PER_HOUR = 30
DIGITS = 2  # about 1 km

_lock = threading.Lock()
_cache: dict[tuple[float, float], tuple[float, dict]] = {}
_other_lookups: deque[float] = deque()


def fetch_current_weather(latitude: float, longitude: float, station: bool) -> dict:
    """Weather at a place; `station` is False for any other place."""
    key = (round(latitude, DIGITS), round(longitude, DIGITS))
    now = time.monotonic()
    with _lock:
        cached = _cache.get(key)
        if cached and now - cached[0] < CACHE_S:
            return dict(cached[1])
        if not station:
            while _other_lookups and now - _other_lookups[0] >= 3600:
                _other_lookups.popleft()
            if len(_other_lookups) >= OTHER_PLACES_PER_HOUR:
                return _unavailable("Too many weather lookups; try again later.")
            _other_lookups.append(now)
    result = _fetch(*key)
    with _lock:
        if len(_cache) > 500:
            _cache.clear()
        _cache[key] = (now, result)
    return dict(result)


def _unavailable(error: str) -> dict:
    return {"available": False, "error": error}


def _fetch(latitude: float, longitude: float) -> dict:
    api_key = os.environ.get("GOOGLE_WEATHER_API_KEY", "").strip()
    if not api_key:
        return _unavailable("Google Weather API key is not configured.")

    params = {
        "location.latitude": latitude,
        "location.longitude": longitude,
        "unitsSystem": "METRIC",
        "languageCode": "en",
    }
    try:
        response = httpx.get(
            CURRENT_CONDITIONS_URL,
            params=params,
            headers={"X-Goog-Api-Key": api_key},
            timeout=10.0,
        )
    except httpx.HTTPError:
        return _unavailable("Could not connect to Google Weather.")
    if response.status_code != 200:
        return _unavailable(
            f"Google Weather request failed (HTTP {response.status_code})."
        )

    try:
        data = response.json()
        temperature = float(data["temperature"]["degrees"])
        feels_like = data.get("feelsLikeTemperature", {}).get("degrees")
        condition = data.get("weatherCondition", {}).get("description", {}).get("text")
    except (ValueError, KeyError, TypeError, AttributeError):
        return _unavailable("Google Weather returned an unexpected response.")

    return {
        "available": True,
        "provider": "Google Weather",
        "latitude": latitude,
        "longitude": longitude,
        "temperature_c": temperature,
        "feels_like_c": feels_like,
        "relative_humidity_pct": data.get("relativeHumidity"),
        "condition": condition,
        "observed_at": data.get("currentTime"),
        "fetched_at": datetime.now(timezone.utc).isoformat(),
    }
