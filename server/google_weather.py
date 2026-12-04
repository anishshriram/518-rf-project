"""Fetch current conditions from Google's Weather API."""

import os
from datetime import datetime, timezone

import httpx

from functools import lru_cache
import time

CURRENT_CONDITIONS_URL = (
    "https://weather.googleapis.com/v1/currentConditions:lookup"
)


def fetch_current_weather(latitude: float, longitude: float) -> dict:
    return _fetch_cached(
        latitude,
        longitude,
        int(time.monotonic() // 300),
    ).copy()


@lru_cache(maxsize=128)
def _fetch_cached(
    latitude: float,
    longitude: float,
    refresh_window: int,
) -> dict:

    api_key = os.environ.get("GOOGLE_WEATHER_API_KEY", "").strip()

    if not api_key:
        return {
            "available": False,
            "error": "Google Weather API key is not configured.",
        }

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
    except httpx.RequestError:
        return {
            "available": False,
            "error": "Could not connect to Google Weather.",
        }

    if response.status_code != 200:
        return {
            "available": False,
            "error": (
                "Google Weather request failed "
                f"(HTTP {response.status_code})."
            ),
        }

    try:
        data = response.json()
        temperature = data["temperature"]["degrees"]
        feels_like = data.get("feelsLikeTemperature", {}).get("degrees")
        condition = (
            data.get("weatherCondition", {})
            .get("description", {})
            .get("text")
        )
    except (ValueError, KeyError, TypeError, AttributeError):
        return {
            "available": False,
            "error": "Google Weather returned an unexpected response.",
        }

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