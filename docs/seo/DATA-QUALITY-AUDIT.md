# Data quality audit

Measured 2026-12-16 (`bun run seo:quality`, report `workers/logs/seo/quality-2026-12-16.json`; local database).

## Baseline

| Metric | Value |
|---|---|
| Repositories in the database | 44,108 (239 deleted on GitHub, 2,332 archived) |
| Published repos | 38,726 |
| Repos with a synthetic (negative) GitHub id | 18,531 |
| Duplicate real GitHub ids | 0 |
| Technology pairs | verified 35,275 · uncertain 7,278 · rejected 5,756 · discovered 5,364 · kept 786 |
| Manual overrides | 523 (Claude gallery check) |
| Published repos with a license GitHub detects | 28,244 (73%) |

## Findings

| ID | Sev | Component | Evidence | Root cause | Fix | Status | Tests |
|---|---|---|---|---|---|---|---|
| DQ-01 | P0 | Classification | 1,353 gallery entries whose own text never names the gallery's technology; Claude Sonnet judged 524 wrong (Next.js in Express, Bun in Preact, Ant Design in jQuery) | Any manifest dependency scored +100, including dev/test deps in monorepos | `check_gallery_fit.py`; 523 removed and redirected (Medusa kept by hand) | **Fixed** 2026-12-15 | — |
| DQ-02 | P0 | Classification | Those 523 rejections would be undone by the next `classify_tech --write` (INSERT … ON CONFLICT → verified) or `madewith-github qualify` (`save_detection`) | No manual-override marker; writers overwrite status and evidence | `manual_override` + `override_source` columns; every writer skips overridden pairs; fallback publish query honours rejections | **Fixed** | review only (needs DB) |
| DQ-03 | P0 | Spam | 126 copies of "ai--manus"/"manus--ai" repos (created seconds apart, identical stars) in Svelte and Vue | `is_clone_spam` only runs for repos that fit no gallery | Hidden; pages redirect | **Fixed** (data); gate is backlog DQ-09 | — |
| DQ-04 | P0 | Licenses | 2,216 project texts named a license other than the repository's; 180 licenses had changed on GitHub | Generated text not checked against the license field | `fix_license_claims.py` (GitHub lookup for all 38,995, corrected sentences); a splitter bug merged 8 neighbouring sentences and was repaired from git | **Fixed** | `test_fix_license_claims.py` |
| DQ-05 | P1 | Licenses | 27% of published repos have no license GitHub detects; text and JSON-LD called some "open source" | No license gate | JSON-LD license only when detected; claims dropped only when there is no license file; page badge for "none detected" and "custom" | **Decided 2026-12-16**: new repos need a detected license; live ones stay with a "license: none detected" or "license: custom" badge. NOASSERTION (a license file GitHub cannot identify, 1,995 repos) is now stored apart from no license (8,509); claims dropped for it on 12-15 were restored (560 texts) | `test_publish_gates.py` |
| DQ-06 | P1 | Identity | 18,531 synthetic ids; a recycled name merges into the old row; renames keep the old `full_name`; overrides keyed by name | Scraper path keys on `lower(full_name)`; GraphQL never fetches `databaseId` | `backfill_github_ids.py` sets the real id (rename/duplicate report in `workers/logs/seo/github-ids.json`); slugs frozen once published | **Fixed** | `test_frozen_slugs.py` |
| DQ-12 | P0 | Identity | 181 repositories published twice, under the name before a rename or transfer and the current one (facebook/docusaurus and meta/docusaurus; 230 pages) | No real GitHub id for 18,531 rows, so the same repo was imported twice | `backfill_github_ids.py` (18,077 ids set, 191 renames recorded, 206 duplicate rows found); `merge_renamed.py` hides the old-name copy and redirects its pages to the current one | **Fixed** 2026-12-16 | `redirect-map.test.mjs` |
| DQ-07 | P1 | Identity | `madewith_github.upsert_repository` replaces the whole `metadata` blob (loses `github_gone`, generated text) | `ON CONFLICT DO UPDATE SET metadata=EXCLUDED.metadata` | Merged on upsert | **Fixed** | — |
| DQ-08 | P1 | Relations | Evidence stored as strings by one writer and objects by another; `gallery_relation` reads strings only, so pairs from `madewith_github` always show "listed" | Two evidence formats | `gallery_relation` and the built-elsewhere query read both formats (e.g. 54 Hono pairs are now recognised as built with another technology) | **Fixed** | `test_frozen_slugs.py` |
| DQ-09 | P1 | Safety | `is_harmful` / `is_clone_spam` only apply to repos that fit no gallery; no adult-content filter; mirrors/templates never checked | Gates placed in one code path | `moderate.py` (screen → Claude verdict → `src/config/moderation.json`, manual verdicts kept) runs nightly; 34 hidden (13 explicit, 21 malicious) of 184 candidates; clone campaigns blocked at publish | **Fixed** | `test_publish_gates.py` |
| DQ-10 | P2 | Categories | Single category per project; `repository_classifications.categories` unused; `categories.ts` has an old divergent classifier | History | Plan | Open | — |
| DQ-11 | P2 | Tests | `test_classify_engine.py` fixture missing; no pytest | Moved files | `workers/run_tests.py` runner; test skipped with reason | Partly fixed | — |
