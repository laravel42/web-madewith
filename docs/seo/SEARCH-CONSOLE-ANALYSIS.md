# Search Console analysis, 2026-12-16

Source: Google Search Console, property `sc-domain:madewithwhat.net`, through the local admin's
Google sign-in. Reproduce with:

```bash
bun run quality run site.search --baseline 2026-09-26:2026-10-15 --inspect 25
```

The result log (`workers/logs/quality/<date>/<time>-site.search.json`) holds every table below,
plus the 200 pages and queries that lost the most. All numbers are Search Console's web search data
with `dataState: final`. Nothing here is estimated.

## What the property has

- Data starts on **2026-07-23**, when the property was created. There is no year-ago data and no
  complete previous 90-day window.
- The "Pages" (coverage) report and crawl stats are not available through the API. The numbers below
  come from Search Analytics, the Sitemaps API and the URL Inspection API (a sample of 25 URLs).

## Timeline (weekly, web search)

| Week of | Clicks | Impressions | Avg. position |
|---|---|---|---|
| 2026-08-03 | 14 | 2,116 | 18.6 |
| 2026-08-17 | 74 | 7,625 | 23.1 |
| 2026-08-31 | 257 | 43,679 | 13.0 |
| 2026-09-07 | 334 | 50,703 | 12.3 |
| 2026-09-14 | 245 | 27,542 | 10.6 |
| 2026-09-21 | 39 | 5,870 | 10.1 |
| 2026-09-28 | 187 | 14,080 | 9.2 |
| 2026-10-05 | 191 | 9,158 | 10.4 |
| 2026-10-12 | 101 | 5,453 | 15.6 |
| 2026-10-19 | 2 | 603 | 56.6 |
| 2026-11-16 | 0 | 662 | 51.7 |
| 2026-12-07 | 2 | 782 | 47.0 |

There were two overnight drops:

1. **2026-09-21 to 09-24**: from 17 to 30 clicks a day down to 0 or 1, and impressions from 1,262 to 52. Traffic came back on 09-26
   at roughly half the earlier impressions, with better average positions (8 to 10).
2. **2026-10-16**: from 22 clicks and 1,258 impressions on 10-15 to 1 click and 87 impressions; the average position went
   from 14 to 62. It has not recovered: the last 28 days (11-15 to 12-12) had 6 clicks and 3,384
   impressions at an average position of 53.6.

## Equivalent periods

| Window | Current | Previous |
|---|---|---|
| 7 days to 12-12 | 2 clicks, 898 impressions, pos. 48.7 | 1 click, 945 impressions, pos. 59.5 |
| 28 days to 12-12 | 6 clicks, 3,300 impressions, pos. 54.7 | 11 clicks, 1,692 impressions, pos. 42.9 |
| 90 days to 12-12 | 780 clicks, 66,999 impressions | 800 clicks, 121,030 impressions (only 51 days of data: incomplete) |

## Where the loss is

Baseline 2026-09-26 to 10-15 (after the first dip, before the second) compared with 2026-11-15 to 12-12:

| Page type | Clicks | Impressions | Position |
|---|---|---|---|
| Project pages | 446 → 2 | 22,134 → 916 | 9.9 → 46.8 |
| Gallery pages | 35 → 3 | 8,281 → 1,999 | 12.4 → 64.8 |
| Old author URLs (redirects) | 11 → 0 | 1,730 → 31 | 12.0 → 29.5 |
| Blog articles | 18 → 0 | 1,070 → 36 | 8.1 → 57.8 |
| Home | 3 → 1 | 135 → 56 | 8.1 → 18.0 |

Every gallery lost in the same way. For example vLLM went from 28 clicks to 0 (position 6.0 to 22.4), React from 30 to 0 (9.9 to 60.8), Laravel from 19 to 0
(11.6 to 46.2) and Django from 16 to 0 (17.9 to 77.0). Branded queries ("madewithwhat") still rank around 6.2, against 2.6 before. The
site is not removed from the index: its own name still finds it.

Non-branded queries went from 34 clicks to 1 (position 24.4 → 67.3). Most of the lost queries are long-tail
repository names ("bah browser", "familynido", "filament banner"), each worth 1 to 5 clicks.

## Index status (URL Inspection, 25 pages that lost the most clicks)

- 21 are "Submitted and indexed", self-canonical, fetched successfully, last crawled between
  2026-08-31 and 2026-12-10.
- 2 are 404: `/blog/astro-vs-laravel-comparison` and `/blog/twenty-crm-ecosystem-guide` without the
  trailing slash. Google last crawled the first one on **2026-10-16**, the day of the drop. Today the
  same URLs answer 301 to the slash form, so the 404 was temporary.
- 1 is "Crawled, currently not indexed" (`/blog/anythingllm-architecture-analysis/`, last crawled 10-23).
- 1 is noindex: a project removed since then.

## Sitemaps known to Google

| Sitemap | Submitted URLs | State |
|---|---|---|
| `/sitemap.xml` | 40,431 | current, read 12-16 |
| `/sitemap-0.xml` | 40,361 | the same URLs as sitemap.xml, read 12-15 |
| `/sitemap-index.xml` | 40,361 | the index of sitemap-0, read 12-14 |
| `/sitemap-1.xml` | 23,451 | **404 since the catalog fitted in one file; 1 error** |

The same URLs are submitted three times, and one submission is dead. This does no harm to ranking,
but it makes the coverage report hard to read. The fix is to remove `sitemap-1.xml`, `sitemap-0.xml` and
`sitemap-index.xml` from the property and keep `sitemap.xml`. That is a change to the Search Console
account, so it needs the owner's go-ahead (backlog SC-2).

## Correlation with changes

- **Google updates.** Google's Search Status Dashboard lists the September 2026 spam update from 09-24 to
  10-08, and no confirmed update on or near 10-16. Forum reports of unconfirmed ranking volatility
  started around 10-19. The 09-21 dip began three days *before* the spam update started.
- **Deploys.** The git history has no commits between 2026-09-14 and 2026-12-03, and there is no deploy
  log for that period. The 10-16 drop therefore cannot be matched to a deploy, a catalog change or a
  redirect change. The only dated technical sign is the 404 Google recorded for a slashless blog URL
  on 10-16.
- **Manual actions.** The API does not expose them. The owner checked the Manual actions report on
  2026-12-04 and found none.

## Assessment

What the data shows: on 2026-10-16 every page type, every gallery and every non-branded query lost
rankings at once, overnight. Positions moved from about 10 to 50 or 60, while the pages stayed indexed and
self-canonical, and branded queries still find the site.

That pattern fits a site-level re-evaluation of quality, where Google keeps the pages indexed and ranks them
much lower, better than it fits a technical failure. A technical failure removes pages or makes them unreachable, and here
the sampled pages are indexed and fetch fine. The data does not prove a cause. It does not show a penalty or
a manual action, and nothing here should be read as one.

Likely contributors, all verified in the catalog and all being worked on (see SEO-IMPLEMENTATION-PLAN
Phase A):

- The pages live today were first published in large batches: 24,491 in July, 1,196 in August,
  12,768 in September (the weeks before both drops) and 4,566 in December (`addedAt` in the gallery
  files). Most of them carry model-written text with the same structure.
- 11,436 gallery listings (27%) rest only on a GitHub topic or the repository's language, not on the
  technology appearing in the repository's own files.
- Some of the generated text was wrong: license claims, keyword stuffing, invented facts. Most of
  it was fixed on 12-15 and 12-16.
- Repositories were published twice under an old and a current name (fixed 12-16).

How to measure recovery: run `site.search` again with the same baseline 28 days after each
deploy, and compare clicks, impressions and position by page type. Do not compare against the
September peak, which included the period before the first dip.
