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

### Phase A (2026-12-16), local build

| Metric | Before | After |
|---|---|---|
| Blocking crawl problems | 0 | 0 |
| Links through a redirect (crawl) | 6 | 0 |
| Article titles over 70 characters | 2 | 0 |
| Gallery footer tables contradicting the catalog's category | 73 of 76 footers carried a frozen Category column (freeCodeCamp, Next.js…) | 0: filled from the catalog at build |
| Live duplicate repository identities | not measured | 0 (206 alias rows recorded) |
| Repos shown under a pre-rename name | not measured | 22 (A-8) |
| Listings that rest on a topic or language only | not measured | 11,436 of 43,021 (A-5, decision) |
| Published repos with a GitHub creation date | 0 | 60; the full `projects.created --apply` run is pending |
| Critical text problems tracked by the deploy gate | not gated | 11, recorded as the baseline; new ones fail the deploy |
| Offline tests | 51 Python + 13 JS | 58 Python + 19 JS |
| Search Console, 28 days to 12-12 | 6 clicks, 3,384 impressions, position 53.6 (baseline 09-26..10-15: 518 clicks, 34,539 impressions, 10.5) | to be measured 28 days after the next deploy |

Verified locally only: nothing in this round is deployed.

No ranking or traffic change is claimed: nothing has been measured in Search Console since these changes.

## Log

### 2026-12-15
- Facet links nofollow; robots.txt blocks `?tag/lang/license` (SEO-06).
- License texts corrected from GitHub (CG-01, DQ-04); rewrite guard limited to the repo's license.
- 126 clone-spam repos hidden (DQ-03); 523 wrong-gallery entries removed after a Claude Sonnet check (DQ-01). Deployed.

### 2026-12-16
- `site.crawl` (`workers/quality`): crawl of every built page (or a rate-limited live sample), sitemap/canonical/redirect/link/orphan/duplicate checks, JSON report; `--check` gates the nightly, admin and scheduled-article deploys.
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
- P0-8: published slugs are frozen; `projects.identity` replaces synthetic ids with GitHub's real ones and reports renames and duplicate rows.
- P1-3: new repos need a license GitHub detects; live ones show "license: none detected" (no license file) or "license: custom" (NOASSERTION). The two are now stored apart: 1,984 licenses updated, and 560 texts whose claim about a custom license was dropped on 12-15 were restored.
- P1-4: `projects.moderation` (keyword screen → Claude verdict → `src/config/moderation.json`), nightly; 34 of 184 candidates hidden (13 explicit, 21 malicious). Clone campaigns blocked at publish.
- P1-5/P1-7: metadata merged on upsert; both evidence formats read.
- P1-1/P1-6: summary writer and SEO rewrites fact-checked; overrides record their source.
- P1-2: 19 texts repaired mechanically; the license fixer now finds lowercase override keys (21 more sentences).
- P1-9/SEO-17: video titles fitted; transcript headings demoted.
- P1-10: links through redirects repointed (48) and links to removed projects unlinked (8), in the site data, the API server's copy and the database.
- P1-11: `approve.py` holds a draft that duplicates a published article (`--force` to override).
- P1-12: article writer keeps its tools, with an untrusted-content rule.
- Identity backfill: 18,077 real GitHub ids set. It found 181 repos published twice under an old and a current name (230 pages); the old-name copies are hidden and redirect to the current page (`projects.identity`).

### 2026-12-16 (Phase A of the recovery brief)
- Baseline before changes: 51 Python + 13 JS tests pass; crawl clean (78,580 pages, 40,431 in the sitemap); 38,452 repos on 43,021 pages.
- Search Console analysed (`site.search`, SEARCH-CONSOLE-ANALYSIS.md): two overnight drops, 09-21 (recovered 09-26) and 10-16 (not recovered). Every page type and gallery fell from about position 10 to 50 or 60 while pages stayed indexed and self-canonical; branded queries still rank. No confirmed Google update on 10-16; no deploy log for that period. Cause not proven.
- Search Console has 4 sitemap submissions for the same URLs, one of them 404 (decision A-2).
- Classification consistency: gallery footer tables (73 of the 76 footers) froze categories and stars that contradicted the catalog (freeCodeCamp Docs vs Apps, Next.js DevTools vs Libraries). They are now filled from the catalog at build.
- Relationship labels: project pages show "<tech> · built with / works with / tagged", following the classifier's evidence.
- Technology qualification measured: 11,436 listings (27%) rest on a topic or language only, including ui-ux-pro-max-skill, RuView and 30-Days-Of-JavaScript in React. Impact assessment and options in A-5 (decision). Codewhale was already rejected; freeCodeCamp is genuine; Bun's React is a devDependency (A-6).
- Identity: Docusaurus, Reactive Resume, Flarum and Aimeos verified. The 206 old-name rows now record `duplicate_of` in the database, and the report counts live duplicate identities (0). 22 repos are still shown under their pre-rename name (A-8).
- Catalog totals verified consistent; reports carry a catalog snapshot id.
- `projects.created`: GitHub creation dates for published repos (the column was empty for all 44,108 rows). Its first full run lost its work to Postgres's idle-transaction timeout; it now saves every 1,000 rows.
- `/insights/` with a first reproducible report, *Open-source licenses in the MadeWithWhat catalog* (CSV, method, limits). Rebuild: `bun run insights build open-source-licenses`.
- `site.gate` in the pre-deploy pipeline: a deploy that adds a new license claim, prompt leak, bad link or broken Markdown problem fails; existing ones are reported.
- Two article titles shortened through `seoTitle`. A link test no longer depends on the local build.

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
