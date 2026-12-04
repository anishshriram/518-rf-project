import { withUnit, convertDelta, tempUnit } from "./units.js";
const locationText = document.getElementById("weather-location");
const statusText = document.getElementById("google-weather-status");
const temperature = document.getElementById("google-temperature");
const feelsLike = document.getElementById("google-feels-like");
const condition = document.getElementById("google-condition");
const updated = document.getElementById("google-weather-updated");
const locationButton = document.getElementById("use-my-location");
const stationButton = document.getElementById("use-station-location");

let selectedLocation = null;
let requestNumber = 0;
let latestWeather = null;

function renderTemperatures() {
  temperature.textContent = withUnit(latestWeather?.temperature_c);
  feelsLike.textContent = withUnit(latestWeather?.feels_like_c);
  renderComparison();
}

function clearWeather() {
  latestWeather = null;
  temperature.textContent = "—";
  feelsLike.textContent = "—";
  condition.textContent = "—";
  updated.textContent = "";
  renderComparison();
}

async function loadWeather() {
  const currentRequest = ++requestNumber;
  const url = new URL("/api/weather", window.location.origin);

  if (selectedLocation) {
    url.searchParams.set("latitude", selectedLocation.latitude);
    url.searchParams.set("longitude", selectedLocation.longitude);
  }

  statusText.textContent = "Loading Google Weather…";

  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(15000),
    });

    if (!response.ok) {
      throw new Error(`Server returned HTTP ${response.status}.`);
    }

    const weather = await response.json();

    // Ignore a response if the user has since selected another location.
    if (currentRequest !== requestNumber) return;

    if (!weather.available) {
      throw new Error(weather.error || "Google Weather is unavailable.");
    }

    latestWeather = weather;
    renderTemperatures();
    condition.textContent = weather.condition || "—";

    const observed = new Date(weather.observed_at);
    updated.textContent = Number.isNaN(observed.getTime())
      ? ""
      : `Google weather time: ${observed.toLocaleString()}`;

    const coordinates =
      `${weather.latitude.toFixed(4)}, ${weather.longitude.toFixed(4)}`;

    locationText.textContent = selectedLocation
      ? `Using your device location (${coordinates}). Compare with the sensor when it is nearby.`
      : `Using the station’s configured location (${coordinates}).`;

    statusText.textContent = "Weather loaded.";
  } catch (error) {
    if (currentRequest !== requestNumber) return;

    clearWeather();
    latestWeather = null;
    statusText.textContent =
      error.name === "TimeoutError"
        ? "Weather request timed out. Try again shortly."
        : error.message;
        renderComparison();
  }
}

locationButton.addEventListener("click", () => {
  if (!navigator.geolocation) {
    statusText.textContent = "This browser does not support location access.";
    return;
  }

  locationButton.disabled = true;
  statusText.textContent = "Waiting for your location permission…";

  navigator.geolocation.getCurrentPosition(
    (position) => {
      locationButton.disabled = false;
      selectedLocation = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      };
      clearWeather();
      loadWeather();
    },
    (error) => {
      locationButton.disabled = false;
      statusText.textContent =
        error.code === 1
          ? "Location permission was denied. The selected weather location is unchanged."
          : "Could not determine your location. Try again or use station location.";
    },
    {
      enableHighAccuracy: false,
      timeout: 10000,
      maximumAge: 60000,
    },
  );
});

stationButton.addEventListener("click", () => {
  selectedLocation = null;
  clearWeather();
  loadWeather();
});

loadWeather();
setInterval(loadWeather, 300000);
window.addEventListener("temperature-unit-change", renderTemperatures);


const comparison = document.getElementById("weather-comparison");
let latestSensor = null;

function renderComparison() {
  if (!latestWeather) {
    comparison.textContent = "Waiting for Google Weather.";
    return;
  }

  if (!latestSensor || !Number.isFinite(latestSensor.temp_c)) {
    comparison.textContent =
      "Waiting for sensor readings to compare with Google Weather.";
    return;
  }

  if (latestSensor.mode !== "hardware") {
    comparison.textContent =
      "Sensor data is simulated or replayed. Live comparison needs hardware readings.";
    return;
  }

  const sensorTime = latestSensor.last_reading_ms;
  const googleTime = Date.parse(latestWeather.observed_at);
  const now = Date.now();
  const maxAge = 10 * 60 * 1000;

  const times = [sensorTime, googleTime];
  const fresh = times.every(
    (time) =>
      Number.isFinite(time) &&
      Math.abs(now - time) <= maxAge,
  );

  if (!fresh) {
    comparison.textContent =
      "Waiting for recent readings from both sources to compare.";
    return;
  }

  const difference = latestSensor.temp_c - latestWeather.temperature_c;
  const displayedDifference = Math.abs(convertDelta(difference)).toFixed(1);
  const direction = difference >= 0 ? "warmer" : "cooler";

  comparison.textContent =
    `Sensor: ${withUnit(latestSensor.temp_c)}. ` +
    `Google: ${withUnit(latestWeather.temperature_c)}. ` +
    `The sensor reads ${displayedDifference} ${tempUnit()} ${direction} ` +
    "than Google’s reported temperature for the selected location.";
}

async function loadSensorComparison() {
  try {
    const response = await fetch("/api/current", {
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      throw new Error("Sensor request failed.");
    }

    latestSensor = await response.json();
  } catch {
    latestSensor = null;
  }

  renderComparison();
}

loadSensorComparison();
setInterval(loadSensorComparison, 30000);