CREATE TABLE IF NOT EXISTS jobs (
  depot TEXT NOT NULL,
  id TEXT NOT NULL,
  vehicle_id TEXT NOT NULL,
  driver_id TEXT NOT NULL,
  status TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (depot, id)
);
CREATE INDEX IF NOT EXISTS jobs_driver ON jobs (depot, driver_id);

CREATE TABLE IF NOT EXISTS positions (
  depot TEXT NOT NULL,
  vehicle_id TEXT NOT NULL,
  data TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (depot, vehicle_id)
);

CREATE TABLE IF NOT EXISTS position_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  depot TEXT NOT NULL,
  vehicle_id TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS position_history_vehicle ON position_history (depot, vehicle_id, recorded_at);

CREATE TABLE IF NOT EXISTS registry (
  depot TEXT NOT NULL,
  store TEXT NOT NULL,
  id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (depot, store, id)
);
CREATE INDEX IF NOT EXISTS registry_revision ON registry (depot, revision);

CREATE TABLE IF NOT EXISTS depot_revisions (
  depot TEXT PRIMARY KEY,
  revision INTEGER NOT NULL
);
