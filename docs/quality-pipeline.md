# Content quality pipeline

`workers/quality` checks and fixes what the site publishes: technical SEO of the build, licenses,
generated text, internal links, gallery membership, moderation and repository identity. Findings
and history are in `docs/seo/`.

## Running it

```bash
bun run quality list                       # stages and pipelines
bun run quality run links texts            # dry run: what would change
bun run quality run links texts --apply    # change it
bun run quality run nightly --apply        # a named pipeline
bun run seo:crawl                          # pre-deploy gate (quality run predeploy --check)
bun run seo:quality                        # report
```

Without `--apply` every stage is a dry run: it reports what it would change and writes nothing.
The only exception is a model verdict (moderation, gallery fit). It is a record, not a site
change, so it is kept and never paid for twice. Each stage's result is written to
`workers/logs/quality/<date>/<time>-<stage>.json`, with the affected records and their evidence.
Model calls are logged with the other LLM calls (admin → Logs).

The admin Jobs page has a Quality section for the common runs. The nightly run (`workers/nightly.sh`)
runs `quality run nightly --apply` after publishing new projects. Every deploy (nightly, the admin's
"Build, then deploy", the scheduled article publisher) runs `seo:crawl` first and stops on a failure.

## Stages

| Stage | Writes | What it does |
|---|---|---|
| `crawl` | no | Parses every page of `dist/`. Checks sitemap eligibility, canonicals, redirects, links, orphans, duplicates, headings and JSON-LD. `--check` fails on a blocking problem; `--live` checks a rate-limited sample of the live site. |
| `report` | no | Catalog, license coverage, database verdicts, problems in published text, and the last crawl. |
| `licenses` | gallery files, overrides | Licenses from GitHub (`--refresh new\|all\|none`). Sentences that claim another license are corrected. |
| `texts` | overrides, gallery files | Repo-relative links point at GitHub, localhost links become text, unclosed code fences are closed. |
| `links` | texts, articles, gallery copy | Links through a redirect go to its destination. Links to removed projects become text. Broken paths go to the gallery they name. |
| `gallery-fit` | DB, gallery files, redirects | Claude judges listings whose text never names the gallery's technology. A "no" is rejected in the DB with `manual_override` and taken off the gallery. |
| `moderation` | `moderation.json`, hidden list | A keyword screen, then a Claude verdict. Explicit or malicious repos are hidden; manual verdicts are never replaced. |
| `identity` | DB, hidden list, redirects | Real GitHub ids for synthetic rows. A repo published under an old and a current name is merged into the current one. |

Pipelines: `nightly` = moderation → gallery-fit → licenses → texts → links → report;
`predeploy` = crawl; `fix` = licenses → texts → links.

## Layout

```
workers/quality/
  cli.py, pipeline.py      command line, runner, result logs
  paths.py                 where things live
  catalog.py               gallery files + overrides: reads, writes, removals with redirects, file formats
  rules.py                 license kinds and claims, text checks (from shared/content-rules.json)
  crawler.py               page parsing and site-wide SEO checks
  github.py                GraphQL lookups through `gh`
  judge.py                 batch JSON verdicts from the claude CLI, logged
  redirects.py             the build's redirect map (src/lib/redirect-map.mjs via bun)
  gallery_copy.py          the three stores of gallery copy (site, API server, database)
  stages/                  one module per stage: DESCRIPTION, WRITES, run(ctx) → Result
  tests/                   offline tests (workers/run_tests.py, `bun run test`)
```

`shared/content-rules.json` holds the license families, what counts as a license claim, and the
prompt-leak patterns. The Python stages and the SEO rewrite guard (`src/admin/api/seo.mjs`) read
the same file.

## Adding a stage

1. Write `stages/<name>.py` with `DESCRIPTION`, `WRITES` and `run(ctx: Context) -> Result`.
2. Read and write projects through `ctx.catalog`; the runner saves it when `--apply` is set.
3. Record each affected record with `result.add(kind, …)`. Without `ctx.apply`, change nothing outside the catalog.
4. Register it in `stages/__init__.py`, and in a pipeline if it should run nightly.
5. Add an offline test in `tests/`.
