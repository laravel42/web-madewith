#!/usr/bin/env bun
/**
 * Bulk "Fix SEO with AI": rewrite the Summary, About text, title tag and meta description of
 * every project with --min-stars or more whose saved SEO score is below --below (80), with Claude
 * Opus 5.5 through the Claude Code CLI (the Claude plan it is signed in with), with --writer kiro
 * a model on the Kiro CLI (default claude-opus-4.8, in Kiro credits), or with
 * --writer lmstudio the LM Studio model chosen in Settings (as the editor's button does), then grade
 * the rewrite with Gemini 3.8 Flash through Cursor (as the editor's Score button does).
 *
 * A rewrite is saved (workers/admin/edit_content.py, so it lands in project-overrides.json and
 * survives publishes) only when its new score beats the old one, it has no number the page
 * does not give, and the README check (seo.mjs groundingCheck) finds no claim the repository's
 * README does not support; otherwise the page stays as it is. Every attempt is logged to
 * workers/logs/seo/fix-pages.jsonl and skipped on the next run (--retry tries them again).
 *
 *   bun workers/utils/fix-pages.mjs --dry-run            # what would be fixed
 *   bun workers/utils/fix-pages.mjs --limit 5            # the first five, lowest score first
 *   bun workers/utils/fix-pages.mjs                      # all of them, 2 at a time
 * --rescore also takes pages scored under older rules: each is graded again as it is first, and
 * rewritten only if it still scores below --below.
 * A page last graded by another model is graded again by --grader first, so the before and after
 * scores come from the same grader. With --keep-grades a page graded on Kiro or Cursor keeps its
 * saved score and the rewrite is graded by that same model (no grade before); other pages are
 * graded again as above.
 * Flags: --min-stars 500  --below 80  --order score|stars  --workers 2  --writer claude|kiro|lmstudio  --model claude-opus-5-5  --grader gemini-3.8-flash-low
 *        --limit N  --retry  --dry-run  --max-credits N (Kiro: stop starting new pages after N credits)  --keep-grades
 *        --grader neon[:model]  grade on the Neon AI Gateway (Neon credits; default gemini-3-8-flash)
 *        --no-regrade           take each page's saved score as "before" (no grade before the rewrite)
 *        --retry-held           try again the pages held back for a number or a date not in their facts
 *        --only owner/repo,...  just these repositories
 */
import fs from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { prepareAboutMarkdown } from "../../src/lib/about-markdown.ts";
import { chosenName, projectMetaDescription, projectPageTitle, projectTitleName } from "../../src/lib/preview-text.ts";
import { fitDescription, leadDescription, leadTitle, shortenTitle } from "../../src/lib/seo-text.ts";
import { SCORE_MODEL, SCORE_RULES, envValue, fixProject, groundingCheck, kiroCredits, llmModel, readScore, scoreContent, scoreKey, writeScore } from "../../src/admin/api/seo.mjs";

const ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const flag = (name) => args.includes(name);
const MIN_STARS = Number(opt("--min-stars", 500));
const BELOW = Number(opt("--below", 80)); // a page scoring 80 or more is good enough
const LIMIT = Number(opt("--limit", 0));
const WORKERS = Math.max(1, Number(opt("--workers", 2)));
const WRITER_KIND = opt("--writer", "claude");
const LOCAL = WRITER_KIND === "lmstudio";
const KIRO = WRITER_KIND === "kiro";
const MODEL = LOCAL ? (process.env.SEO_FIX_MODEL || llmModel(ROOT)) : opt("--model", KIRO ? "claude-opus-4.8" : "claude-opus-5-5");
const WRITER = LOCAL ? `${MODEL} (LM Studio)` : KIRO ? `${MODEL} (Kiro CLI)` : `${MODEL} (Claude CLI)`;
const WRITER_OPTS = LOCAL ? {} : KIRO ? { writer: { kiro: MODEL } } : { writer: { claude: MODEL } };
const MAX_CREDITS = Number(opt("--max-credits", 0));
const GRADER = opt("--grader", "gemini-3.8-flash-low");
// --grader neon[:model]: the Neon AI Gateway (the page's scorer before Kiro and Cursor), on Neon credits.
const NEON_MODEL = GRADER.startsWith("neon") ? (GRADER.split(":")[1] || SCORE_MODEL) : "";
const NEON_GW = NEON_MODEL ? (() => {
  const base = envValue(ROOT, "NEON_AI_GATEWAY_BASE_URL"), token = envValue(ROOT, "NEON_AI_GATEWAY_TOKEN");
  if (!base || !token) throw new Error("--grader neon needs NEON_AI_GATEWAY_BASE_URL and NEON_AI_GATEWAY_TOKEN in .env");
  return { endpoint: `${base.replace(/\/$/, "")}/v1`, token, model: NEON_MODEL, timeoutMs: 240_000 };
})() : null;
const GRADER_ID = NEON_MODEL ? NEON_MODEL : `cursor/${GRADER}`;
const GRADER_LABEL = NEON_MODEL ? `${NEON_MODEL} (Neon AI Gateway)` : `${GRADER} (Cursor)`;
const GRADER_OPTS = NEON_GW ?? { cursor: GRADER };
const NO_REGRADE = flag("--no-regrade");
const KEEP = flag("--keep-grades");
// The grader for a page: with --keep-grades the model behind its saved score when it runs on
// Kiro or Cursor (so before and after match without a new grade), else --grader on Cursor.
const savedGrader = (saved) => !KEEP ? null
  : saved.model?.startsWith("kiro/") ? { opts: { kiro: saved.model.slice(5) }, label: `${saved.model.slice(5)} (Kiro)` }
  : saved.model?.startsWith("cursor/") ? { opts: { cursor: saved.model.slice(7) }, label: `${saved.model.slice(7)} (Cursor)` } : null;
const RESCORE = flag("--rescore");
const LOG = join(ROOT, "workers", "logs", "seo", "fix-pages.jsonl");
const PY = join(ROOT, "workers", ".venv", "bin", "python");

// ── the projects (as score-pages.mjs and the project page build them) ──
const catalog = JSON.parse(fs.readFileSync(join(ROOT, "src", "config", "domain-catalog.json"), "utf8"));
const byRepo = new Map();
for (const d of catalog) {
  const file = join(ROOT, "src", "data", `${d.slug}.json`);
  if (!fs.existsSync(file)) continue;
  const galleryProjects = JSON.parse(fs.readFileSync(file, "utf8")).projects ?? [];
  for (const p of galleryProjects) {
    const key = (p.fullName || "").toLowerCase();
    if (!key) continue;
    const row = byRepo.get(key) ?? { p, galleries: [], tech: d.techName || d.slug, siblings: galleryProjects };
    row.galleries.push(d.slug);
    if ((p.stars || 0) > (row.p.stars || 0)) row.p = { ...p, slug: row.p.slug };
    byRepo.set(key, row);
  }
}
const tried = new Set();
if (!flag("--retry") && fs.existsSync(LOG)) {
  for (const line of fs.readFileSync(LOG, "utf8").split("\n")) {
    // --retry-held: pages held back only for an unsupported number try again (after a fix to that check).
    try { const e = JSON.parse(line); if (!e.error && !(flag("--retry-held") && /^(Not in the page's facts|A date the facts do not give)/.test(e.reason || ""))) tried.add(e.repo.toLowerCase()); else tried.delete(e.repo.toLowerCase()); } catch {}
  }
}
const counts = { stars: 0, unscored: 0, outdated: 0, good: 0, tried: 0 };
const queue = [];
for (const row of byRepo.values()) {
  const { p } = row;
  if ((p.stars || 0) < MIN_STARS) continue;
  counts.stars++;
  const saved = readScore(ROOT, scoreKey("project", p.fullName));
  if (!saved) { counts.unscored++; continue; }
  if (saved.rules !== SCORE_RULES && !RESCORE) { counts.outdated++; continue; }
  if (saved.rules === SCORE_RULES && saved.score >= BELOW) { counts.good++; continue; }
  if (tried.has(p.fullName.toLowerCase())) { counts.tried++; continue; }
  queue.push({ ...row, saved });
}
// --only a,b: just these repositories (e.g. to try a fix on the ones that failed).
if (opt("--only", "")) {
  const only = new Set(opt("--only", "").split(",").map((r) => r.trim().toLowerCase()));
  for (let i = queue.length - 1; i >= 0; i--) if (!only.has(queue[i].p.fullName.toLowerCase())) queue.splice(i, 1);
}
// Lowest score first, or with --order stars the most-starred projects first.
queue.sort(opt("--order", "score") === "stars" ? (a, b) => (b.p.stars || 0) - (a.p.stars || 0) : (a, b) => a.saved.score - b.saved.score);
const todo = LIMIT ? queue.slice(0, LIMIT) : queue;
console.log(`${counts.stars} projects with ${MIN_STARS}+ stars: ${counts.good} already score ${BELOW}+, ${counts.unscored} not scored, `
  + `${counts.outdated} scored under older rules, ${counts.tried} tried before; fixing ${todo.length} below ${BELOW} with ${WRITER}, `
  + `rewrites graded by ${KEEP ? "the model behind each saved score (Kiro or Cursor), else " : ""}${GRADER_LABEL}${NO_REGRADE ? " against the saved scores (no grade before)" : ""}, ${WORKERS} at a time${flag("--dry-run") ? " (dry run)" : ""}.`);
if (flag("--dry-run")) {
  for (const r of todo.slice(0, 15)) console.log(`  ${r.saved.score}  ${r.p.fullName} (${r.p.stars} stars)`);
  process.exit(0);
}

// ── fix them ──
let stopping = false;
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { stopping = true; console.log("Stopping after the fixes in flight (each one is saved as it finishes)."); });
const stats = { kept: 0, worse: 0, flagged: 0, failed: 0, fine: 0, gain: 0 };
const started = Date.now();
let next = 0, done = 0;

const time = () => new Date().toLocaleTimeString("en-GB");
const open = (checks) => checks.filter((c) => c.status !== "good").map((c) => `${c.status === "bad" ? "✗" : "!"} ${c.name}`);

async function fixOne({ p, galleries, tech, siblings, saved }, say) {
  const t0 = Date.now();
  const generatedTitle = shortenTitle(projectPageTitle(p, projectTitleName(p, siblings), tech));
  const generatedMeta = fitDescription(projectMetaDescription(p, tech));
  const current = {
    name: p.name, category: p.category, desc: p.desc || "", descriptionMd: p.descriptionMd || "",
    seoTitle: p.seoTitle || generatedTitle, seoDescription: p.seoDescription || generatedMeta,
  };
  const kept = savedGrader(saved);
  const grader = kept ?? { opts: GRADER_OPTS, label: GRADER_LABEL };
  if (saved.rules !== SCORE_RULES || (!kept && !NO_REGRADE && saved.model !== GRADER_ID)) {
    // Scored under older rules, or by another model: grade the page as it is now first (as
    // score-pages.mjs builds it), so the rewrite is compared with a score from the same grader.
    const body = prepareAboutMarkdown(p.descriptionMd || "", p.name || "", chosenName(p));
    say(`old score ${saved.score} is ${saved.rules !== SCORE_RULES ? "from older rules" : `by ${saved.model}`}; grading the page as it is with ${GRADER_LABEL}…`);
    saved = await scoreContent(ROOT, "project", scoreKey("project", p.fullName), {
      title: leadTitle(current.seoTitle, chosenName(p)), description: leadDescription(current.seoDescription, chosenName(p)), body, keyphrase: p.name,
      contentKey: `${(p.name || "").length + (p.seoTitle || "").length}:${(p.desc || "").length + (p.seoDescription || "").length}:${body.length}`,
      context: `${p.fullName} on GitHub, listed in the ${galleries.join(", ")} galler${galleries.length > 1 ? "ies" : "y"}; category ${p.category || ""}.`,
    }, { ...GRADER_OPTS, save: false });
    writeScore(ROOT, saved);
    if (saved.score >= BELOW) {
      say(`✓ scores ${saved.score} with ${GRADER_LABEL}: good enough, not rewritten`);
      return { kept: false, rescored: true, before: saved.score, grade: saved, f: { model: null, words: null, warnings: [] }, seconds: Math.round((Date.now() - t0) / 1000) };
    }
  }
  say(`score ${saved.score}/100 (${saved.model}); to fix: ${open(saved.checks).join(" · ") || "nothing flagged"}`);
  say(`title (${current.seoTitle.length}): ${current.seoTitle}`);
  say(`meta  (${current.seoDescription.length}): ${current.seoDescription}`);
  say(`writing with ${WRITER}…`);
  const f = await fixProject(ROOT, p.fullName, current, saved, WRITER_OPTS);
  say(`written in ${f.seconds}s: ${f.words} words, summary ${f.summary.length} chars`);
  say(`new title (${f.title.length}): ${f.title}`);
  say(`new meta  (${f.metaDescription.length}): ${f.metaDescription}`);
  for (const w of f.warnings) say(`warning: ${w}`);
  const input = {
    title: leadTitle(f.title || current.seoTitle, chosenName(p)), description: leadDescription(f.metaDescription || current.seoDescription, chosenName(p)),
    body: prepareAboutMarkdown(f.about, p.name, chosenName(p)), keyphrase: p.name,
    context: `${p.fullName} on GitHub, listed in the ${galleries.join(", ")} galler${galleries.length > 1 ? "ies" : "y"}; category ${p.category || ""}.`,
    // As the editor and score-pages.mjs count it, with the new title tag and meta description.
    contentKey: `${p.name.length + (f.title || "").length}:${f.summary.length + (f.metaDescription || "").length}:${prepareAboutMarkdown(f.about, p.name, chosenName(p)).length}`,
  };
  say(`grading with ${grader.label}…`);
  const grade = await scoreContent(ROOT, "project", scoreKey("project", p.fullName), input, { ...grader.opts, save: false });
  say(`graded ${grade.score}/100 in ${grade.seconds}s (was ${saved.score}); still open: ${open(grade.checks).join(" · ") || "nothing"}`);
  let invented = f.warnings.find((w) => w.startsWith("Not in the page's facts") || w.startsWith("A date the facts"));
  // The grader sees only the page, not the repository: a rewrite that scores higher is checked
  // against the README before it is saved, and any invented claim holds it back (fails closed).
  if (!invented && grade.score > saved.score) {
    try {
      const g = await groundingCheck(ROOT, p.fullName, `Title: ${f.title}\nMeta description: ${f.metaDescription}\nSummary: ${f.summary}\n\n${f.about}`,
        NEON_GW ?? {});
      if (g.fabrications.length) {
        invented = `README does not support: ${g.fabrications.map((i) => `"${i.claim}"`).join("; ")}`;
        f.warnings.push(invented);
      } else say(`grounded in the README (${g.model})${g.embellishments.length ? `; ${g.embellishments.length} unsupported judgement(s) allowed` : ""}`);
    } catch (err) {
      invented = `README check failed: ${err.message}`;
      f.warnings.push(invented);
    }
  }
  const better = !invented && grade.score > saved.score;
  if (better) {
    // Saved as graded: fitted to 60 and 160 characters (gpt-oss sometimes overshoots past the editor's 200-character cap).
    const payload = { repo: p.fullName, desc: f.summary, descriptionMd: f.about, seoTitle: shortenTitle(f.title), seoDescription: fitDescription(f.metaDescription),
      _source: `fix-pages: ${WRITER}` };
    const r = spawnSync(PY, [join(ROOT, "workers", "admin", "edit_content.py"), "project"], { input: JSON.stringify(payload), encoding: "utf8" });
    if (r.status !== 0) throw new Error(`save failed: ${(r.stderr || r.stdout).trim().split("\n").at(-1)}`);
    writeScore(ROOT, grade);
    say(`✓ saved: ${saved.score} → ${grade.score} (+${grade.score - saved.score}); ${r.stdout.trim()}`);
  } else {
    say(`✗ kept the old text: ${invented ? `held back (${invented})` : `the rewrite scored ${grade.score}, not better than ${saved.score}`}`);
  }
  return { kept: better, invented, before: saved.score, grade, f, seconds: Math.round((Date.now() - t0) / 1000) };
}

async function worker(n) {
  while (!stopping && next < todo.length) {
    if (MAX_CREDITS && kiroCredits() >= MAX_CREDITS) {
      if (!stopping) console.log(`Stopping: ${kiroCredits().toFixed(1)} Kiro credits used, the --max-credits ${MAX_CREDITS} budget.`);
      stopping = true;
      break;
    }
    const i = next++;
    const row = todo[i];
    const say = (msg) => console.log(`${time()} [w${n}] ${row.p.fullName}: ${msg}`);
    console.log(`\n${time()} [w${n}] ▶ ${i + 1}/${todo.length} ${row.p.fullName} (${row.p.stars.toLocaleString("en-US")} stars, ${row.p.category}, ${row.galleries.join(", ")})`);
    const entry = { repo: row.p.fullName, at: new Date().toISOString(), before: row.saved.score };
    const creditsBefore = kiroCredits();
    try {
      const { kept, invented, rescored, before, grade, f, seconds } = await fixOne(row, say);
      Object.assign(entry, { before, oldRules: row.saved.rules !== SCORE_RULES ? row.saved.score : undefined, after: grade.score, kept, reason: rescored ? "rescored, already good" : kept ? "better" : invented ? invented : "not better", writer: f.model, seconds, words: f.words, warnings: f.warnings });
      if (rescored) stats.fine++; else if (kept) { stats.kept++; stats.gain += grade.score - before; } else if (invented) stats.flagged++; else stats.worse++;
    } catch (err) {
      Object.assign(entry, { error: String(err.message).slice(0, 300) });
      stats.failed++;
      say(`✗ failed: ${entry.error}`);
    }
    if (KIRO) entry.credits = Math.round((kiroCredits() - creditsBefore) * 100) / 100;
    fs.appendFileSync(LOG, JSON.stringify(entry) + "\n");
    done++;
    const mins = (Date.now() - started) / 60000;
    console.log(`${time()} [w${n}] ■ ${done}/${todo.length} done in ${entry.seconds ?? "-"}s · so far ${stats.kept} saved, ${stats.fine} already good, ${stats.worse} not better, `
      + `${stats.flagged} held back, ${stats.failed} failed${KIRO ? ` · ${kiroCredits().toFixed(1)} Kiro credits (${(kiroCredits() / done).toFixed(2)} a page)` : ""} · ETA ${Math.round((mins / done) * (todo.length - done))} min`);
  }
}
await Promise.all(Array.from({ length: WORKERS }, (_, n) => worker(n + 1)));
console.log(`Done: ${stats.kept} saved (average +${stats.kept ? Math.round(stats.gain / stats.kept) : 0} points), ${stats.fine} already good after a fresh grade, ${stats.worse} not better, `
  + `${stats.flagged} held back for an unsupported fact or date, ${stats.failed} failed${KIRO ? `, ${kiroCredits().toFixed(1)} Kiro credits` : ""}. Log: workers/logs/seo/fix-pages.jsonl`);
