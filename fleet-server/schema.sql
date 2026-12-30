CREATE TABLE IF NOT EXISTS fleet_vehicles (
 id uuid PRIMARY KEY, registration text UNIQUE NOT NULL, route text NOT NULL DEFAULT '',
 token_hash text NOT NULL, last_seen timestamptz, latitude double precision, longitude double precision,
 gps_at timestamptz, camera text, fps double precision, latency_ms double precision,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS fleet_sessions (
 token_hash text PRIMARY KEY, expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS fleet_alerts (
 id uuid PRIMARY KEY, vehicle_id uuid NOT NULL REFERENCES fleet_vehicles(id),
 kind text NOT NULL, severity text NOT NULL CHECK(severity IN ('review','warning','critical')),
 score double precision, track_id integer, camera text NOT NULL,
 observed_at timestamptz NOT NULL DEFAULT now(), acknowledged_at timestamptz,
 snapshot text, source text NOT NULL DEFAULT 'onboard candidate'
);
CREATE INDEX IF NOT EXISTS fleet_alerts_time ON fleet_alerts(observed_at DESC);
CREATE INDEX IF NOT EXISTS fleet_alerts_vehicle ON fleet_alerts(vehicle_id,observed_at DESC);
