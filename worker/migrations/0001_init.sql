CREATE TABLE trips (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  place TEXT NOT NULL DEFAULT '',
  settle_currency TEXT NOT NULL,
  default_currency TEXT NOT NULL,
  edit_key_hash TEXT NOT NULL,
  view_key_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_changed_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE members (
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  aliases TEXT NOT NULL DEFAULT '[]',
  ord INTEGER NOT NULL,
  PRIMARY KEY (trip_id, id)
);
CREATE TABLE expenses (
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('expense','transfer')),
  date TEXT NOT NULL,
  description TEXT NOT NULL,
  payer_id TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL,
  rate TEXT NOT NULL,
  rate_date TEXT NOT NULL,
  rate_source TEXT NOT NULL CHECK (rate_source IN ('ecb','manual','same')),
  rate_entered_by TEXT,
  settle_minor INTEGER NOT NULL,
  split_mode TEXT NOT NULL,
  split TEXT NOT NULL,
  shares TEXT NOT NULL,
  source TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (trip_id, id)
);
CREATE INDEX trips_last_changed ON trips(last_changed_at);
CREATE TABLE rates (
  date TEXT NOT NULL,
  base TEXT NOT NULL,
  rate_date TEXT NOT NULL,
  rates TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (date, base)
);
CREATE TABLE usage_daily (
  day TEXT NOT NULL,
  task TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  neurons REAL NOT NULL DEFAULT 0,
  fallbacks INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, task)
);
CREATE TABLE counts_daily (
  day TEXT NOT NULL,
  metric TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, metric)
);
CREATE TABLE limits_window (
  bucket TEXT NOT NULL,
  window TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, window)
);
CREATE TABLE meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
