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
- the `crawl` stage (`workers/quality`): crawl of every built page (or a rate-limited live sample), sitemap/canonical/redirect/link/orphan/duplicate checks, JSON report; `--check` gates the nightly, admin and scheduled-article deploys.
- Redirects re-resolved to the repo's live primary page and flattened (SEO-01/02); `?author=` unblocked (SEO-05).
- Sitemap survives 45,000+ URLs; gallery lastmod from content; `/blog/rss/` and the `llm` slug filter fixed (SEO-04, 13, 14).
- JSON-LD: primary copy only, no invented author/publisher, SPDX license URL, ItemLists to canonical pages (SEO-07 to 10).
- Blog index lists every article in HTML (SEO-12). 404 page without canonical (SEO-15).
- `manual_override` / `override_source` on `repository_technologies`; both classifiers and the fallback publish query respect it (DQ-02).
- About writer: untrusted-source framing, private-address guard for homepage fetches, `quality.rules` before saving (CG-02, CG-03). `content_factory` writes drafts by default (CG-04). External links in generated text are `nofollow ugc` (CG-05). Honest `long2` (CG-06).
- Bug caught by the new tests: the license fixer's sentence splitter needed a capital letter, so 8 texts lost a neighbouring sentence on 2026-12-15; repaired from git history.
- Crawler bug: the word "nofollow" in a card's `data-desc` was read as a rel value; fixed, with a test.

### 2026-12-16 (second round, decisions taken)
- P0-7: project URLs of repos on no gallery answer 404 (1,901 redirect pages no longer built; reversible).
- P0-8: published slugs are frozen; the `identity` stage replaces synthetic ids with GitHub's real ones and reports renames and duplicate rows.
- P1-3: new repos need a license GitHub detects; live ones show "license: none detected" (no license file) or "license: custom" (NOASSERTION). The two are now stored apart: 1,984 licenses updated, and 560 texts whose claim about a custom license was dropped on 12-15 were restored.
- P1-4: the `moderation` stage (keyword screen → Claude verdict → `src/config/moderation.json`), nightly; 34 of 184 candidates hidden (13 explicit, 21 malicious). Clone campaigns blocked at publish.
- P1-5/P1-7: metadata merged on upsert; both evidence formats read.
- P1-1/P1-6: summary writer and SEO rewrites fact-checked; overrides record their source.
- P1-2: 19 texts repaired mechanically; the license fixer now finds lowercase override keys (21 more sentences).
- P1-9/SEO-17: video titles fitted; transcript headings demoted.
- P1-10: links through redirects repointed (48) and links to removed projects unlinked (8), in the site data, the API server's copy and the database.
- P1-11: `approve.py` holds a draft that duplicates a published article (`--force` to override).
- P1-12: article writer keeps its tools, with an untrusted-content rule.
- Identity backfill: 18,077 real GitHub ids set. It found 181 repos published twice under an old and a current name (230 pages); the old-name copies are hidden and redirect to the current page (the `identity` stage).

## Still open

- 170 keyword-stuffed About texts need a model rewrite (regeneration queue in the quality report).
- Gallery copy and video text are not fact-checked at generation time.
- Per-project OG images (P1-8); two blog titles over 70 characters; two different videos share a title.
- Core Web Vitals measurement; per-day model cost totals; `publish_due.py` deploys the working tree.

## Rollout notes

- Deploy order: build → `seo:crawl` → upload. A failing check stops the upload.
- The schema change is additive (`ADD COLUMN IF NOT EXISTS`) and already applied to the local DB; `bun run db:migrate` applies it elsewhere.
- Redirect targets change for ~250 URLs (gallery root → the repo's live page).
- Removed URLs: 1,901 old project URLs of repos on no gallery, plus the 37 pages of the 34 moderated repos, answer 404 after the next deploy (`deploy:s3 --delete` removes their redirect files). Their entries stay in `src/data/redirects.json`, so a repo that returns redirects again.
