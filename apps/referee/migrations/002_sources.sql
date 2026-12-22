-- All v1 attempts were scripts. Preserve those rows as the default.
ALTER TABLE attempts DROP COLUMN capability;
ALTER TABLE attempts ADD COLUMN capability TEXT NOT NULL DEFAULT 'script' CHECK(capability IN ('script','http'));
ALTER TABLE challenges ADD COLUMN author_capability TEXT NOT NULL DEFAULT 'script' CHECK(author_capability IN ('script','http'));
PRAGMA user_version = 2;
