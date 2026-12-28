# Public bus tracker setup

The `/bus` page uses a same-origin Node API. It does not ship example routes, sample schedules, or simulated vehicle positions.

## Static schedule feed

Obtain the GTFS static feed directly from the transport authority or under its data agreement. Confirm the feed terms allow this use. Extract the feed on the deployment host and point `GTFS_STATIC_HOST_DIR` in `.env.fleet` at that directory. It must contain the authority's `routes.txt`, `stops.txt`, `trips.txt`, and `stop_times.txt` files. `calendar.txt`, `calendar_dates.txt`, and `agency.txt` are also read when present.

The Node service imports this directory at startup and checks for updates hourly. After changing the path or files, restart the fleet service:

```sh
docker compose --env-file .env.fleet -f compose.yaml -f compose.fleet.yaml up -d --build fleet
```

## Live data

Set official GTFS-Realtime endpoint URLs in `.env.fleet`:

```dotenv
GTFS_RT_VEHICLE_POSITIONS_URL=
GTFS_RT_TRIP_UPDATES_URL=
GTFS_RT_ALERTS_URL=
GTFS_RT_API_KEY=
```

The API key is read by Node on the server and is not sent to the browser. The current adapter sends it as a Bearer token; adjust the adapter if the authority's documented agreement requires a different header. Live responses cache for 20 seconds. If a request fails, the page labels retained data as old. A position is shown as current only when its reported vehicle timestamp is under 90 seconds old.

For an operator-provided GPS source instead of GTFS-Realtime, use only a device the operator has supplied and authorized. Keep the source clearly identified and do not label delayed or cached positions as live. Do not scrape consumer transit apps.

## Empty feed behavior

With an empty GTFS directory, the static schedule status remains not ready. With no realtime URLs, the position and alert endpoints return empty data and `configured: false`. The bus page shows unavailable states and an empty map. Route search, planning, timetables, first/last trips, and stop timelines become available after valid GTFS static files are imported. Current stop, next stop, estimates, route progress, and reminders need matching realtime data.

## Browser behavior

English and Hindi are available. The page requests browser location only after the user presses **Use my location**. Saved stops and routes are stored in that browser. Reminders use browser notifications and can only be scheduled when an official live stop estimate exists. Low-data mode turns off basemap tile requests and reduces refresh frequency.
