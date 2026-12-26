# Netra AI — Phase 1 demo

An operations dashboard concept for bus-mounted road safety systems in India. **Every detection, bus position, route, camera state, timestamp, driver and event in this demo is sample data and is marked simulated.** No camera inference or device telemetry is implemented in Phase 1.

## Run locally

Requirements: Node.js 20.9 or later and npm.

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. The fleet map loads OpenStreetMap tiles and needs internet access. This workspace environment has Node.js but not npm, so the app could not be installed or built here.

## What is real / simulated / untested

| Area | State |
| --- | --- |
| Dashboard UI, navigation, filters, event details, threshold inputs, sample export actions | Implemented locally; export actions are demo notifications, not generated files |
| Map rendering | Real Leaflet map with OpenStreetMap tiles; all markers, routes and coordinates are simulated Bengaluru data |
| Detection, confidence, severity, GPS, camera feeds, bus/device health, response actions, trends | Simulated fixtures only; no models or bus connectivity |
| API and database | Documented contract and schema below; not wired to the UI |
| Precision / recall, FPS, on-bus alert latency, weather performance | Untested; no measurement is claimed |

## Planned delivery phases

1. **UI and demo data (this deliverable):** responsive control room, sample video integration point, simulated map/events/fleet. No actual uploaded-video processing is included yet.
2. **Road and driver models:** pothole, cattle, vehicle classes and drowsiness. Measure precision/recall by day, night and rain; benchmark frame rate and on-device alert latency.
3. **Additional road models:** water coverage, drains/manholes, divider and boundary condition.
4. **Edge pilot:** authenticated Jetson-class device, offline queue, one route field pilot, and measured acceptance report.

## Architecture target

Next.js / TypeScript / Tailwind / Leaflet frontend; FastAPI API and WebSockets; PostgreSQL + PostGIS; Redis for transient state and jobs; S3-compatible object storage for restricted event clips. Detection and alerting run at the edge. Store events, bounded clips and telemetry only. The demo currently ships only the frontend.

## API v1 contract

Base path `/api/v1`. JSON over HTTPS; device upload endpoints require mutual TLS or a per-device signed credential. WebSocket `/api/v1/ws/ops` is role-authorized and emits event, bus and device updates. Times are ISO-8601 with an explicit offset; persisted timestamps use `timestamptz`, and UI display uses Asia/Kolkata. Paginated list responses are `{items: [], next_cursor: null}`. All mutations append an audit entry.

### Events

| Method and path | Purpose |
| --- | --- |
| `GET /events?severity=&status=&route_id=&ward=&from=&to=&q=&cursor=` | Search and filter events |
| `GET /events/{event_id}` | Full event including media refs, measurements and history |
| `POST /events` | Edge-created event; `Idempotency-Key` required |
| `PATCH /events/{event_id}` | Verify/reject, assign, update status or add note; role checked |
| `GET /events/export?format=csv|pdf&...` | Generate authorized filtered export |
| `POST /events/{event_id}/media` | Request signed upload URL for photo or clip |

Example event payload:

```json
{
  "event_id": "01JEXAMPLEULID0000000000000",
  "type": "pothole",
  "class": "pothole",
  "severity": "high",
  "confidence": 0.88,
  "model_version": "pothole-0.1.0",
  "captured_at": "2026-12-26T09:42:18+05:30",
  "location": {"latitude": 12.9716, "longitude": 77.5946, "gps_accuracy_m": 8.0},
  "measurements": {"estimated_depth_cm": 6.2, "depth_range_cm": [4.8, 8.1], "depth_percent": 62, "depth_source": "monocular_estimate", "lane_position": "left"},
  "confirmation": {"frames_seen": 5, "frames_required": 3},
  "bus_id": "bus-4821",
  "route_id": "route-500d",
  "status": "new",
  "media": [{"kind": "clip", "duration_seconds": 10, "access": "restricted"}]
}
```

Depth values must be labelled estimated with a confidence range when inferred monocularly. Return `depth_cm: null` / `depth_source: "unknown"` when confidence is insufficient, particularly for water-filled holes. Critical cattle-in-lane and driver drowsiness over two seconds while moving may alert locally after multi-frame confirmation. Thresholds are versioned configuration, not hard-coded API rules.

### Telemetry and devices

| Method and path | Purpose |
| --- | --- |
| `POST /telemetry/batches` | Device batch upload; idempotent on `(device_id, sequence)` |
| `GET /telemetry?bus_id=&from=&to=` | Authorized telemetry query |
| `POST /devices/{device_id}/heartbeat` | Health, camera status, GPS lock, software/model versions |
| `GET /devices?health=` | Device health inventory |

Telemetry point: `{device_id, sequence, captured_at, latitude, longitude, accuracy_m, speed_kph, heading_deg, camera_front, camera_cabin, edge_load_pct}`. Outbox records stay on-device without network and sync with stable event UUIDs and unique idempotency keys. Server duplicate responses return the original resource. Static hazards within 10 m are candidates for merge; after configurable repeated clean passes mark them `possibly_fixed`; cattle and traffic events expire quickly.

### Buses and routes

| Method and path | Purpose |
| --- | --- |
| `GET /buses?route_id=&state=` | List fleet buses |
| `POST /buses` | Register bus and devices (admin) |
| `GET /buses/{bus_id}` | Bus, registration, current assignment and health |
| `PATCH /buses/{bus_id}` | Update bus metadata/assignment (admin) |
| `GET /routes` | List routes and shapes |
| `POST /routes` | Create route and PostGIS line geometry (admin) |
| `GET /routes/{route_id}` | Route, direction, stops and shape |
| `PATCH /routes/{route_id}` | Update route (admin) |

### Users, roles and settings

| Method and path | Purpose |
| --- | --- |
| `POST /auth/session`, `DELETE /auth/session` | Session login/logout; MFA for privileged roles |
| `GET /users`, `POST /users`, `PATCH /users/{user_id}` | Admin user management |
| `GET /settings/thresholds`, `PATCH /settings/thresholds` | Read or version threshold configuration |
| `GET /audit?actor=&resource=&from=` | Restricted immutable audit search |

Roles: `admin` manages users/configuration; `control_room` reviews, verifies and assigns events; `maintenance` sees assigned repair details and updates progress/fixed; `viewer` has read-only aggregate and permitted event access. Driver safety media is separately restricted and audited.

## PostgreSQL / PostGIS schema (core)

Use UUIDs (ULID-compatible UUIDv7 recommended), `timestamptz`, PostGIS geography for WGS84 points, encrypted object storage references, and migrations for each change. Foreign keys and indexes below are the essential shape; production migrations should also add tenant scoping and retention partitioning.

```sql
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE TYPE app_role AS ENUM ('admin','control_room','maintenance','viewer');
CREATE TYPE event_severity AS ENUM ('low','medium','high','critical');
CREATE TYPE event_status AS ENUM ('new','verified','assigned','in_progress','fixed','false_alarm');
CREATE TABLE users (
  id uuid PRIMARY KEY, email text UNIQUE NOT NULL, display_name text NOT NULL,
  role app_role NOT NULL, password_hash text, mfa_enabled boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE drivers (
  id uuid PRIMARY KEY, employee_ref text UNIQUE, display_name text NOT NULL,
  notice_ack_at timestamptz, consent_state text NOT NULL DEFAULT 'pending',
  calibration jsonb NOT NULL DEFAULT '{}', active boolean NOT NULL DEFAULT true
);
CREATE TABLE routes (
  id uuid PRIMARY KEY, route_number text NOT NULL, name text NOT NULL, direction text NOT NULL,
  shape geometry(LineString,4326) NOT NULL, stops jsonb NOT NULL DEFAULT '[]', active boolean NOT NULL DEFAULT true
);
CREATE TABLE buses (
  id uuid PRIMARY KEY, registration_number text UNIQUE NOT NULL, route_id uuid REFERENCES routes,
  driver_id uuid REFERENCES drivers, assigned_at timestamptz, active boolean NOT NULL DEFAULT true
);
CREATE TABLE devices (
  id uuid PRIMARY KEY, bus_id uuid NOT NULL REFERENCES buses, kind text NOT NULL,
  credential_hash text NOT NULL, software_version text, model_versions jsonb NOT NULL DEFAULT '{}',
  last_seen_at timestamptz, health jsonb NOT NULL DEFAULT '{}', revoked_at timestamptz
);
CREATE TABLE events (
  id uuid PRIMARY KEY, device_id uuid REFERENCES devices, bus_id uuid REFERENCES buses,
  route_id uuid REFERENCES routes, driver_id uuid REFERENCES drivers, type text NOT NULL,
  class text NOT NULL, severity event_severity NOT NULL, confidence real NOT NULL CHECK(confidence BETWEEN 0 AND 1),
  model_version text NOT NULL, captured_at timestamptz NOT NULL, location geography(Point,4326),
  gps_accuracy_m real, road_name text, landmark text, ward text, speed_kph real, heading_deg real,
  weather text, lighting text, measurements jsonb NOT NULL DEFAULT '{}', confirmation jsonb NOT NULL DEFAULT '{}',
  status event_status NOT NULL DEFAULT 'new', assignee_id uuid REFERENCES users, notes text,
  merge_key text, idempotency_key text NOT NULL UNIQUE, expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_location_gix ON events USING gist(location);
CREATE INDEX events_captured_idx ON events(captured_at DESC);
CREATE INDEX events_status_severity_idx ON events(status,severity,captured_at DESC);
CREATE INDEX events_route_idx ON events(route_id,captured_at DESC);
CREATE INDEX events_merge_idx ON events(merge_key,captured_at DESC) WHERE merge_key IS NOT NULL;
CREATE TABLE media (
  id uuid PRIMARY KEY, event_id uuid NOT NULL REFERENCES events ON DELETE CASCADE,
  kind text NOT NULL CHECK(kind IN ('photo','clip')), object_key text NOT NULL,
  duration_seconds smallint, captured_at timestamptz NOT NULL, delete_after timestamptz NOT NULL,
  privacy_class text NOT NULL, checksum text NOT NULL
);
CREATE TABLE event_history (
  id bigserial PRIMARY KEY, event_id uuid NOT NULL REFERENCES events ON DELETE CASCADE,
  actor_id uuid REFERENCES users, action text NOT NULL, from_status event_status,
  to_status event_status, note text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE telemetry (
  device_id uuid NOT NULL REFERENCES devices, sequence bigint NOT NULL, bus_id uuid NOT NULL REFERENCES buses,
  captured_at timestamptz NOT NULL, location geography(Point,4326), accuracy_m real,
  speed_kph real, heading_deg real, camera_front text, camera_cabin text, edge_load_pct real,
  PRIMARY KEY(device_id,sequence)
);
CREATE INDEX telemetry_location_gix ON telemetry USING gist(location);
CREATE INDEX telemetry_bus_time_idx ON telemetry(bus_id,captured_at DESC);
CREATE TABLE threshold_versions (
  id uuid PRIMARY KEY, version integer UNIQUE NOT NULL, values jsonb NOT NULL,
  changed_by uuid REFERENCES users, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE audit_log (
  id bigserial PRIMARY KEY, actor_id uuid REFERENCES users, device_id uuid REFERENCES devices,
  action text NOT NULL, resource_type text NOT NULL, resource_id text NOT NULL,
  request_id text, detail jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_resource_idx ON audit_log(resource_type,resource_id,created_at DESC);
```

## Security and privacy implementation requirements

TLS in transit and encrypted database/object storage; hashed passwords and device credentials; short-lived signed media URLs; role and purpose checks on every media request; immutable audit for access and changes; driver notice and consent before cabin monitoring; separate restricted driver media; configurable automatic deletion of clips/telemetry and deletion jobs with audit; blur faces and number plates before any public sharing. Complete a legal review against applicable Indian data protection law before a field pilot. Never expose raw cabin media in public exports.

## Model and dataset licence gate

No model weights or datasets are bundled. Before Phase 2, record the exact model, weights, training dataset and annotation licence, attribution and commercial-use terms in a third-party notices file. Export target is ONNX, with TensorRT where supported by the edge hardware. Validate all model and dataset licences before use.
