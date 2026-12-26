CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE users (
  id            uuid PRIMARY KEY,
  username      text NOT NULL CHECK (username = lower(username)),
  password_hash text NOT NULL,
  -- Per-user change counter. Bumping it locks the row, so revisions commit in order and no pull can miss one.
  sync_rev      bigint NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (username)
);

CREATE TABLE sessions (
  token_hash bytea PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  device     text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user ON sessions (user_id);

-- The permanent master copy of every synchronized record. The typed tables below are kept in step in the
-- same transaction and exist for spatial and date queries.
CREATE TABLE sync_records (
  user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  type       text NOT NULL,
  id         text NOT NULL,
  data       jsonb NOT NULL,
  updated_at bigint NOT NULL,
  deleted    boolean NOT NULL DEFAULT false,
  rev        bigint NOT NULL,
  device_id  text,
  PRIMARY KEY (user_id, type, id)
);
CREATE UNIQUE INDEX sync_records_rev ON sync_records (user_id, rev);

-- Edits that lost to a newer one. Nothing a user typed is thrown away silently.
CREATE TABLE sync_conflicts (
  seq        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  type       text NOT NULL,
  id         text NOT NULL,
  data       jsonb NOT NULL,
  updated_at bigint NOT NULL,
  device_id  text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sync_conflicts_user ON sync_conflicts (user_id, created_at);

CREATE TABLE categories (
  user_id   uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  id        uuid NOT NULL,
  name      text NOT NULL,
  parent_id uuid,
  position  double precision NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, id)
);

CREATE TABLE pois (
  user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  id         uuid NOT NULL,
  name       text NOT NULL,
  geom       geography(Point, 4326) NOT NULL,
  country    text,
  city       text,
  favorite   boolean NOT NULL DEFAULT false,
  created_at timestamptz,
  PRIMARY KEY (user_id, id)
);
CREATE INDEX pois_geom ON pois USING gist (geom);

-- Which folders a place appears in. A place is stored once however many folders hold it.
CREATE TABLE collection_pois (
  user_id     uuid NOT NULL,
  category_id uuid NOT NULL,
  poi_id      uuid NOT NULL,
  PRIMARY KEY (user_id, category_id, poi_id),
  FOREIGN KEY (user_id, poi_id) REFERENCES pois ON DELETE CASCADE
);
CREATE INDEX collection_pois_poi ON collection_pois (user_id, poi_id);

CREATE TABLE trips (
  user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  id         uuid NOT NULL,
  name       text NOT NULL,
  created_at timestamptz,
  PRIMARY KEY (user_id, id)
);
CREATE TABLE trip_stops (
  user_id  uuid NOT NULL,
  trip_id  uuid NOT NULL,
  position int NOT NULL,
  poi_id   uuid,
  name     text NOT NULL,
  geom     geography(Point, 4326) NOT NULL,
  PRIMARY KEY (user_id, trip_id, position),
  FOREIGN KEY (user_id, trip_id) REFERENCES trips ON DELETE CASCADE
);

CREATE TABLE gps_tracks (
  user_id     uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  id          uuid NOT NULL,
  name        text,
  started_at  timestamptz NOT NULL,
  ended_at    timestamptz,
  tz_offset   int NOT NULL DEFAULT 0,
  distance_m  double precision NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, id)
);
CREATE INDEX gps_tracks_started ON gps_tracks (user_id, started_at);

-- Append-only. The primary key makes re-sent batches harmless.
CREATE TABLE gps_track_points (
  user_id  uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  track_id uuid NOT NULL,
  t        timestamptz(3) NOT NULL,
  geom     geography(Point, 4326) NOT NULL,
  speed    real,
  heading  real,
  accuracy real,
  altitude real,
  PRIMARY KEY (user_id, track_id, t)
);
CREATE INDEX gps_track_points_time ON gps_track_points (user_id, t);
CREATE INDEX gps_track_points_geom ON gps_track_points USING gist (geom);

CREATE TABLE detected_stops (
  user_id   uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  id        uuid NOT NULL,
  track_id  uuid NOT NULL,
  poi_id    uuid,
  geom      geography(Point, 4326) NOT NULL,
  arrive_at timestamptz NOT NULL,
  depart_at timestamptz,
  name      text,
  address   text,
  PRIMARY KEY (user_id, id)
);
CREATE INDEX detected_stops_time ON detected_stops (user_id, arrive_at);
CREATE INDEX detected_stops_geom ON detected_stops USING gist (geom);

CREATE VIEW poi_visits AS
  SELECT p.user_id, p.id AS poi_id, s.id AS stop_id, s.arrive_at, s.depart_at
  FROM pois p JOIN detected_stops s
    ON s.user_id = p.user_id AND (s.poi_id = p.id OR (s.poi_id IS NULL AND ST_DWithin(s.geom, p.geom, 120)));

CREATE TABLE photos (
  user_id     uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  id          uuid NOT NULL,
  mime        text NOT NULL,
  size        int NOT NULL,
  sha256      text NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);

CREATE TABLE navigation_history (
  user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  id         uuid NOT NULL,
  poi_id     uuid,
  name       text NOT NULL,
  geom       geography(Point, 4326) NOT NULL,
  started_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE TABLE user_settings (
  user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  data    jsonb NOT NULL
);
