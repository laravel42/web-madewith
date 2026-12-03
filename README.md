# MadeWithWhat — multi-domain open-source technology catalogs

MadeWithWhat is a static, SEO-first network of “Made with [technology]” catalogs. One Astro application serves every configured domain, while PostgreSQL stores repository and YouTube metadata and generated JSON snapshots hydrate the static site.

The catalog currently covers **69 technologies** across frameworks, frontend, backend, CMS/CRM, commerce, and AI/LLM. The authoritative list is [`src/config/domain-catalog.json`](src/config/domain-catalog.json).

## Quick start

Requirements:

- Node.js and **Bun** (package manager and script runner)
- Python 3.11+
- PostgreSQL
- GitHub token for authenticated discovery
- YouTube Data API key for video discovery

```bash
bun install

cd scraper
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cd ..

cp .env.example .env
# Fill in DATABASE_URL, GITHUB_TOKEN, YOUTUBE_API_KEY, and OPENROUTER_API_KEY
# (LLM enrichment/descriptions; OPENAI_API_KEY works as the OpenAI-direct alternative).

bun run dev                    # http://localhost:4321
bun run build              # canonical full validation → dist/
```

> `bun run build` is the canonical end-to-end check. Its `prebuild` runs `workers/utils/pull-data.mjs` (with the cross-domain scrub and `addedAt` stamping) and `workers/utils/hydrate-blog.mjs` before Astro compiles the static site.

### Adding content

First time on a machine:

```bash
bun install && bun run setup:workers   # JS deps + workers/.venv
cp .env.example .env                    # then fill in GITHUB_TOKEN, LLM and YouTube keys
bun run db:init                         # private Postgres on :5433, writes DATABASE_URL into .env
bun run db:migrate                      # schema (workers/db/schema.sql + video migrations) + technologies
bun run db:import                       # rebuild projects + videos from the published src/data JSON
```

The database is a private Postgres cluster in `~/.local/share/madewith/pgdata`; it doesn't start on boot, so run `bun run db:start` after a restart (`db:stop`, `db:status`). The published JSON is the durable copy of the catalog — `db:import` can always rebuild the database from it.

Three commands, one per content type. Each is idempotent and resumes where the last run stopped; run `bun run build` (and deploy) afterwards to put the results live.

```bash
bun run add:projects   # crawl GitHub → write AI descriptions for new repos → publish src/data/*.json
bun run add:videos     # find YouTube tutorials → transcribe → summary + chapters → publish
bun run add:posts      # write new blog articles → hydrate src/content/blog → audit
bun run status         # what's queued: DB counts + local coverage
```

| Command | Needs in `.env` | Tunables (env vars) |
|---|---|---|
| `add:projects` | `DATABASE_URL`, `GITHUB_TOKEN`, `LLM_API_KEY` + `LLM_BASE_URL` (or `OPENAI_API_KEY`) | `CRAWL_HOURS` (4) caps the crawl; `ENRICH_LIMIT` (25) caps LLM descriptions per run; `ENRICH_SINCE_DAYS` (14) |
| `add:videos` | `DATABASE_URL`, `YOUTUBE_API_KEY`, LLM key (or a local LLM, below) | `LIMIT` (1000), `WORKERS` (8), `VPN_DIR` (~/vpn-wg) for IP rotation; `VIDEO_LLM_URL` + `VIDEO_LLM_MODEL` (or the project-wide `LLM_BASE_URL`) for a local server |
| `add:posts` | LLM key (`OPENROUTER_API_KEY` or `OPENAI_API_KEY`) | `BLOG_COUNT` (10), `BLOG_CONCURRENCY` (3) |

`add:posts` bills an LLM for `BLOG_COUNT` brand-new articles on every run, so run it when you want more articles rather than on a schedule.

Every pipeline LLM step — project descriptions, video summaries and description rewrites, blog
articles — can run on a local OpenAI-compatible server instead of a paid API. For LM Studio, set in `.env`:
`LLM_BASE_URL=http://localhost:1234/v1`, `LLM_MODEL=openai/gpt-oss-20b`, `LLM_API_KEY=lm-studio`, and load
the model with a 32768 context length (the 8k default overflows on long transcripts and articles).
Step-level settings still win (`FACTORY_BASE_URL`/`FACTORY_MODEL` for the blog, `VIDEO_LLM_URL`/`VIDEO_LLM_MODEL`
for videos). Video transcription itself fetches YouTube's captions, and the site's chat widget runs on AWS,
so neither uses the local model.

### Individual steps

`bun run pipeline <step>` runs one stage on its own (`bun run pipeline` lists them all):

```bash
bun run pipeline projects:scrape    # GitHub crawl only
bun run pipeline projects:publish   # Postgres → src/data/*.json (scrub + addedAt included)
bun run pipeline videos:publish     # transcribe → enrich → rewrite → publish, no new discovery
bun run pipeline blog:hydrate       # re-hydrate existing articles
bun run pipeline build              # full site build
```

## Current data flow

```text
GitHub API ── Scrapy discovery ──▶ PostgreSQL
                                      │
YouTube Data API ── discovery ────────┤
YouTube transcript endpoint ──────────┤
                                      ▼
                           workers/utils/pull-data.mjs
                            ├─ workers/projects/publish.py
                            └─ workers/videos/publish_videos.py
                                      │
                         src/data/*.json
                         src/data/videos/*.json
                         src/data/tranworkers/utils/*.json
                                      │
                          Astro static build → dist/
```

PostgreSQL is the primary repository store when `DATABASE_URL` is configured. `workers/utils/pull-data.mjs` publishes projects and video catalogs from PostgreSQL. If PostgreSQL is unavailable, it can use the optional Cloudflare Worker/R2 source configured by `MADEWITH_DATA_BASE_URL`; otherwise committed JSON remains in place.

Editorial content is separate. `workers/utils/hydrate-blog.mjs` copies `workers/posts/output/articles/**` and `workers/posts/output/assets/**` when present. If factory output is absent, it intentionally keeps committed `src/content/blog` and exits successfully.

## GitHub repository pipeline

Configure `.env`:

```dotenv
GITHUB_TOKEN=
DATABASE_URL=
```

Run discovery and publishing from the repository root:

```bash
bun run pipeline projects:scrape                          # all catalog domains
(cd workers/projects && ../.venv/bin/scrapy crawl github -a domains=laravel)   # one domain
workers/.venv/bin/python workers/projects/status.py                  # inspect shard progress
bun run pipeline projects:publish                 # PostgreSQL → src/data/*.json
```

The Scrapy pipeline writes repository metadata, topics, languages, technology links, metric snapshots, and daily star snapshots to the existing PostgreSQL schema. Raw GitHub search-result metadata is preserved so the publisher can reconstruct the generated JSON shape.

GitHub Search exposes at most **1,000 results per individual query**. Authentication improves the request limit but does not remove that cap. Broad discovery therefore needs bounded queries such as star ranges; increasing a single query past 1,000 returns HTTP 422.

GitHub topics are candidate-discovery signals, not final proof of membership. Category assignment uses the shared weighted-signal engine (`shared/classify-signals.json`, consumed by both the Worker and the publish pipeline, golden-tested on both sides); domain membership is guarded by the `github/` qualification engine (shared-vendor dependency rules, topic-breadth limits) plus the post-publish `workers/utils/scrub-cross-domain.mjs` pass. Laravel additionally has a dedicated per-tech classifier that keeps Laravel projects, packages/plugins, and Laravel-specific tools while rejecting generic integrations and content-only repositories.

CSV imports are auxiliary replay tools, not the primary scraper:

```bash
  /path/to/github_laravel.csv laravel --ensure-tech --min-stars 50

  /path/to/csv-directory --ensure-tech
```

See [`workers/projects/README.md`](workers/projects/README.md) for schema behavior, idempotency, tests, and operational details.

## YouTube videos and transcripts

Discover and publish curated English tutorial videos:

```bash
(cd workers/videos && ../.venv/bin/scrapy crawl youtube -a domains=laravel)
workers/.venv/bin/python workers/videos/publish_videos.py laravel
```

Video metadata is stored in `youtube_videos` and published to `src/data/videos/<slug>.json`. `/video/` and `/video/<generated-slug>/` render the catalog and individual video pages.

Fetch raw caption segments for discovered videos, then structure them with AI (or run everything via `bun run pipeline videos`):

```bash
workers/videos/transcribe_rotate.py ~/vpn-wg 100 1 2       # bulk fetch with VPN location rotation
workers/.venv/bin/python workers/videos/transcribe_youtube.py --slug laravel --limit 20
workers/.venv/bin/python workers/videos/enrich_transcripts.py --limit 200 --workers 8 --max-output-tokens 32000
workers/.venv/bin/python workers/videos/rewrite_descriptions.py   # clean descriptions for non-enriched videos
```

Raw captions are cached locally at `workers/videos/data/tranworkers/utils/<youtube-video-id>.json`. `enrich_transcripts.py` sends timestamped captions to the configured model (OpenRouter → `google/gemini-2.5-pro` by default; see `workers/videos/README.md` for providers and overrides) and publishes schema-v3 files at `src/data/tranworkers/utils/<youtube-video-id>.json`: AI-generated chapters, an SEO description, a Markdown `summary`, and a literal Markdown `transcription`. `src/lib/transcripts.ts` includes those files at build time. Published video descriptions resolve best-source-first: enriched `seoDescription` → LLM rewrite (`src/data/video-descriptions.json`) → sanitized raw text.

`youtube-transcript-api` uses YouTube’s anonymous transcript endpoint rather than the official Data API; blocking is purely IP-based. The fetcher fails fast after consecutive block errors (exit 75, blocked videos stay `pending`), and `transcribe_rotate.sh` rotates through WireGuard location configs until the queue drains. Permanent no-caption cases are recorded as `unavailable`.

## Generated data and pages

```text
src/
  config/
    domain-catalog.json         technology list, scrape queries, thresholds, categorization
    domains.ts                  theme/domain presentation config
  data/
    <slug>.json                 generated project catalogs
    videos/<slug>.json          generated video catalogs
    tranworkers/utils/<video-id>.json AI chapters, summary, and Markdown transcription
  lib/
    catalog.ts                  build-time project loading/ranking helpers
    videos.ts                   build-time video catalog loader
    transcripts.ts              transcript loader
    video-view.ts               video card/detail view model
  pages/
    [domain]/                   domain catalog routes
    video/                      video index, detail pages, RSS
    blog/                       editorial index, detail pages, RSS
workers/projects/
  madewith_workers/projects/             Scrapy spiders, PostgreSQL persistence, classify engine
  publish.py / publish.sh       PostgreSQL → project JSON (+ scrub + addedAt guards)
workers/videos/
  madewith_workers/videos/             YouTube discovery spider, relevance gate, DB access
  transcribe_youtube.py         raw caption fetcher (workers, fail-fast on blocks)
  transcribe_rotate.sh          VPN location rotation for bulk caption fetching
  enrich_transcripts.py         raw captions → AI chapters/summary/transcription (v3)
  rewrite_descriptions.py       LLM description rewrites for non-enriched videos
  publish_videos.py             PostgreSQL → video JSON (description preference chain)
  cleanup_videos.py             retroactive relevance-gate purge
github/                         repository qualification engine (membership rules)
shared/                         classifier signal table + JS engine (single source of truth)
workers/utils/
  pull-data.mjs                 build-time project/video hydration (+ guards)
  scrub-cross-domain.mjs        evict cross-domain contamination from published JSON
  stamp-added-at.mjs            preserve/assign per-project addedAt (RSS recency)
  hydrate-blog.mjs              optional factory-output hydration
workers/pipeline.py                     one-command drivers (status/videos/projects/build/ship)
worker/                         optional Cloudflare Worker/R2/admin backend
workers/posts/                        editorial content generator (OpenRouter, Sonnet 4.5)
```

Generated JSON can change substantially after a scrape or publish run. Review source-code changes separately from generated data before committing.

## Adding a technology

1. Add the technology to `src/config/domain-catalog.json` with its slug, display name, domain, group, GitHub query, minimum stars, and exclusions.
2. Add or reuse presentation settings in `src/config/domains.ts`.
3. Add technology-specific categorization when a topic or name is ambiguous.
4. Run discovery for the slug, publish JSON, and build:

```bash
(cd workers/projects && ../.venv/bin/scrapy crawl github -a domains=<slug>)
workers/.venv/bin/python workers/projects/publish.py <slug>
bun run build
```

## Validation

```bash
workers/.venv/bin/python workers/projects/tests/test_categorize_laravel.py
node workers/utils/pull-data.mjs
node workers/utils/hydrate-blog.mjs
bun run build
```

- `node workers/utils/pull-data.mjs` validates PostgreSQL → project/video JSON hydration.
- `node workers/utils/hydrate-blog.mjs` validates editorial hydration; “workers/posts/output/articles not found” is a successful fallback to committed blog content.
- `bun run build` validates the complete hydration and Astro generation pipeline.

## Optional Cloudflare backend

The Cloudflare Worker remains an optional scheduled/R2/admin path. It can scrape to R2, retain snapshots, serve `/data/<slug>.json`, and trigger a Pages deploy. When `DATABASE_URL` exists, local/build-time hydration prefers PostgreSQL instead.

See [`worker/README.md`](worker/README.md), [`docs/data-pipeline.md`](docs/data-pipeline.md), and [`docs/admin.md`](docs/admin.md).

## Security

- Never commit `.env` or print credential values.
- Keep `GITHUB_TOKEN`, `DATABASE_URL`, `YOUTUBE_API_KEY`, Cloudflare secrets, and proxy credentials out of generated logs and documentation.
- The repository scraper uses GitHub APIs; it does not clone or execute discovered repositories.

## Deploy to S3 + CDN invalidation

```bash
bun run build
bun run deploy:s3 --dry-run    # plan only: what uploads, what gets purged
bun run deploy:s3                 # upload changed files, purge their URLs
bun run deploy:s3 --delete     # also remove remote keys no longer in dist/
```

Uploads only files whose content differs (one bucket LIST plus a local
size/ETag compare), then invalidates exactly the URLs those files serve —
deletions included, so a removed page stops being served from the edge.

Whichever CDN is configured runs, and both may run at once, which is what a
Cloudflare-to-CloudFront migration needs: the old edge keeps serving until DNS
flips. Above `CF_PURGE_MAX_URLS` changed URLs it invalidates everything
instead — on CloudFront that collapses to a single `/*` path, and on Cloudflare
it beats batches of 100 against the per-plan rate limit.

`S3_PREFIX` picks the folder inside the bucket and is stripped when building
purge URLs. `--no-purge` uploads without touching the cache;
`--purge-everything` forces a full-zone purge.

Configuration lives in `.env` (see `.env.example`): `AWS_BUCKET`, `S3_PREFIX`,
the AWS credentials, `SITE_URL`, then `AWS_CLOUDFRONT_DISTRIBUTION_ID` and/or
`CLOUDFLARE_ZONE_ID` + `CLOUDFLARE_API_TOKEN`.

The IAM identity needs `s3:ListBucket` on the bucket, `s3:PutObject` (and
`s3:DeleteObject` for `--delete`) on its contents, and
`cloudfront:CreateInvalidation`. A Cloudflare token needs only the zone-scoped
**Cache Purge** permission. `--no-purge` uploads without touching any CDN.
