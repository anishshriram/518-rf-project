# PIP Tag Outdoor Weather Station

Outdoor weather station and real-time dashboard built on a PIP RF sensor tag
and USB receiver. So far (milestone M6) packets are simulated or received,
collected, sent to the server, stored in SQLite and shown on a live dashboard.

## Setup

Requires Python 3.11 or newer.

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp config.example.toml config.toml   # optional; set your tag ID and location
```

## Run

```bash
scripts/run_sim.sh normal 60     # simulator: scenario, speed
scripts/run_sim.sh suggestions 60  # cool, clear readings for dashboard suggestions
scripts/run_mac.sh               # real receiver on macOS
```

Open the dashboard at http://127.0.0.1:8000. The API is listed at
http://127.0.0.1:8000/docs.

Real data is stored in `data/weather.db`. The simulator uses
`data/simulator.db`, which is replaced on every run.

Most settings can be changed on the dashboard's settings page. They are stored
in the database and override `config.toml`.

After changing units, offsets or the tag list, recompute stored readings with
`python -m server.rebuild`.

## Sharing

With `host = "0.0.0.0"` and your own `ingest_token` in `config.toml`, devices on
the same Wi-Fi can open the dashboard. `scripts/share.sh` shows the link;
`scripts/share.sh public` also opens a public one with Tailscale Funnel. Other
people can only look: settings and alerts can be changed only on the station
computer, and the coordinates are hidden from everyone else.

## Google Weather comparison (optional)

The dashboard can show Google's current conditions next to the tag's readings.
Create a Google Maps Platform key with the Weather API enabled and start the
station with it:

```bash
export GOOGLE_WEATHER_API_KEY=your-key
scripts/run_mac.sh
```

Lookups may be billed to the key's owner. Answers are kept for 5 minutes and
lookups for other places than the station are limited to 30 per hour. Never
commit the key.

## Alert emails (optional)

Set `alerts.email_enabled` and `alerts.email_to` in `config.toml`, and the
environment variables `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and
`SMTP_FROM`. The "Send test alert" button on the dashboard tries all channels.

## Tests

```bash
pytest
```
