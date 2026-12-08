-- Article ideas for the admin's Articles → Ideas tab: searches about each gallery's
-- technology, from DataForSEO keyword suggestions (src/admin/api/seo.mjs). One row per
-- gallery and search; "Find ideas" replaces a gallery's rows with a fresh fetch.
CREATE TABLE IF NOT EXISTS seo_keyword_ideas (
  gallery     TEXT NOT NULL,
  keyword     TEXT NOT NULL,
  volume      INTEGER NOT NULL DEFAULT 0,
  difficulty  INTEGER,
  intent      TEXT NOT NULL DEFAULT '',
  fits        BOOLEAN NOT NULL DEFAULT false,
  fetched_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (gallery, keyword)
);
CREATE INDEX IF NOT EXISTS idx_seo_keyword_ideas_fits ON seo_keyword_ideas (fits, volume DESC);
