# SEO and data quality progress

How to measure: `bun run seo:crawl` (needs a build in `dist/`), `bun run seo:quality` (published data + local DB), `bun run test`.

## Metrics

| Metric | 2026-12-15 (before) | 2026-12-16 (after, local build) |
|---|---|---|
| Sitemap URLs failing a rule (non-200, noindex, non-canonical, redirect, query) | 0 | 0 — now enforced before every deploy |
| Redirect chains | 213 | **0** |
| Project URLs redirecting to a bare gallery | 2,072 | 1,901 (all are repos gone from the site; decision P0-7) |
| Canonicals to missing pages | 1 (404 page) | **0** |
| Indexable orphan pages | 1 real (`/blog/twenty-crm-ecosystem-guide/`) | **0** |
| Project pages wrongly kept out of the sitemap | 2 (`/ollama/project/llm/`, `/llamaindex/project/llm/`) | 0 after the next build |
| Wrong license claims in project texts | 2,216 projects | 35 (short summaries of projects with no license; regeneration queue) |
| Licenses differing from GitHub | 180 | 0 (all 38,995 checked 2026-12-15) |
| Wrong-gallery entries (Claude check) | 524 of 1,353 suspects | 0 published; 523 locked with `manual_override` |
| Clone-spam repos published | 126 | 0 |
| "Actively developed" template claims | 43,398 | only for pushes within 6 months |
| Texts failing content checks | — | 256 (170 keyword stuffing, 44 repo-relative links, 35 license, 3 markdown, 3 leak, 1 repeat) |
| Offline tests | 30 runnable, no runner | **40 Python + 12 JS**, `bun run test` |

No ranking or traffic change is claimed: nothing has been measured in Search Console since these changes.

## Log

### 2026-12-15
- Facet links nofollow; robots.txt blocks `?tag/lang/license` (SEO-06).
- License texts corrected from GitHub (CG-01, DQ-04); rewrite guard limited to the repo's license.
- 126 clone-spam repos hidden (DQ-03); 523 wrong-gallery entries removed after a Claude Sonnet check (DQ-01). Deployed.

### 2026-12-16
- `workers/utils/crawl_site.py`: crawl of every built page (or a rate-limited live sample), sitemap/canonical/redirect/link/orphan/duplicate checks, JSON report; `--check` gates the nightly, admin and scheduled-article deploys.
- Redirects re-resolved to the repo's live primary page and flattened (SEO-01/02); `?author=` unblocked (SEO-05).
- Sitemap survives 45,000+ URLs; gallery lastmod from content; `/blog/rss/` and the `llm` slug filter fixed (SEO-04, 13, 14).
- JSON-LD: primary copy only, no invented author/publisher, SPDX license URL, ItemLists to canonical pages (SEO-07 to 10).
- Blog index lists every article in HTML (SEO-12). 404 page without canonical (SEO-15).
- `manual_override` / `override_source` on `repository_technologies`; both classifiers and the fallback publish query respect it (DQ-02).
- About writer: untrusted-source framing, private-address guard for homepage fetches, `content_checks` before saving (CG-02, CG-03). `content_factory` writes drafts by default (CG-04). External links in generated text are `nofollow ugc` (CG-05). Honest `long2` (CG-06).
- Bug caught by the new tests: the license fixer's sentence splitter needed a capital letter, so 8 texts lost a neighbouring sentence on 2026-12-15; repaired from git history.
- Crawler bug: the word "nofollow" in a card's `data-desc` was read as a rel value; fixed, with a test.

## Open decisions

- P0-7: 1,901 redirects of removed repos → 404.
- P0-8: stable identity (GitHub `databaseId`) and frozen slugs.
- P1-3: license eligibility for unlicensed repos.
- P1-12: code execution in the article writer.

## Rollout notes

- Deploy order: build → `seo:crawl` → upload. A failing check stops the upload.
- The schema change is additive (`ADD COLUMN IF NOT EXISTS`) and already applied to the local DB; `bun run db:migrate` applies it elsewhere.
- Redirect targets change for ~250 URLs (gallery root → the repo's live page). No URL is removed.
