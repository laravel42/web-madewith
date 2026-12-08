-- Per-visitor daily caps for the public forms (functions/submissions.ts,
-- functions/newsletter.ts). The key is a hash of form + IP + day, never the raw IP;
-- rows are dropped once they expire.
CREATE TABLE IF NOT EXISTS form_rate_limits (
  key        TEXT PRIMARY KEY,
  n          INTEGER NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_form_rate_limits_expires ON form_rate_limits (expires_at);
