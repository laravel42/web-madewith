# SEO and data quality implementation plan

Prioritised backlog. Done items move to SEO-PROGRESS.md. Items marked **decision** need the owner's approval before work starts (destructive, costly or strategic).

## P0 — wrong signals or wrong facts at scale

| ID | Item | Status |
|---|---|---|
| P0-1 | Reusable crawler + sitemap/canonical/redirect/link checks (`bun run seo:crawl`) | Done |
| P0-2 | Redirects: re-resolve to the live primary page, flatten chains | Done |
| P0-3 | Sitemap past 45,000 URLs; lastmod for galleries; exclude `/blog/rss/` | Done |
| P0-4 | Manual-override protection for technology verdicts | Done |
| P0-5 | License truth: GitHub lookup, corrected texts, generation-time check | Done |
| P0-6 | Prompt-injection framing and SSRF guard in the About writer | Done |
| P0-7 | **Decision**: 1,901 URLs of repos gone from the site → 404 instead of a redirect to the gallery (soft 404). Implementation: `buildRedirectMap` skips entries whose repo is not live and whose old path is a project page; `crawl_site.py` then reports them as gone. Risk: loses any residual link equity of those URLs (most are spam or dev-only listings). | Done 2026-12-16 |
| P0-8 | **Decision**: stable identity. Fetch `databaseId` in the scraper's GraphQL query, backfill the 18,531 synthetic ids (≈370 GraphQL calls, free), key overrides/hidden/categories by id as well as name, and freeze a project's slug once published (new same-name repos get the owner suffix instead of taking the slug). Changes URL assignment logic; existing URLs unchanged. | Done 2026-12-16 |
| P0-9 | Run the crawler check in `workers/nightly.sh` and the admin deploy job before uploading; stop the deploy on failure | Done |

## P1 — quality and efficiency

Status 2026-12-16: P1-1 done for the About and summary writers and the SEO rewrites (gallery copy and video text still unchecked); P1-2 done for the mechanical problems (19 texts), 170 keyword-stuffed texts wait for a model rewrite; P1-3 decided (license required for new repos, badge for live ones); P1-4, P1-5, P1-6, P1-7, P1-9, P1-10, P1-11 done; P1-12 decided (keep tools, untrusted-content rule); P1-8 open.

| ID | Item |
|---|---|
| P1-1 | Content validation for every writer (summary, SEO rewrites, gallery copy, video text), not only the About writer; failing texts go to a regeneration queue (`quality_report.py` lists them today) |
| P1-2 | Regenerate the 250 texts the quality report flags (keyword stuffing, leftover license claims, broken Markdown), most-starred first |
| P1-3 | **Decision**: license eligibility. Options: (a) keep unlicensed repos but never call them open source (current); (b) require a detected license for new repos; (c) show "source available / no license" on the page |
| P1-4 | Moderation stage before publish: run `is_harmful`, `is_clone_spam`, a mirror/template check and an adult-content keyword screen for every repo, not only repos that fit no gallery |
| P1-5 | `madewith_github.upsert_repository`: merge metadata instead of replacing it |
| P1-6 | Provenance on overrides (`_source: "fix-pages:claude-sonnet"`) so bulk rewrites can be told from hand edits |
| P1-7 | Normalise technology evidence to one format so `gallery_relation` works for every writer |
| P1-8 | Per-project OG images; `og:type` article/website per route |
| P1-9 | Title length: shorten the 443 titles over 70 characters |
| P1-10 | Run `fix-article-links.mjs` over gallery config footers (links through redirects) |
| P1-11 | Editorial dedup before writing: compare the brief against published titles/keyphrases (the Twenty CRM topic was written 4 times; 3 are now noindex duplicates) |
| P1-12 | **Decision**: article writer tools (code execution next to web content) |

## P2

Core Web Vitals measurement per page type (Lighthouse on a sample), per-day model cost totals, deploy from a clean checkout in `publish_due.py`, remove `public/_headers` or port it to CloudFront, two-H1 video pages, multi-category support, the old `categories.ts` classifier.

## Targets (set from the baseline)

| Metric | Baseline 2026-12-16 | Target |
|---|---|---|
| Sitemap URLs failing a rule | 0 | 0 (enforced) |
| Redirect chains | 213 | 0 |
| Redirects to a bare gallery from a project page | 2,072 | 0 after P0-7 |
| Broken internal links (dist crawl) | 0 | 0 |
| Wrong license claims in published text | 2,216 → 35 | 0 |
| Wrong-gallery entries (Claude check) | 524 | re-check new pairs nightly |
| Published repos with detected license | 73% | report, decision P1-3 |
| Texts failing content checks | 256 | < 50 |
