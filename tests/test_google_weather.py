"""Google Weather lookups, with Google replaced by a stand-in."""

import httpx
import pytest

from server import google_weather
from server.app import create_app
from server.config import Config
from tests.clients import local_client, remote_client

ANSWER = {
    "currentTime": "2026-12-06T15:00:00Z",
    "temperature": {"degrees": 11.2},
    "feelsLikeTemperature": {"degrees": 9.8},
    "relativeHumidity": 71,
    "weatherCondition": {"description": {"text": "Partly cloudy"}},
}


@pytest.fixture
def google(monkeypatch):
    calls = []

    def get(url, params, headers, timeout):
        calls.append(params)
        return httpx.Response(200, json=ANSWER)

    monkeypatch.setenv("GOOGLE_WEATHER_API_KEY", "key")
    monkeypatch.setattr(google_weather.httpx, "get", get)
    monkeypatch.setattr(google_weather, "_cache", {})
    monkeypatch.setattr(google_weather, "_other_lookups", google_weather.deque())
    return calls


@pytest.fixture
def config(tmp_path):
    c = Config()
    c.server.db_path = str(tmp_path / "g.db")
    return c


def test_reads_the_answer(google):
    weather = google_weather.fetch_current_weather(40.5, -74.4, station=True)
    assert weather["available"] and weather["temperature_c"] == 11.2
    assert weather["condition"] == "Partly cloudy"


def test_cached_and_rounded(google):
    for latitude in (40.501, 40.502, 40.5049):
        google_weather.fetch_current_weather(latitude, -74.447, station=True)
    assert len(google) == 1
    assert google[0]["location.latitude"] == 40.5


def test_other_places_are_limited(google, monkeypatch):
    monkeypatch.setattr(google_weather, "OTHER_PLACES_PER_HOUR", 3)
    results = [
        google_weather.fetch_current_weather(10 + i, 10, station=False)
        for i in range(5)
    ]
    assert [r["available"] for r in results] == [True] * 3 + [False] * 2
    assert len(google) == 3
    # The station itself is never refused.
    assert google_weather.fetch_current_weather(40.5, -74.4, station=True)["available"]


@pytest.mark.parametrize(
    ("status", "body"), [(500, {}), (200, {"nothing": 1}), (200, {"temperature": {}})]
)
def test_bad_answers(google, monkeypatch, status, body):
    monkeypatch.setattr(
        google_weather.httpx, "get", lambda *a, **k: httpx.Response(status, json=body)
    )
    assert not google_weather.fetch_current_weather(1, 2, station=True)["available"]


def test_no_key(google, monkeypatch):
    monkeypatch.delenv("GOOGLE_WEATHER_API_KEY")
    weather = google_weather.fetch_current_weather(1, 2, station=True)
    assert weather == {"available": False, "error": "Google Weather API key is not configured."}
    assert google == []


def test_station_coordinates_stay_private(google, config):
    with remote_client(create_app(config)) as viewer:
        weather = viewer.get("/api/weather").json()
    assert weather["available"]
    assert weather["latitude"] is weather["longitude"] is None
    with local_client(create_app(config)) as owner:
        assert owner.get("/api/weather").json()["latitude"] == 40.5


def test_needs_both_coordinates(google, config):
    with local_client(create_app(config)) as client:
        assert client.get("/api/weather?latitude=1").status_code == 422
        assert client.get("/api/weather?latitude=91&longitude=0").status_code == 422
