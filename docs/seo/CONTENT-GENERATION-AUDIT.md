# Content generation audit

Every model-written field, where it comes from and what checks it. Measured 2026-12-16.

## Inventory

| Field | Generator | Model | Source given | Output | Checks before saving | Published |
|---|---|---|---|---|---|---|
| About (`descriptionMd`) | `discovery_worker.generate_readme` | LM Studio gpt-oss-20b | homepage text or README (≤8,000 chars) + metadata | Markdown | headings, length, filler, leaks; **since 2026-12-16 also `content_checks`** (license, install commands, versions, prompt leak, bad links) | automatically, nightly |
| Summary (`desc`) | `discovery_worker.generate_abstract` | same | same | text | length only | automatically |
| `long1` / `long2` | template (`normalize.py`) | none | GitHub metadata | text | — ; "actively developed" now only for a push in the last 6 months (was claimed for every project) | automatically |
| Category | `category_check.py` | gpt-oss-20b (LM Studio or Neon) | name, topics, summary, About | JSON, enum | label checked against the list | automatically |
| SEO title / description rewrites | `seo.mjs fixProject`, `fix-pages.mjs` | Claude / Kiro Sonnet / LM Studio | facts JSON + current text | JSON | `inventedFacts` (numbers, and since 2026-12-15 any license other than the repo's), grader score | automatically when the score improves |
| Articles | `write_article.py`, `fable_writer.py` | Claude Fable/Opus/Sonnet (agentic) | brief, web, cloned repos | Markdown files | review advice; drafts | human approval (`approve.py`) |
| Articles (legacy) | `content_factory.py` | gpt-oss-20b | README ≤35,000 chars | JSON | structure + LLM fact check (lets 2 unsupported claims through) | **was** published on the next build by default; **drafts by default since 2026-12-16** |
| Gallery copy | `fix-technologies.mjs` | Claude Opus | gallery data | JSON | numbers/licenses only; footer project links not validated | automatically |
| Video text | `enrich_transcripts.py` etc. | gpt-oss-20b | captions | JSON | schema | automatically |

## Findings

| ID | Sev | Evidence | Root cause | Fix | Status | Tests |
|---|---|---|---|---|---|---|
| CG-01 | P0 | 2,216 texts stated the wrong license | No license check on generated text | `content_checks.license_problems` in the About writer; `fix_license_claims.py` for the backlog; SEO rewrite guard | **Fixed** | `test_content_checks.py`, `test_fix_license_claims.py` |
| CG-02 | P0 | README/homepage text went into the prompt between `###` with no instruction to treat it as data | — | `<<<SOURCE … SOURCE>>>` block with an explicit untrusted-data rule; delimiters stripped from the source | **Fixed** (About writer) | — |
| CG-03 | P0 | The homepage fetch followed any URL, including localhost and cloud metadata addresses | No address check | Every hop checked: private, loopback, link-local and reserved addresses refused; redirects followed by hand | **Fixed** | manual check |
| CG-04 | P0 | `content_factory.py` wrote non-draft articles by default; `hydrate-blog.mjs` runs on every build | `FACTORY_DRAFTS` defaulted to 0 | Drafts by default | **Fixed** | — |
| CG-05 | P1 | Links in generated About text rendered as followed links | Renderer kept any http(s) link | `rel="nofollow ugc"` on external links in model-written Markdown | **Fixed** | `markdown.test.ts` |
| CG-06 | P1 | `long2` said "actively developed" for every project (43,398 lines) | Template | Based on `pushedAt`; data rewritten | **Fixed** | — |
| CG-07 | P1 | Published texts: 170 keyword-stuffed About texts, 44 links to repo-relative paths (rendered as `#`), 35 license claims left in short summaries, 3 broken Markdown | Older generations | `repair_texts.py` fixed 19 (repo-relative links → GitHub, unclosed fences); the license fixer now also reads lowercase override keys (21 more sentences); 170 keyword-stuffed texts remain for a model rewrite | Partly fixed | `test_content_checks.py` |
| CG-08 | P1 | `write_article.py` / `fable_writer.py` run agentic Claude with WebFetch and python/node/bun; fetched pages can steer it | Tool allow-list chosen for research | **Decided**: keep the tools (every article needs human approval; code computes dataset statistics); both writers now carry an untrusted-content rule | Closed | — |
| CG-09 | P1 | Bulk SEO rewrites saved into `project-overrides.json` look like hand edits (no provenance) and block regeneration | No source field | Overrides carry `_source` ("editor" or "fix-pages: <model>") | **Fixed** | — |
| CG-10 | P1 | `publish_due.py` deploys the whole working tree when an article is due | Simplicity | Plan: deploy from a clean checkout of `main` | Open | — |
| CG-11 | P2 | `fix-technologies.mjs` footers may link projects that are not in the gallery (29 links went through redirects) | Footer links not validated | `fix-article-links.mjs` also covers gallery copy and repoints links that hit a redirect (48 links) | **Fixed** | crawl |
| CG-12 | P2 | No per-day cost totals; Kiro calls log no usage | Logging | Plan | Open | — |

## Regeneration priority

Order for spending model calls: (1) pages with Search Console impressions, (2) most-starred repos, (3) repos whose gallery changed (DQ-01), (4) texts failing `content_checks`, (5) texts older than the last README change (fingerprint), (6) the rest only on source change.
