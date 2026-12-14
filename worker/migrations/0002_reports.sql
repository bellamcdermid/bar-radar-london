-- Reports on ratings (App Store guideline 1.2: users can flag objectionable
-- content). A report hides the rating for the reporter at once; a rating with
-- REPORT_HIDE_THRESHOLD or more reports is hidden for everyone until reviewed.
CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  rating_id TEXT NOT NULL REFERENCES ratings(id) ON DELETE CASCADE,
  reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (reason IN ('offensive', 'harassment', 'spam', 'personal_info', 'other')),
  details TEXT CHECK (details IS NULL OR length(details) <= 500),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (rating_id, reporter_id)
);
CREATE INDEX reports_rating_id_idx ON reports(rating_id);
