-- Hot Or Not Pubs app backend (Cloudflare D1). Mirrors the Supabase tables'
-- rules: scores 1-10, comments up to 500 characters, day of week 0 (Sun)-6.
CREATE TABLE users (
  id TEXT PRIMARY KEY,                -- random UUID
  apple_sub TEXT NOT NULL UNIQUE,     -- Apple's stable user ID
  email TEXT,
  full_name TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE pubs (
  place_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE ratings (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  place_id TEXT NOT NULL REFERENCES pubs(place_id) ON DELETE CASCADE,
  score INTEGER NOT NULL CHECK (score BETWEEN 1 AND 10),
  comment TEXT CHECK (comment IS NULL OR length(comment) <= 500),
  visited_at TEXT NOT NULL,
  day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  display_name TEXT CHECK (display_name IS NULL OR length(display_name) <= 40),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX ratings_place_id_idx ON ratings(place_id);
CREATE INDEX ratings_user_id_idx ON ratings(user_id);
