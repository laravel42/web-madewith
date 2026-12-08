#!/usr/bin/env bun
/**
 * Bulk "Fix SEO with AI": rewrite the Summary, About text, title tag and meta description of
 * every project with --min-stars or more whose saved SEO score is below --below (80), with Claude
 * Opus 5.5 through the Claude Code CLI (the Claude plan it is signed in with), then grade the
 * rewrite with Gemini 3.8 Flash through Cursor (as the editor's Score button does).
 *
 * A rewrite is saved (workers/admin/edit_content.py, so it lands in project-overrides.json and
 * survives publishes) only when its new score beats the old one and it has no fact the page
 * does not give; otherwise the page stays as it is. Every attempt is logged to
 * workers/logs/seo/fix-pages.jsonl and skipped on the next run (--retry tries them again).
 *
 *   bun workers/utils/fix-pages.mjs --dry-run            # what would be fixed
 *   bun workers/utils/fix-pages.mjs --limit 5            # the first five, lowest score first
 *   bun workers/utils/fix-pages.mjs                      # all of them, 2 at a time
 * Flags: --min-stars 500  --below 80  --workers 2  --model claude-opus-5-5  --grader gemini-3.8-flash-low
 *        --limit N  --retry  --dry-run
 */
import fs from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { prepareAboutMarkdown } from "../../src/lib/about-markdown.ts";
import { projectMetaDescription, projectPageTitle, projectTitleName } from "../../src/lib/preview-text.ts";
import { fitDescription, shortenTitle } from "../../src/lib/seo-text.ts";
import { SCORE_RULES, fixProject, readScore, scoreContent, scoreKey, writeScore } from "../../src/admin/api/seo.mjs";

const ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const flag = (name) => args.includes(name);
const MIN_STARS = Number(opt("--min-stars", 500));
const BELOW = Number(opt("--below", 80)); // a page scoring 80 or more is good enough
const LIMIT = Number(opt("--limit", 0));
const WORKERS = Math.max(1, Number(opt("--workers", 2)));
const MODEL = opt("--model", "claude-opus-5-5");
const GRADER = opt("--grader", "gemini-3.8-flash-low");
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
    try { const e = JSON.parse(line); if (!e.error) tried.add(e.repo.toLowerCase()); else tried.delete(e.repo.toLowerCase()); } catch {}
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
  if (saved.rules !== SCORE_RULES) { counts.outdated++; continue; }
  if (saved.score >= BELOW) { counts.good++; continue; }
  if (tried.has(p.fullName.toLowerCase())) { counts.tried++; continue; }
  queue.push({ ...row, saved });
}
queue.sort((a, b) => a.saved.score - b.saved.score);
const todo = LIMIT ? queue.slice(0, LIMIT) : queue;
console.log(`${counts.stars} projects with ${MIN_STARS}+ stars: ${counts.good} already score ${BELOW}+, ${counts.unscored} not scored, `
  + `${counts.outdated} scored under older rules, ${counts.tried} tried before; fixing ${todo.length} below ${BELOW} with ${MODEL} (Claude CLI), `
  + `graded by ${GRADER} (Cursor), ${WORKERS} at a time${flag("--dry-run") ? " (dry run)" : ""}.`);
if (flag("--dry-run")) {
  for (const r of todo.slice(0, 15)) console.log(`  ${r.saved.score}  ${r.p.fullName} (${r.p.stars} stars)`);
  process.exit(0);
}

// ── fix them ──
let stopping = false;
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { stopping = true; console.log("Stopping after the fixes in flight (each one is saved as it finishes)."); });
const stats = { kept: 0, worse: 0, flagged: 0, failed: 0, gain: 0 };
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
  say(`score ${saved.score}/100 (${saved.model}); to fix: ${open(saved.checks).join(" · ") || "nothing flagged"}`);
  say(`title (${current.seoTitle.length}): ${current.seoTitle}`);
  say(`meta  (${current.seoDescription.length}): ${current.seoDescription}`);
  say(`writing with ${MODEL} (Claude CLI)…`);
  const f = await fixProject(ROOT, p.fullName, current, saved, { writer: { claude: MODEL } });
  say(`written in ${f.seconds}s: ${f.words} words, summary ${f.summary.length} chars`);
  say(`new title (${f.title.length}): ${f.title}`);
  say(`new meta  (${f.metaDescription.length}): ${f.metaDescription}`);
  for (const w of f.warnings) say(`warning: ${w}`);
  const input = {
    title: shortenTitle(f.title || current.seoTitle), description: fitDescription(f.metaDescription || current.seoDescription),
    body: prepareAboutMarkdown(f.about, p.name), keyphrase: p.name,
    context: `${p.fullName} on GitHub, listed in the ${galleries.join(", ")} galler${galleries.length > 1 ? "ies" : "y"}; category ${p.category || ""}.`,
    // As the editor and score-pages.mjs count it, with the new title tag and meta description.
    contentKey: `${p.name.length + (f.title || "").length}:${f.summary.length + (f.metaDescription || "").length}:${prepareAboutMarkdown(f.about, p.name).length}`,
  };
  say(`grading with ${GRADER} (Cursor)…`);
  const grade = await scoreContent(ROOT, "project", scoreKey("project", p.fullName), input, { cursor: GRADER, save: false });
  say(`graded ${grade.score}/100 in ${grade.seconds}s (was ${saved.score}); still open: ${open(grade.checks).join(" · ") || "nothing"}`);
  const invented = f.warnings.find((w) => w.startsWith("Not in the page's facts") || w.startsWith("A date the facts"));
  const kept = !invented && grade.score > saved.score;
  if (kept) {
    const payload = { repo: p.fullName, desc: f.summary, descriptionMd: f.about, seoTitle: f.title, seoDescription: f.metaDescription };
    const r = spawnSync(PY, [join(ROOT, "workers", "admin", "edit_content.py"), "project"], { input: JSON.stringify(payload), encoding: "utf8" });
    if (r.status !== 0) throw new Error(`save failed: ${(r.stderr || r.stdout).trim().split("\n").at(-1)}`);
    writeScore(ROOT, grade);
    say(`✓ saved: ${saved.score} → ${grade.score} (+${grade.score - saved.score}); ${r.stdout.trim()}`);
  } else {
    say(`✗ kept the old text: ${invented ? `held back (${invented})` : `the rewrite scored ${grade.score}, not better than ${saved.score}`}`);
  }
  return { kept, invented, grade, f, seconds: Math.round((Date.now() - t0) / 1000) };
}

async function worker(n) {
  while (!stopping && next < todo.length) {
    const i = next++;
    const row = todo[i];
    const say = (msg) => console.log(`${time()} [w${n}] ${row.p.fullName}: ${msg}`);
    console.log(`\n${time()} [w${n}] ▶ ${i + 1}/${todo.length} ${row.p.fullName} (${row.p.stars.toLocaleString("en-US")} stars, ${row.p.category}, ${row.galleries.join(", ")})`);
    const entry = { repo: row.p.fullName, at: new Date().toISOString(), before: row.saved.score };
    try {
      const { kept, invented, grade, f, seconds } = await fixOne(row, say);
      Object.assign(entry, { after: grade.score, kept, reason: kept ? "better" : invented ? invented : "not better", writer: f.model, seconds, words: f.words, warnings: f.warnings });
      if (kept) { stats.kept++; stats.gain += grade.score - row.saved.score; } else if (invented) stats.flagged++; else stats.worse++;
    } catch (err) {
      Object.assign(entry, { error: String(err.message).slice(0, 300) });
      stats.failed++;
      say(`✗ failed: ${entry.error}`);
    }
    fs.appendFileSync(LOG, JSON.stringify(entry) + "\n");
    done++;
    const mins = (Date.now() - started) / 60000;
    console.log(`${time()} [w${n}] ■ ${done}/${todo.length} done in ${entry.seconds ?? "-"}s · so far ${stats.kept} saved, ${stats.worse} not better, `
      + `${stats.flagged} held back, ${stats.failed} failed · ETA ${Math.round((mins / done) * (todo.length - done))} min`);
  }
}
await Promise.all(Array.from({ length: WORKERS }, (_, n) => worker(n + 1)));
console.log(`Done: ${stats.kept} saved (average +${stats.kept ? Math.round(stats.gain / stats.kept) : 0} points), ${stats.worse} not better, `
  + `${stats.flagged} held back for an unsupported fact or date, ${stats.failed} failed. Log: workers/logs/seo/fix-pages.jsonl`);
