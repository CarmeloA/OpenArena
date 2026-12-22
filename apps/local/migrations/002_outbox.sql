CREATE TABLE outbox (
  attempt TEXT PRIMARY KEY,
  job TEXT NOT NULL REFERENCES jobs(id),
  request_key TEXT NOT NULL UNIQUE,
  deadline INTEGER NOT NULL,
  payload TEXT NOT NULL
) STRICT;
PRAGMA user_version=2;
