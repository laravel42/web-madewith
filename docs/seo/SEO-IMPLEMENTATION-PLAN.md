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
| P0-7 | **Decision**: 1,901 URLs of repos gone from the site → 404 instead of a redirect to the gallery (soft 404). Implementation: `buildRedirectMap` skips entries whose repo is not live and whose old path is a project page; `site.crawl` then reports them as gone. Risk: loses any residual link equity of those URLs (most are spam or dev-only listings). | Done 2026-12-16 |
| P0-8 | **Decision**: stable identity. Fetch `databaseId` in the scraper's GraphQL query, backfill the 18,531 synthetic ids (≈370 GraphQL calls, free), key overrides/hidden/categories by id as well as name, and freeze a project's slug once published (new same-name repos get the owner suffix instead of taking the slug). Changes URL assignment logic; existing URLs unchanged. | Done 2026-12-16 |
| P0-9 | Run the crawler check in `workers/nightly.sh` and the admin deploy job before uploading; stop the deploy on failure | Done |

## P1 — quality and efficiency

Status 2026-12-16: P1-1 done for the About and summary writers and the SEO rewrites (gallery copy and video text still unchecked); P1-2 done for the mechanical problems (19 texts), 170 keyword-stuffed texts wait for a model rewrite; P1-3 decided (license required for new repos, badge for live ones); P1-4, P1-5, P1-6, P1-7, P1-9, P1-10, P1-11 done; P1-12 decided (keep tools, untrusted-content rule); P1-8 open.

| ID | Item |
|---|---|
| P1-1 | Content validation for every writer (summary, SEO rewrites, gallery copy, video text), not only the About writer; failing texts go to a regeneration queue (`projects.report` lists them today) |
| P1-2 | Regenerate the 250 texts the quality report flags (keyword stuffing, leftover license claims, broken Markdown), most-starred first |
| P1-3 | **Decision**: license eligibility. Options: (a) keep unlicensed repos but never call them open source (current); (b) require a detected license for new repos; (c) show "source available / no license" on the page |
| P1-4 | Moderation stage before publish: run `is_harmful`, `is_clone_spam`, a mirror/template check and an adult-content keyword screen for every repo, not only repos that fit no gallery |
| P1-5 | `madewith_github.upsert_repository`: merge metadata instead of replacing it |
| P1-6 | Provenance on overrides (`_source: "fix-pages:claude-sonnet"`) so bulk rewrites can be told from hand edits |
| P1-7 | Normalise technology evidence to one format so `gallery_relation` works for every writer |
| P1-8 | Per-project OG images; `og:type` article/website per route |
| P1-9 | Title length: shorten the 443 titles over 70 characters |
| P1-10 | Run `projects.links` over gallery config footers (links through redirects) |
| P1-11 | Editorial dedup before writing: compare the brief against published titles/keyphrases (the Twenty CRM topic was written 4 times; 3 are now noindex duplicates) |
| P1-12 | **Decision**: article writer tools (code execution next to web content) |

## Phase A — 2026-12-16 brief (verification and recovery)

Baseline taken 2026-12-16 before any change. All 51 Python and 13 JS tests pass. `seo:crawl`: 78,580 pages, 41,290
indexable, 40,431 in the sitemap, no blocking problem. `projects.report`: 38,452 repos on 43,021 pages.
Search Console: see SEARCH-CONSOLE-ANALYSIS.md. Each item below was checked against the current
code, data and live site. Earlier audits were not assumed to still hold.

| ID | Verified problem | Affected | Root cause | Fix | Acceptance | Status |
|---|---|---|---|---|---|---|
| A-1 | Organic traffic fell overnight on 2026-10-16: positions went from about 10 to 50 or 60 on every page type and gallery; pages stay indexed | Whole site: 518 → 6 clicks per 28 days | Not proven. The pattern fits a site-level quality re-evaluation, not a technical failure (SEARCH-CONSOLE-ANALYSIS.md) | `site.search` stage for repeatable measurement; quality work below | Same-baseline comparison 28 days after each deploy | Analysed |
| A-2 | Search Console has 4 sitemaps for the same URLs; `/sitemap-1.xml` answers 404 (1 error) | 4 submissions | Old chunked sitemap names left in the property | Remove `sitemap-0.xml`, `sitemap-1.xml`, `sitemap-index.xml` from the property, keep `sitemap.xml` | Sitemaps API lists only `sitemap.xml` with 0 errors | **Decision** (account change) |
| A-3 | Gallery footer ranking tables contradict the catalog: freeCodeCamp is "Docs" there and "Apps" on its card and page; Next.js is "DevTools" there and "Libraries" in the data | 73 of the 76 gallery footers have a Category column | Model-written footers freeze category and stars when saved | `syncFactTables` (src/lib/footer-facts.ts) fills Category and stars from the catalog at build | `footer-facts.test.ts`; built React footer shows Apps and Libraries | Done |
| A-4 | Every listing reads the same whatever the evidence: a repo tagged `react` on GitHub looks the same as one built with React | 43,021 pages | `relation` was used only in titles and meta descriptions | A relation badge on the project page: "React · built with / works with / tagged", with the evidence in its title | `relation.test.ts` | Done |
| A-5 | 11,436 listings (27%) are on a gallery with no evidence beyond a GitHub topic or the repo's language. Examples: ui-ux-pro-max-skill (Python), RuView (Rust) and 30-Days-Of-JavaScript in React | 11,436 pages; 10,251 are the repo's only listing; 3,215 had impressions and 201 had clicks (Aug to Dec) | The publisher accepts `uncertain` pairs as "listed" | Options: (a) unlist pairs without manifest evidence (10,251 pages go 404); (b) keep them but noindex; (c) **recommended**: scan the manifests again and run the Claude gallery check on these pairs, and unlist only the ones that fail | After the change, no published listing rests on a topic alone | **Decision** (mass URL change) |
| A-6 | Bun is "built with React" in the React gallery; React is only in its root package.json (tests and benchmarks) | 1 page (pattern: monorepo dev dependencies) | Any manifest dependency scores +100 | Tell dev/test dependencies apart in `classify_tech` (needs the manifest's dependency section) | Bun is shown as "works with" or "tagged" | Open |
| A-7 | Same repository under two names | 206 DB rows | Imported before and after a rename | `projects.identity` records `duplicate_of` / `duplicate_of_id` on the old row; `projects.report` counts live duplicates | `published_duplicate_identities` = 0 (now 0) | Done |
| A-8 | 22 repos are published under their name before a rename, because the current-name row has not qualified | 22 pages | Rename detected after publish | Show the current GitHub name and link and keep the URL (publish reads `metadata.github_name`) | Report `published_under_old_name` = 0 | Open |
| A-9 | Docusaurus, Reactive Resume, Flarum and Aimeos duplicates | — | — | Verified. facebook/docusaurus and reactive-resume/app are old names, hidden and redirected. flarum/flarum (skeleton) and flarum/framework (core) are different repos, as are the 6 aimeos/* repos (Laravel package, distribution, headless, TYPO3, Symfony, Pagible) | — | No change needed |
| A-10 | No GitHub creation date in the database | 44,108 rows (`github_created_at` empty) | Never fetched | `projects.created` fills empty values from GraphQL `createdAt`, saving every 1,000 | 0 published repos without a date | Stage ready; the first full run saved nothing (idle-transaction timeout, fixed), 60 filled; full run (~40 min) pending |
| A-11 | Catalog totals | — | — | Verified consistent. The home page counts distinct repos (38,452), each gallery counts its listings, and GitHub's `totalRepos` is shown nowhere. There is no About page (`/about/` is 404) | Reports carry a catalog snapshot id | Verified |
| A-12 | Star history covers 5 days (12-03 to 12-10), not all repos each day | `repository_star_snapshots` | Snapshots taken irregularly | Daily snapshot of every published repo in the nightly job; growth rankings only after 30 days | 30 consecutive daily snapshots | Open |
| A-13 | Two article titles over 70 characters | 2 articles | Long editorial titles | `seoTitle` added (58 and 62 characters) | `articles.report` long_title = 0 | Done |
| A-14 | Leftover content problems | 170 keyword-stuffed About texts, 47 listed videos without a summary, 1 pair of videos with the same title | Model output | Regeneration queue (needs model credits) | `projects.report` keyword_stuffing < 50 | Open |
| A-15 | No original research section | — | — | `/insights/` with a first reproducible report (licenses), CSV data, methodology and limits (`workers/insights`) | The report rebuilds from the catalog with one command | Done |

### Phase B and later (not started)

Stronger qualification evidence (dev and prod dependencies, imports, file structure), project page
facts with their source and date, trending rankings (after A-12), comparisons and alternatives,
topic hubs, Ask MadeWithWhat retrieval from catalog queries, an About and methodology page, a
corrections form, badges and embeds, and Core Web Vitals field data.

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
