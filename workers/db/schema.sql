-- MadeWithWhat pipeline schema (projects side).
--
-- Reconstructed from the SQL the workers run — workers/projects/madewith_scraper/db.py
-- (the publisher/crawler) and workers/github/src/madewith_github/db.py (the
-- discovery service) — because the original DDL was never committed. Every
-- ON CONFLICT target in that code has a matching unique constraint here.
--
-- Video tables live in workers/videos/migrations/001_youtube_videos.sql and
-- reference technologies(id), so apply this file first:
--
--   bun run db:migrate
--
-- Idempotent: safe to re-run.

-- --------------------------------------------------------------------- technologies

CREATE TABLE IF NOT EXISTS technologies (
  id                          BIGSERIAL PRIMARY KEY,
  slug                        TEXT NOT NULL UNIQUE,        -- technology slug (madewith_scraper.domains.technology_slug)
  name                        TEXT NOT NULL,
  enabled                     BOOLEAN NOT NULL DEFAULT true,
  minimum_stars               INTEGER NOT NULL DEFAULT 0,
  maximum_repository_age_days INTEGER,
  maximum_inactivity_days     INTEGER,
  include_forks               BOOLEAN NOT NULL DEFAULT false,
  include_archived            BOOLEAN NOT NULL DEFAULT false,
  maximum_candidates_per_run  INTEGER NOT NULL DEFAULT 1000,
  search_topics               JSON NOT NULL DEFAULT '[]',
  search_keywords             JSON NOT NULL DEFAULT '[]',
  excluded_keywords           JSON NOT NULL DEFAULT '[]',
  allowed_project_types       JSON NOT NULL DEFAULT '[]',
  homepage_optional           BOOLEAN NOT NULL DEFAULT true,
  quality_threshold           INTEGER NOT NULL DEFAULT 65,
  metadata                    JSON NOT NULL DEFAULT '{}',   -- publish stats (record_publish)
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Hand-authored qualification rules for the discovery service (optional).
CREATE TABLE IF NOT EXISTS technology_rules (
  id              BIGSERIAL PRIMARY KEY,
  technology_id   BIGINT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,
  rule_type       TEXT NOT NULL,                -- dependency | config_file | topic | keyword …
  manifest_path   TEXT,
  selector        TEXT,
  expected_value  TEXT,
  confidence      NUMERIC NOT NULL DEFAULT 0.5,
  weight          NUMERIC NOT NULL DEFAULT 1,
  strong_evidence BOOLEAN NOT NULL DEFAULT false,
  active          BOOLEAN NOT NULL DEFAULT true,
  metadata        JSON NOT NULL DEFAULT '{}',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS technology_rules_technology_idx ON technology_rules (technology_id) WHERE active;

-- --------------------------------------------------------------------- repositories

CREATE TABLE IF NOT EXISTS repositories (
  id                   BIGSERIAL PRIMARY KEY,
  -- Real GitHub id, or a negative synthetic id derived from full_name for rows
  -- imported without one (see madewith_scraper.db._github_id); the next crawl
  -- that sees the repo swaps in the real id.
  github_repository_id BIGINT NOT NULL UNIQUE,
  github_node_id       TEXT,
  name                 TEXT NOT NULL,
  full_name            TEXT NOT NULL,
  description          TEXT,
  repository_url       TEXT,
  homepage_url         TEXT,
  owner_login          TEXT,
  owner_avatar_url     TEXT,
  stars                INTEGER NOT NULL DEFAULT 0,
  forks                INTEGER,
  watchers             INTEGER,
  open_issues          INTEGER,
  github_created_at    TIMESTAMPTZ,
  github_updated_at    TIMESTAMPTZ,
  pushed_at            TIMESTAMPTZ,
  archived             BOOLEAN NOT NULL DEFAULT false,
  fork                 BOOLEAN NOT NULL DEFAULT false,
  template             BOOLEAN NOT NULL DEFAULT false,
  mirror               BOOLEAN NOT NULL DEFAULT false,
  primary_language     TEXT,
  license_spdx         TEXT,
  default_branch       TEXT,
  etag                 TEXT,
  status               TEXT NOT NULL DEFAULT 'discovered',
  discovered_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  enriched_at          TIMESTAMPTZ,
  verified_at          TIMESTAMPTZ,
  classified_at        TIMESTAMPTZ,
  -- catalog_slug(s), raw GitHub payload, generated_description / generated_abstract
  metadata             JSON NOT NULL DEFAULT '{}',
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- The publisher matches by lower(full_name); keep it unique so two writers
-- can't create twins of one repo.
CREATE UNIQUE INDEX IF NOT EXISTS repositories_full_name_lower_idx ON repositories (lower(full_name));
CREATE INDEX IF NOT EXISTS repositories_stars_idx ON repositories (stars DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS repositories_discovered_at_idx ON repositories (discovered_at);

CREATE TABLE IF NOT EXISTS repository_topics (
  id            BIGSERIAL PRIMARY KEY,
  repository_id BIGINT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  topic         TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (repository_id, topic)
);

CREATE TABLE IF NOT EXISTS repository_languages (
  id            BIGSERIAL PRIMARY KEY,
  repository_id BIGINT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  language      TEXT NOT NULL,
  bytes         BIGINT NOT NULL DEFAULT 0,
  percentage    DOUBLE PRECISION NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (repository_id, language)
);

CREATE TABLE IF NOT EXISTS repository_metrics (
  id                 BIGSERIAL PRIMARY KEY,
  repository_id      BIGINT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  captured_at        TIMESTAMPTZ NOT NULL,
  stars              INTEGER,
  forks              INTEGER,
  watchers           INTEGER,
  open_issues        INTEGER,
  open_pull_requests INTEGER,
  source_payload     JSON,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (repository_id, captured_at)
);

CREATE TABLE IF NOT EXISTS repository_star_snapshots (
  id            BIGSERIAL PRIMARY KEY,
  repository_id BIGINT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  snapshot_date DATE NOT NULL,
  stars         INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (repository_id, snapshot_date)
);

CREATE TABLE IF NOT EXISTS repository_technologies (
  id            BIGSERIAL PRIMARY KEY,
  repository_id BIGINT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  technology_id BIGINT NOT NULL REFERENCES technologies(id) ON DELETE CASCADE,
  confidence    NUMERIC NOT NULL DEFAULT 0.5,
  status        TEXT NOT NULL DEFAULT 'discovered',   -- discovered | verified | rejected
  auto_approved BOOLEAN NOT NULL DEFAULT false,
  evidence      JSON NOT NULL DEFAULT '[]',
  verified_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (repository_id, technology_id)
);
CREATE INDEX IF NOT EXISTS repository_technologies_technology_idx ON repository_technologies (technology_id);
-- A verdict set by a person or a reviewed check (the admin, workers/quality projects.gallery-fit): the automated
-- classifiers (classify_tech.py --write, madewith-github qualify) leave such a pair alone.
ALTER TABLE repository_technologies ADD COLUMN IF NOT EXISTS manual_override BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE repository_technologies ADD COLUMN IF NOT EXISTS override_source TEXT;

CREATE TABLE IF NOT EXISTS repository_manifests (
  id            BIGSERIAL PRIMARY KEY,
  repository_id BIGINT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  path          TEXT NOT NULL,
  sha           TEXT,
  etag          TEXT,
  size          INTEGER,
  status        TEXT,
  content       TEXT,
  raw_excerpt   TEXT,
  fetched_at    TIMESTAMPTZ,
  error         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (repository_id, path)
);

CREATE TABLE IF NOT EXISTS repository_classifications (
  id                      BIGSERIAL PRIMARY KEY,
  repository_id           BIGINT NOT NULL UNIQUE REFERENCES repositories(id) ON DELETE CASCADE,
  project_type            TEXT,
  project_type_confidence NUMERIC,
  categories              JSON NOT NULL DEFAULT '[]',
  category_confidence     NUMERIC,
  deterministic_rules     JSON NOT NULL DEFAULT '[]',
  llm_input_hash          TEXT,
  llm_output              JSON,
  classified_at           TIMESTAMPTZ,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- --------------------------------------------------------------------- crawl state

CREATE TABLE IF NOT EXISTS github_search_runs (
  id                   BIGSERIAL PRIMARY KEY,
  technology_id        BIGINT REFERENCES technologies(id) ON DELETE SET NULL,
  correlation_id       TEXT,                 -- crawler shard key; resumable crawls look runs up by it
  status               TEXT NOT NULL DEFAULT 'running',   -- running | completed | failed
  query                TEXT NOT NULL DEFAULT '',
  partition            JSONB,                -- JSONB: the discovery service queries it with `?`
  page_count           INTEGER,
  result_count         INTEGER,
  candidate_count      INTEGER,
  rate_limit_limit     INTEGER,
  rate_limit_remaining INTEGER,
  rate_limit_used      INTEGER,
  rate_limit_reset_at  TIMESTAMPTZ,
  error                JSON,
  started_at           TIMESTAMPTZ,
  finished_at          TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS github_search_runs_correlation_idx ON github_search_runs (correlation_id);
CREATE INDEX IF NOT EXISTS github_search_runs_technology_idx ON github_search_runs (technology_id, status, finished_at DESC);
