# PIP Tag Outdoor Weather Station

A live weather station built on a PIP RF sensor tag and USB receiver
(Rutgers ECE 518, Team 2). The tag broadcasts light, temperature and humidity
about once per second. This project collects those packets, checks and
converts them, stores them in SQLite, works out what the weather is doing, and
shows it on a live dashboard that can be shared safely with anyone.

```
PIP tag ))) radio ))) USB receiver → pip_sense → collector → server → dashboard
                                                   (spool)   (SQLite)  (live)
```

## Contents

- [Features](#features)
- [Requirements](#requirements)
- [Setup](#setup)
- [Running the station](#running-the-station)
- [Simulator and replay](#simulator-and-replay)
- [Sharing the dashboard](#sharing-the-dashboard)
- [How it works](#how-it-works)
- [Data model](#data-model)
- [API](#api)
- [Configuration](#configuration)
- [Google Weather comparison](#google-weather-comparison-optional)
- [Alert emails](#alert-emails-optional)
- [Maintenance](#maintenance)
- [Testing](#testing)
- [Project layout](#project-layout)
- [Troubleshooting](#troubleshooting)

## Features

- **Live dashboard**: current temperature, humidity, dew point, heat index,
  light and sky condition, pushed to the browser as each packet arrives.
- **History**: charts over several time ranges, daily summaries (highs and
  lows, degree days, sunrise and sunset), and CSV export.
- **Events and alerts**: rules that detect conditions such as frost risk, dew,
  a passing front or the sensor sitting in direct sun. Each one explains why it
  was raised. Notifications go to the browser and, optionally, email.
- **Suggestions**: plain-language advice, such as whether to open the windows,
  what to wear, or whether to use sun protection.
- **Data quality**: CRC checks, range and spike checks, and a quality label
  (good, suspect or rejected) on every reading.
- **Sensor health**: signal strength, packet success rate and tag status.
- **Google Weather comparison**: the station's readings next to Google's
  current conditions.
- **Safe sharing**: viewing over Wi-Fi or a public link, with editing limited
  to the station computer.
- **Simulator**: realistic synthetic weather for development and demos.

## Requirements

- Python 3.11 or newer
- macOS or Linux
- For real hardware: the PIP USB receiver, the course's `pip_sense.v2`
  receiver program, and `stdbuf` (macOS: `brew install coreutils`)
- Optional: [Tailscale](https://tailscale.com/download) for a public link, and
  a Google Maps Platform key for the weather comparison

## Setup

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp config.example.toml config.toml
```

Then edit `config.toml`:

| Setting | Set it to |
|---|---|
| `tag.allowed_tx_ids` | The ID on your tag, e.g. `[3416]` |
| `tag.allowed_rx_ids` | Your receiver's ID: the last byte of its MAC address (`00-00-BF` is `191`) |
| `units.temp_scale` | `0.625` for the real PIP tag |
| `units.humidity_scale` | `0.0625` for the real PIP tag |
| `station.latitude`, `station.longitude`, `station.timezone` | Your location |
| `server.ingest_token` | Any long random string, if the dashboard will be shared |

`config.toml` is ignored by git, because it holds the ingest token.

The receiver program is expected in `PIPtagCode/ReceiverCode/`. Set
`RECV_DIR` to use another folder.

## Running the station

```bash
scripts/run_mac.sh        # macOS, no sudo needed
scripts/run_linux.sh      # Linux; set RECV_DIR first, and pip_sense runs as root
```

These start the server, then pipe the receiver's output into the collector.
`run_mac.sh` also keeps the Mac awake while it runs. Wait for
`Uvicorn running on …`, then open:

- Dashboard: http://127.0.0.1:8000
- History and export: http://127.0.0.1:8000/history.html
- Settings (station computer only): http://127.0.0.1:8000/settings.html
- Interactive API documentation: http://127.0.0.1:8000/docs

Press Ctrl-C to stop. Packets the server has not accepted yet are kept in the
spool and sent on the next run.

To check the hardware without starting the station:

```bash
stdbuf -o0 PIPtagCode/ReceiverCode/pip_sense.v2 l l \
  | python -m scripts.probe_tag --seconds 60 --tag 3416
```

It decodes the packets directly and reports PASS or FAIL for the packet rate,
value ranges and battery. `scripts/record.sh` saves the raw receiver output to
`logs/` without running the server.

## Simulator and replay

```bash
scripts/run_sim.sh SCENARIO SPEED [simulator options]
scripts/run_sim.sh normal 60 --tx 3416   # one simulated hour per minute
```

Scenarios:

| Scenario | What it simulates |
|---|---|
| `normal` | Ordinary days and nights |
| `cold_front` | A front passing through |
| `frost_night` | A clear, cold night |
| `heat_wave` | Hot, humid days |
| `storm` | A dark, humid storm |
| `fog_morning` | Fog at dawn |
| `night_activity` | A brief light at night, e.g. a flashlight |
| `tag_dies` | The tag stops sending |
| `sun_exposed` | The sensor in direct sun |
| `suggestions` | Cool, clear conditions that trigger the suggestions |

Useful options:

- `--tx ID`: the tag ID to send as. The default is `3378`. Use your
  configured ID, or every packet is ignored as foreign.
- `--start 2026-11-20T06:00`: the simulated start time.
- `--duration SECONDS`: stop after this much simulated time.
- `--seed N`: make a run repeatable.
- `--noise-rate` and `--drop-rate`: the share of corrupted and lost packets.

Simulated data goes to `data/simulator.db`, which is recreated on every run.
It never touches the real database.

To replay a recorded log through the real pipeline:

```bash
python -m collector.collector --replay logs/2026-12-01.log --speed 10 --source replay
```

## Sharing the dashboard

```bash
scripts/share.sh          # print the links
scripts/share.sh public   # also open a public HTTPS link (Ctrl-C closes it)
```

| Viewer | Needs | Can |
|---|---|---|
| The station computer | Nothing | View and edit |
| A device on the same Wi-Fi | `host = "0.0.0.0"` in `config.toml` | View only |
| Anyone with the link | Tailscale with Funnel allowed on your account | View only |

Only a request made directly on the station computer can change settings,
acknowledge alerts or send test alerts. Everyone else gets a read-only page,
and the station's coordinates are hidden from them. With the default ingest
token, the server refuses data from other computers. At most 100 live viewers
are served at once.

## How it works

**Two processes.**

- **Collector** (`collector/`): reads each line printed by `pip_sense`,
  parses it and sends packets to the server in batches over HTTP. If the server
  is unreachable, batches are written to a disk spool (`data/spool.jsonl`) and
  resent later. Delivery is at-least-once, and duplicates are ignored. A server
  restart loses no data.
- **Server** (`server/`, FastAPI on uvicorn): stores, analyses and serves the
  data.

**Inside the server.**

1. **Ingest**: checks the token, stores every raw packet, then converts the
   accepted ones. Temperature and humidity arrive ×16. Negative temperatures
   arrive as large unsigned numbers and are wrapped back into negatives. Each
   reading then passes range and spike checks.
2. **Analyse**:
   - `derive`: dew point, heat index and absolute humidity.
   - `sun`: sun position and sunrise and sunset.
   - `calibration`: learns the light sensor's dark and bright levels to
     judge the sky.
   - `aggregates` and `daily`: minute, hour and daily summaries.
   - `inference`: detects events.
   - `alerts`: sends notifications.
3. **Serve**: a JSON API, CSV export, and a Server-Sent Events stream that
   pushes each new reading and event to open dashboards.

**Two kinds of time.** Data time is when the tag measured; clock time is when
the server received the packet. Charts and summaries use data time, so replayed
and simulated data line up correctly.

**Sources are never mixed.** Every packet is labelled `hardware`, `simulator`
or `replay`. Charts, summaries and events only ever combine data from one
source.

**Dashboard** (`web/`): plain HTML, CSS and JavaScript, with Chart.js shipped
locally so it works without internet access.

## Data model

All data lives in one SQLite database (`data/weather.db`) in WAL mode. The
tables form layers, from raw to meaningful:

| Table | Holds |
|---|---|
| `raw_packets` | Every receiver line, good or bad, with its source. This is the source of truth. |
| `readings` | One converted reading per accepted packet. Includes derived values, sun elevation and a quality label (`good`, `suspect` or `rejected`). |
| `agg_minute`, `agg_hour` | Averages, minimums and maximums of good readings, plus expected vs received packets |
| `daily_summary` | One row per source and local day: highs and lows, degree days, measured vs astronomical daylight, sunrise and sunset, sky summary, coverage |
| `events` | Inferences and alerts: type, severity, confidence, start and end, plain-language explanation |
| `receiver_stats` | The receiver's own statistics lines |
| `calibration` | Learned constants, e.g. the light sensor's night baseline |
| `settings` | Values changed on the settings page. These override `config.toml`. |

Every table after `raw_packets` can be rebuilt from it (see
[Maintenance](#maintenance)). Raw packets are kept for
`server.raw_retention_days`, and summaries forever.

## API

| Method and path | Purpose |
|---|---|
| `POST /api/ingest` | Receive packet batches from the collector (token required) |
| `GET /api/current` | Latest reading, conditions, sun, tag status |
| `GET /api/history` | Time series for the charts |
| `GET /api/daily`, `GET /api/daily/totals` | Daily summaries and degree-day totals |
| `GET /api/events` | Inferences and alerts, newest first |
| `GET /api/health` | Tag, receiver, collector and server health |
| `GET /api/export.csv` | Readings as CSV |
| `GET /api/weather` | Google's current conditions for comparison |
| `GET /api/stream` | Live updates (Server-Sent Events) |
| `GET`/`PUT /api/settings` | Read or change settings (station computer only) |
| `POST /api/events/{id}/ack` | Acknowledge an alert (station computer only) |
| `POST /api/alerts/test` | Send a test alert (station computer only) |

Full request and response details are at `/docs` while the server runs.

## Configuration

`config.example.toml` documents every option. The sections are:

| Section | Covers |
|---|---|
| `[station]` | Name, coordinates, timezone, elevation |
| `[tag]` | Accepted tag and receiver IDs, beacon interval, offline thresholds, battery date |
| `[units]` | Display unit, scale factors and calibration offsets |
| `[validation]` | Physical limits and spike thresholds |
| `[smoothing]` | Smoothing of the displayed values |
| `[light]` | Light sensor calibration |
| `[home]` | Indoor temperature and humidity, used by the suggestions |
| `[thresholds]` | Event and degree-day thresholds |
| `[alerts]` | Cooldown, email, browser notifications, sound |
| `[server]` | Host, port, ingest token, database path, raw data retention |
| `[collector]` | Server URL, batching, spool path |

Most options can also be changed on the settings page. The environment
variables `PIP_DB_PATH` and `PIP_SPOOL_PATH` override the database and spool
paths.

## Google Weather comparison (optional)

Create a Google Maps Platform key with the Weather API enabled, then start the
station with it:

```bash
export GOOGLE_WEATHER_API_KEY=your-key
scripts/run_mac.sh
```

To avoid typing it every time, add the `export` line to `~/.zshrc`. Answers are
cached for 5 minutes. Lookups for places other than the station are limited to
30 per hour, so viewers cannot run up the bill. Never commit the key.

## Alert emails (optional)

Set `alerts.email_enabled = true` and `alerts.email_to` in `config.toml`, and
provide the environment variables `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`,
`SMTP_PASS` and `SMTP_FROM`. The "Send test alert" button tries every channel.

## Maintenance

After changing units, offsets, or the accepted tag or receiver IDs, recompute
the stored readings from the raw packets:

```bash
python -m server.rebuild
```

This runs in a single transaction, so a failure leaves the old data intact.

## Testing

```bash
pytest
```

The suite covers:

- parsing, conversion (including negative temperatures), quality checks
- aggregation, daily summaries, sun calculations and light calibration
- inference rules, alerts, the live stream and settings
- the collector and spool, the simulator
- access control for remote viewers, and the Google Weather limits

If `PIP_DB_PATH` is set in your shell, run `env -u PIP_DB_PATH pytest`.

## Project layout

```
collector/   parser, collector, spool, simulator
server/      FastAPI app and analysis modules; schema.sql
web/         index.html (now), history.html, settings.html, css/, js/, vendor/
scripts/     run_mac.sh, run_linux.sh, run_sim.sh, share.sh, record.sh, probe_tag.py
tests/       pytest suite and fixtures
config.example.toml
requirements.txt
```

Created at run time and ignored by git: `config.toml`, `data/` (databases and
spool) and `logs/` (raw recordings).

## Troubleshooting

| Problem | Fix |
|---|---|
| "Another server is already running" / port in use | `lsof -ti :8000 \| xargs kill`, then start again |
| Collector says "Connection refused" | The server is still starting; wait for `Uvicorn running on …` |
| Server takes a minute to start | The project is in an iCloud-synced folder (e.g. Desktop) with Optimize Mac Storage on. Move it out of iCloud, or turn that option off. |
| Dashboard stays empty | Check `allowed_tx_ids` and `allowed_rx_ids`, and pass `--tx` to the simulator |
| Every reading is rejected | Check `temp_scale` and `humidity_scale` (0.625 and 0.0625 for the real tag) |
| Receiver not detected | Unplug it, wait a few seconds, plug it into a port on the computer itself, and restart |
| No packets after the computer slept | Restart `run_mac.sh`. Keep the lid open while collecting. |
| `share.sh` says the station is not running | Start `run_mac.sh` or `run_sim.sh` first |
| Public link fails | Turn Tailscale on, check Funnel is allowed for your account, and rerun `share.sh public` |
