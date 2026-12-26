-- Sign-in with Apple. An account can have Google's id of the person, Apple's or both, so
-- `google_sub` may now be empty, and SQLite can only change that by making the table again.
-- The version of the server before this one keeps working with it.

CREATE TABLE users_next (
  id TEXT PRIMARY KEY,
  google_sub TEXT UNIQUE,
  apple_sub TEXT UNIQUE,
  email TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
INSERT INTO users_next (id, google_sub, email, created_at)
  SELECT id, google_sub, email, created_at FROM users;
DROP TABLE users;
ALTER TABLE users_next RENAME TO users;
