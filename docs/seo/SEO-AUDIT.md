# SEO audit — madewithwhat.net

Baseline measured 2026-12-16 on the build deployed that day (`workers/utils/crawl_site.py`, report `workers/logs/seo/crawl/dist-2026-12-16T0013.json`) and the published data (`workers/utils/quality_report.py`). Every finding below was checked against the code and the build; historical claims that could not be reproduced are marked.

## Baseline

| Metric | Value |
|---|---|
| Built pages | 80,693 (46,446 HTML pages + 34,247 redirect pages) |
| Indexable pages | 41,510 |
| Sitemap URLs | 40,647 — all 200, indexable and self-canonical (0 failures) |
| Unique repos / project pages | 38,726 / 43,398 (4,008 repos in 2+ galleries) |
| Click depth from home | 87 at 1, 5,244 at 2, 23,919 at 3, 17,041 at 4 |
| Redirect chains | 213 |
| Links through a redirect | 29 targets |
| Indexable orphan pages | 1 (4 more were a crawler false positive, fixed) |
| Titles over 70 characters | 443 |
| Google (GSC sample of 288 key pages, 2026-12-15) | home and most galleries indexed; paginated lists "unknown" or "discovered, not indexed" |

## Findings

Severity: P0 = wrong signals to search engines or wrong facts on pages at scale; P1 = quality or efficiency; P2 = polish.

| ID | Sev | Component | Evidence | Root cause | Fix | Status | Tests |
|---|---|---|---|---|---|---|---|
| SEO-01 | P0 | Redirects | 213 two-hop chains, e.g. `/angular/project/acrd-app/` → `/react/project/acrd-app/` → `/react/` | `redirect-map.mjs` used the stored target as is; targets went stale when the target page was itself removed | Build re-resolves each repo to its live primary page and flattens chains | **Fixed** (0 chains in build) | `src/lib/redirect-map.test.mjs` |
| SEO-02 | P0 | Redirects | `/express/project/next-js/` → `/express/` while `/react/project/next-js/` exists (254 such) | Removal tools write `to: /<gallery>/`; mixed-case `repo` keys never re-resolved | Same as SEO-01 (lookup is lowercased) | **Fixed** | same |
| SEO-03 | P0 | Redirects | 1,901 URLs of repos gone from the site redirect to a gallery root | No 404/410 path for removed repos | No redirect page for a project page whose repo is on no gallery: 404 (entries kept, so a returning repo redirects again) | **Fixed** 2026-12-16 | `redirect-map.test.mjs` |
| SEO-04 | P0 | Sitemap | 40,647 URLs vs the plugin's 45,000-per-file chunk; with 2 chunks the build only warned and did not write `/sitemap.xml` (robots.txt points there) | `singleSitemap()` handled one chunk only | Writes a sitemap index to `/sitemap.xml` when chunked; ledger clean-up applies to every chunk | **Fixed** | build check |
| SEO-05 | P0 | robots | 4,783 `/author/*` redirects lead to `?author=` URLs, which robots.txt disallowed (added 2026-12-15) | Facet block also covered `?author=` | `?author=` allowed again; `?tag/lang/license` stay blocked | **Fixed** | crawl |
| SEO-06 | P0 | Facets | Google crawled `/<g>/?tag=…` (GSC referrers); ~10 facet links per project page | Facet filters linked as plain `<a>` | `rel=nofollow` + robots Disallow (2026-12-15) | **Fixed** | crawl |
| SEO-07 | P1 | JSON-LD | `/nuxt/project/nx/` published SoftwareSourceCode with the Angular `@id` but "Made with Nuxt" `isPartOf` | Every copy emitted structured data | Only the primary copy emits it | **Fixed** | crawl |
| SEO-08 | P1 | JSON-LD | `author: Person` for organisations (vercel, microsoft, nrwl); `license: "—"` | Owner type not in data | `author` dropped; license as SPDX URL, only when detected | **Fixed** | — |
| SEO-09 | P1 | JSON-LD | VideoObject `publisher: MadeWithWhat` for third-party YouTube videos | Template | `publisher` removed | **Fixed** | — |
| SEO-10 | P1 | JSON-LD | Gallery and category ItemLists linked non-canonical copies (~4.6k) | `/<thisGallery>/project/<slug>/` | ItemLists use `canonicalProjectPath` | **Fixed** | — |
| SEO-11 | P1 | Internal links | Project cards in a gallery link that gallery's copy, which canonicalises elsewhere for 4,672 pages | By design (keeps the visitor in the gallery) | Keep; revisit if GSC shows "Duplicate, Google chose different canonical" growing | Open (accepted) | — |
| SEO-12 | P1 | Blog | `/blog/twenty-crm-ecosystem-guide/` indexable but linked only from 3 noindexed duplicates; blog index HTML lists 12 of 55 articles | Index paginates in the browser | "All articles" list in the HTML | **Fixed** (verified: 0 orphans) | crawl |
| SEO-13 | P1 | Sitemap | `/blog/rss/` (a list of feed links) in the sitemap | Not filtered | Excluded | **Fixed** | crawl |
| SEO-14 | P1 | Sitemap lastmod | Every gallery lastmod moved nightly with `scrapedAt` | lastmod source | Latest project change in the gallery | **Fixed** | — |
| SEO-15 | P2 | 404 | `/404.html` canonical `/404/` (does not exist) | NetworkLayout always emitted a canonical | No canonical on noindex pages | **Fixed** | crawl |
| SEO-16 | P2 | Titles | 443 titles over 70 characters | Long project names + suffix | Video titles fitted to 65 characters (all 443 were video pages with YouTube titles) | **Fixed** | crawl |
| SEO-17 | P2 | Headings | 2 video pages with two H1s (from transcript markdown) | Markdown H1 in transcript | Summary/transcript headings demoted one level | **Fixed** | crawl |
| SEO-18 | P1 | URLs | 30 project URLs now show a different repo than before (`/vue/project/website/` discordjs → honojs) | Slugs depend on star order within a gallery; identity keyed on fullName | Published slugs frozen (`unique_slugs(previous=…)`); real GitHub ids backfilled | **Fixed** (existing URLs kept as they are now) | `test_frozen_slugs.py` |
| SEO-19 | P1 | OG | Every project page shares its gallery's OG image | No per-project image | Backlog (per-project OG card) | Open | crawl |
| SEO-21 | P1 | Sitemap | `/ollama/project/llm/` and `/llamaindex/project/llm/` left out of the sitemap | The utility-page filter `/(newsletter|submit|llm)/$` matched any path ending in `/llm/` | Filter anchored to `/llm/` and `/<gallery>/llm/` | **Fixed** (next build) | crawl |
| SEO-20 | P2 | Hosting | `public/_headers` uses Cloudflare Pages syntax; deploy is S3/CloudFront | Not a defect: `deploy_s3.py` mirrors its rules on upload | Closed | — |

### Historical claims checked

| Claim | Result |
|---|---|
| `/svelte/project/site/` and `/sveltekit/project/site/` are duplicate pages | Confirmed pattern: 4,008 repos in 2+ galleries. Handled by rel=canonical to a primary gallery + sitemap exclusion (no index bloat); SEO-07/10 fixed the remaining conflicts. |
| Thin author pages removed | Confirmed: 27,900 `/author/` URLs are redirects (SEO-05). |
| LaRecipe in the React gallery | Not reproducible: `saleem-hadad/larecipe` is not in the React gallery data. |
| Pagination is client-only | False for galleries (server-rendered `/page/N/`), true for the blog index (SEO-12). |
