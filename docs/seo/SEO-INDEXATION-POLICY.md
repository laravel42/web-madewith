# Indexation policy

What each public route tells search engines, and why. The crawler (`bun run seo:crawl`, `workers/utils/crawl_site.py --check`) fails the build check when a page breaks these rules.

## Per route

| Route | Indexable | Canonical | In sitemap | Notes |
|---|---|---|---|---|
| `/` | yes | self | yes | WebSite, Organization and CollectionPage JSON-LD |
| `/<gallery>/` | yes | self | yes | lastmod = latest change among its projects |
| `/<gallery>/page/<n>/` | yes | self | **no** | Server-rendered lists (48 projects each), linked from the gallery. Kept indexable and self-canonical (Google's guidance for paginated lists) but left out of the sitemap: every project they list is in the sitemap itself. Not noindexed, so the links on them keep being followed. |
| `/<gallery>/<category>/` | yes | self | yes | Only categories with 3+ projects get a page |
| `/<gallery>/categories/` | yes | self | yes | |
| `/<gallery>/project/<slug>/`, primary copy | yes | self | yes | SoftwareSourceCode and BreadcrumbList JSON-LD |
| `/<gallery>/project/<slug>/`, other copies of a repo listed in several galleries | yes (not noindex) | primary copy | **no** | No JSON-LD (it would describe the primary's `@id` differently) |
| `/<gallery>/cards/` | **noindex, nofollow** | none | no | HTML fragment for embedding |
| `/<gallery>/llm/`, `/llm/`, `/newsletter/`, `/submit/` | **noindex** | none | no | Utility pages |
| `/blog/<slug>/` | yes | frontmatter `canonical` | yes, when self-canonical | Merged duplicate articles carry `noindex` and a canonical to the kept one |
| `/blog/` | yes | self | yes | Lists every article in HTML ("All articles"), not only the first 12 |
| `/blog/rss/` | yes | self | **no** | A list of feed links, not content for search |
| `/video/`, `/video/<slug>/` | yes | self | yes | VideoObject without a `publisher` (the channel publishes, not us) |
| `/404.html` | **noindex** | none | no | Served with HTTP 404 by CloudFront |
| Redirect pages (`[...redirect].astro`) | **noindex** | destination | no | 200 + meta refresh (S3 cannot send 301 for a path). One hop: chains are flattened at build. |
| `/admin/*` | not deployed | | no | Local only |

## Query parameters

| Parameter | Crawl | Why |
|---|---|---|
| `?tag=`, `?lang=`, `?license=` | **Disallowed in robots.txt**; links carry `rel="nofollow"` | Client-side facet filters of a gallery: unbounded combinations, each canonicalising to the gallery. Google was crawling them (GSC referring URLs, 2026-12). |
| `?author=` | **Allowed** | 27,900 old `/author/` pages redirect to `/<gallery>/?author=<login>`; Google must fetch the target to see its canonical (the gallery). |
| anything else | allowed | Nothing else is linked; any such URL canonicalises to its path. |

## Removed content

| Case | Today | Policy |
|---|---|---|
| A repo leaves one gallery but is live in another | redirect to the repo's primary live page (re-resolved at every build, `redirect-map.mjs`) | same |
| A repo moved twice | single hop to the final page (chains flattened) | same |
| Old author page | redirect to the one project, or to the gallery filtered to the author | same |
| Repo gone from the site entirely (deleted on GitHub, hidden as spam, rejected from its only gallery), 1,901 URLs | redirect to the gallery root | **Proposed: 404** (S3 serves the 404 page with status 404). A redirect to an unrelated listing is a soft 404. Needs approval: it removes 1,901 URLs at once. See SEO-IMPLEMENTATION-PLAN P0-7. |

## Sitemap rules

- Only 200, indexable, self-canonical pages (checked by the crawler on every run).
- No redirect pages, filter URLs, pagination, duplicates or utility pages.
- `/sitemap.xml` is the single file while the catalog fits in one (≤45,000 URLs); past that it becomes a sitemap index of the chunks. Before 2026-12-16 the build silently stopped writing `/sitemap.xml` at that point.
- `lastmod`: project pages use the date their content fingerprint last changed (`src/lib/page-lastmod.mjs`); galleries and category pages the latest of their projects. Home, blog and video pages carry none.
