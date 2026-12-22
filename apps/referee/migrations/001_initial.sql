CREATE TABLE users (
  id TEXT PRIMARY KEY
) STRICT;

CREATE TABLE challenges (
  id TEXT PRIMARY KEY,
  author TEXT NOT NULL REFERENCES users(id),
  type TEXT NOT NULL,
  version INTEGER NOT NULL,
  canonical TEXT NOT NULL UNIQUE,
  public_json TEXT NOT NULL,
  proof_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('published','expired')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;

CREATE TABLE attempts (
  id TEXT PRIMARY KEY,
  challenge_id TEXT NOT NULL REFERENCES challenges(id),
  solver TEXT NOT NULL REFERENCES users(id),
  mode TEXT NOT NULL CHECK (mode IN ('first','practice')),
  profile TEXT NOT NULL,
  capability TEXT NOT NULL CHECK (capability = 'script'),
  claimed_at INTEGER NOT NULL,
  deadline INTEGER NOT NULL,
  submitted_at INTEGER,
  settled_at INTEGER,
  answer_json TEXT,
  answer_key TEXT,
  result_json TEXT,
  CHECK ((result_json IS NULL) = (settled_at IS NULL))
) STRICT;
CREATE UNIQUE INDEX first_claim ON attempts(challenge_id,solver) WHERE mode='first';
CREATE INDEX pending ON attempts(deadline) WHERE settled_at IS NULL;
CREATE INDEX expiration ON challenges(expires_at) WHERE status='published';

CREATE TABLE events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  challenge_id TEXT NOT NULL REFERENCES challenges(id),
  attempt_id TEXT REFERENCES attempts(id),
  kind TEXT NOT NULL,
  step INTEGER,
  at INTEGER NOT NULL
) STRICT;
CREATE UNIQUE INDEX one_settlement ON events(attempt_id) WHERE kind='settled';
PRAGMA user_version = 1;
