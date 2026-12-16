# Content quality pipeline

`workers/quality` checks and fixes what the site publishes: technical SEO of the build, licenses,
generated text, internal links, gallery membership, moderation and repository identity. Findings
and history are in `docs/seo/`.

## Running it

One pipeline per content type: projects, articles and videos. A site check gates deploys.

```bash
bun run quality list                            # stages and pipelines
bun run quality run projects                    # a pipeline, dry run: what would change
bun run quality run projects --apply            # change it
bun run quality run articles.links --apply      # one stage
bun run quality run nightly --apply             # projects, articles and videos
bun run seo:crawl                               # pre-deploy gate: crawl + no new content problems
bun run seo:quality                             # the three reports
bun run quality run site.search                 # Search Console: last 28 days vs the 28 before
bun run quality run site.search --baseline 2026-09-26:2026-10-15 --inspect 25
```

Without `--apply` every stage is a dry run: it reports what it would change and writes nothing.
The only exception is a model verdict (moderation, gallery fit). It is a record, not a site
change, so it is kept and never paid for twice. Each stage's result is written to
`workers/logs/quality/<date>/<time>-<stage>.json`, with the affected records and their evidence.
Model calls are logged with the other LLM calls (admin → Logs).

The admin Jobs page has a Quality section with Projects, Articles, Videos and Site groups.
`workers/nightly.sh` runs the three content pipelines as separate steps after publishing. Every
deploy (nightly, the admin's "Build, then deploy", the scheduled article publisher) runs `seo:crawl`
first and stops on a failure.

## Pipelines

| Pipeline | Stages |
|---|---|
| `projects` | moderation → gallery-fit → licenses → texts → links → report |
| `articles` | texts → links → report |
| `videos` | texts → links → report |
| `nightly` | projects → articles → videos |
| `fix` | every texts and links stage, plus projects.licenses (no model calls) |
| `predeploy` | site.crawl → site.gate (run with `--check`) |

## Stages

| Stage | Writes | What it does |
|---|---|---|
| `projects.moderation` | `moderation.json`, hidden list | A keyword screen, then a Claude verdict. Explicit or malicious repos are hidden; manual verdicts are never replaced. |
| `projects.gallery-fit` | DB, gallery files, redirects | Claude judges listings whose text never names the gallery's technology. A "no" is rejected in the DB with `manual_override` and taken off the gallery. |
| `projects.identity` | DB, hidden list, redirects | Real GitHub ids for synthetic rows. A repo published under an old and a current name is merged into the current one; the old row records `duplicate_of`. |
| `projects.created` | DB | GitHub creation dates (`github_created_at`) for published repos; fills empty values only. |
| `projects.licenses` | gallery files, overrides | Licenses from GitHub (`--refresh new\|all\|none`). Sentences that claim another license are corrected. |
| `projects.texts` | overrides, gallery files | Repo-relative links point at GitHub, localhost links become text, unclosed code fences are closed. |
| `projects.links` | project texts, gallery copy (site, API server, DB) | Links through a redirect go to its destination; links to removed projects become text. |
| `projects.report` | no | Catalog, listings by relation (built / works / tagged only), live duplicate identities, repos shown under a pre-rename name, license coverage, classifier verdicts, problems in project text. |
| `articles.texts` | article files | Localhost links and unclosed code fences in bodies (drafts included). |
| `articles.links` | article files | Internal links in bodies. |
| `articles.report` | no | Body problems, front matter (missing or long title and description, missing image), duplicate topics, merged duplicates. |
| `videos.texts` | transcript files | Localhost links and unclosed code fences in summaries and transcriptions. |
| `videos.links` | transcript files | Internal links in summaries, transcriptions and SEO descriptions. |
| `videos.report` | no | Listed videos with no summary, generated text for unlisted videos, hidden videos still listed, duplicate titles, missing SEO descriptions, problems in summaries. |
| `site.crawl` | no | Parses every page of `dist/`: sitemap eligibility, canonicals, redirects, links, orphans, duplicates, headings, JSON-LD. `--check` fails on a blocking problem; `--live` checks a rate-limited sample of the live site. |
| `site.gate` | no | Critical text problems in published projects and articles (license claims, prompt leaks, bad links, broken Markdown) compared with the last passing deploy (`workers/logs/quality/gate-last-pass.json`). A new one fails `--check`; old ones are reported. Exceptions: `src/config/quality-exceptions.json`. |
| `site.search` | no | Search Console: daily history, 7/28/90-day comparisons, page types, galleries, branded vs non-branded, lost pages and queries, sitemaps, URL inspection (`--inspect N`). `--current` / `--baseline START:END` choose the windows. |

## Layout

```
workers/quality/
  cli.py, pipeline.py      command line, runner, result logs
  paths.py                 where things live
  catalog.py               projects: gallery files + overrides, removals with redirects, file formats
  articles.py              blog articles: front matter kept as is, body read and written
  videos.py                video listings and their generated text (transcript files)
  rules.py                 license kinds and claims, text checks (from shared/content-rules.json)
  repairs.py, linking.py   mechanical Markdown repairs; internal link decisions (shared by the stages)
  crawler.py               page parsing and site-wide SEO checks
  search_console.py        Search Console reads (paged Search Analytics, sitemaps, URL inspection), URL grouping
  github.py, judge.py      GraphQL lookups through `gh`; batch Claude verdicts, logged
  redirects.py             the build's redirect map (src/lib/redirect-map.mjs via bun)
  gallery_copy.py          the three stores of gallery copy (site, API server, database)
  stages/projects|articles|videos|site/   one module per stage: DESCRIPTION, WRITES, run(ctx) → Result
  tests/                   offline tests (workers/run_tests.py, `bun run test`)
```

`shared/content-rules.json` holds the license families, what counts as a license claim, and the
prompt-leak patterns. The Python stages and the SEO rewrite guard (`src/admin/api/seo.mjs`) read
the same file.

## Adding a stage

1. Write `stages/<content type>/<name>.py` with `DESCRIPTION`, `WRITES` and `run(ctx: Context) -> Result`.
2. Projects go through `ctx.catalog` (saved by the runner on `--apply`). Articles and videos go
   through `articles.py` / `videos.py`; call `.save()` only when `ctx.apply` is set.
3. Record each affected record with `result.add(kind, …)`.
4. Register it in `stages/__init__.py` as `<type>.<name>`, and add it to its content type's pipeline.
5. Add an offline test in `tests/`.

## Insights reports

`workers/insights` computes the research reports published at `/insights/` from the same catalog:

```bash
bun run insights list
bun run insights build open-source-licenses     # src/data/insights/<slug>.json + public/insights/<slug>.csv
```

Each report states its collection date, the catalog snapshot id (a hash of the gallery files,
overrides and hidden list: `Catalog.snapshot_id()`), scope, method, inclusion and exclusion
rules, limitations and sources. The CSV holds one row per repository. A report that needs history
(growth, trends) must use stored observations (`repository_star_snapshots`), never estimates.
