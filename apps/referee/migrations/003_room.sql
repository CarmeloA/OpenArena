-- A referee database belongs to exactly one invitation room.
CREATE TABLE room_seats (
  seat TEXT PRIMARY KEY CHECK (seat IN ('A','B')),
  room_id TEXT NOT NULL,
  invite_digest TEXT UNIQUE,
  expires INTEGER NOT NULL,
  user_id TEXT UNIQUE NOT NULL,
  session_digest TEXT UNIQUE,
  CHECK ((invite_digest IS NULL) != (session_digest IS NULL))
) STRICT;
CREATE TABLE receipts (
  actor TEXT NOT NULL,
  operation TEXT NOT NULL,
  request_key TEXT NOT NULL,
  digest TEXT NOT NULL,
  response TEXT NOT NULL,
  PRIMARY KEY(actor,operation,request_key)
) STRICT;
PRAGMA user_version=3;
