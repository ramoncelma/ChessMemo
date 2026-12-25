-- Accounts (Google sign-in), their sessions and their data.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  google_sub TEXT NOT NULL UNIQUE, -- Google's permanent id of the person
  email TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, -- the token itself is only in the browser's cookie
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);

-- A document is the user's data ("data") or what has been looked up for them ("stats").
CREATE TABLE IF NOT EXISTS documents (
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  revision TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, kind)
);

-- Its content, gzipped and cut up: a row can't exceed 2 MB.
CREATE TABLE IF NOT EXISTS chunks (
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  revision TEXT NOT NULL,
  seq INTEGER NOT NULL,
  body BLOB NOT NULL,
  PRIMARY KEY (user_id, kind, revision, seq)
);
