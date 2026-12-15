#!/usr/bin/env bun
/**
 * Bulk "Fix SEO with AI" for blog articles: rewrite the title, title tag, meta description and body
 * of every article whose saved SEO score is below --below (70), from that score's review
 * (src/admin/api/seo.mjs fixArticle), then grade the rewrite. As fix-pages.mjs does for projects.
 *
 * The writer is a model on the Kiro CLI (--model, default claude-sonnet-5); the grader is Gemini on
 * the Neon AI Gateway (gemini-3-8-flash, the model behind the articles' saved scores, so before and
 * after come from the same grader). A rewrite is saved (through the admin's saveArticle, which keeps
 * Open Graph and JSON-LD in step) only when it scores higher and keeps every image, adds no fact the
 * article does not give and stays about as long. Each attempt goes to workers/logs/seo/fix-articles.jsonl
 * and is skipped on the next run (--retry tries them again).
 *
 *   bun workers/utils/fix-articles.mjs --dry-run
 *   bun workers/utils/fix-articles.mjs --limit 2
 *   bun workers/utils/fix-articles.mjs --below 70 --workers 3
 *   bun workers/utils/fix-articles.mjs --only <slug> --retry   # one article
 */
import fs from "node:fs";
import { join } from "node:path";
import { SCORE_MODEL, envValue, fixArticle, kiroCredits, readScore, scoreContent, scoreKey, writeScore } from "../../src/admin/api/seo.mjs";
import { saveArticle } from "../../src/admin/api/dev-actions.mjs";

const ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const flag = (name) => args.includes(name);
const BELOW = Number(opt("--below", 70));
const LIMIT = Number(opt("--limit", 0));
const WORKERS = Math.max(1, Number(opt("--workers", 3)));
const MODEL = opt("--model", "claude-sonnet-5");
const MAX_CREDITS = Number(opt("--max-credits", 0));
const LOG = join(ROOT, "workers", "logs", "seo", "fix-articles.jsonl");
const base = envValue(ROOT, "NEON_AI_GATEWAY_BASE_URL"), token = envValue(ROOT, "NEON_AI_GATEWAY_TOKEN");
if (!base || !token) throw new Error("The grader needs NEON_AI_GATEWAY_BASE_URL and NEON_AI_GATEWAY_TOKEN in .env");
const GRADER = { endpoint: `${base.replace(/\/$/, "")}/v1`, token, model: SCORE_MODEL, timeoutMs: 240_000 };

// ── the articles (as score-pages.mjs reads them) ──
const fm = (front, key) => {
  const m = front.match(new RegExp(`^${key}:\\s*(.*)$`, "m"));
  if (!m) return "";
  try { return JSON.parse(m[1]); } catch { return m[1].replace(/^"|"$/g, ""); }
};
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith(".md") ? [join(dir, e.name)] : []));
const tried = new Set();
if (!flag("--retry") && fs.existsSync(LOG)) {
  for (const line of fs.readFileSync(LOG, "utf8").split("\n")) {
    try { const e = JSON.parse(line); if (!e.error) tried.add(e.slug); else tried.delete(e.slug); } catch {}
  }
}
const seen = new Set();
const queue = [];
const counts = { articles: 0, unscored: 0, good: 0, tried: 0 };
for (const file of walk(join(ROOT, "src", "content", "blog"))) {
  const m = fs.readFileSync(file, "utf8").match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) continue;
  const slug = fm(m[1], "slug");
  if (!slug || seen.has(slug)) continue;
  seen.add(slug);
  const body = m[2].replace(/^\n/, "");
  if (body.length < 200) continue;
  if (opt("--only", "") && slug !== opt("--only", "")) continue;
  counts.articles++;
  const saved = readScore(ROOT, scoreKey("article", slug));
  if (!saved) { counts.unscored++; continue; }
  if (saved.score >= BELOW) { counts.good++; continue; }
  if (tried.has(slug)) { counts.tried++; continue; }
  queue.push({ slug, saved, current: {
    title: String(fm(m[1], "title")), description: String(fm(m[1], "description")),
    seoTitle: String(fm(m[1], "seoTitle") || ""), seoDescription: String(fm(m[1], "seoDescription") || ""),
    keyphrase: String(fm(m[1], "primaryKeyphrase") || ""), body,
  } });
}
queue.sort((a, b) => a.saved.score - b.saved.score);
const todo = LIMIT ? queue.slice(0, LIMIT) : queue;
console.log(`${counts.articles} articles: ${counts.good} score ${BELOW}+, ${counts.unscored} not scored, ${counts.tried} tried before; `
  + `rewriting ${todo.length} below ${BELOW} with ${MODEL} (Kiro CLI), graded by ${SCORE_MODEL} (Neon AI Gateway), ${WORKERS} at a time${flag("--dry-run") ? " (dry run)" : ""}.`);
if (flag("--dry-run")) {
  for (const a of todo) console.log(`  ${a.saved.score}  ${a.slug}`);
  process.exit(0);
}

let stopping = false;
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { stopping = true; console.log("Stopping after the rewrites in flight (each one is saved as it finishes)."); });
const stats = { kept: 0, worse: 0, held: 0, failed: 0, gain: 0 };
const time = () => new Date().toLocaleTimeString("en-GB");
let next = 0, done = 0;

async function fixOne({ slug, saved, current }, say) {
  say(`score ${saved.score}/100 (${saved.model}); writing with ${MODEL} (Kiro)…`);
  const f = await fixArticle(ROOT, slug, current, saved, { writer: { kiro: MODEL } });
  say(`written in ${f.seconds}s: ${f.words} words; title tag (${f.seoTitle.length}) ${f.seoTitle}`);
  for (const w of f.warnings) say(`warning: ${w}`);
  // Graded as score-pages.mjs grades an article: the title tag and meta description it sends, the body.
  const input = { title: f.seoTitle || f.title, description: f.metaDescription, body: f.body, keyphrase: current.keyphrase,
    contentKey: `${f.title.length}:${f.metaDescription.length}:${f.body.length}` };
  const grade = await scoreContent(ROOT, "article", scoreKey("article", slug), input, { ...GRADER, save: false });
  say(`graded ${grade.score}/100 (was ${saved.score})`);
  const held = f.warnings.find((w) => /^(Not in the article|Lost image|Body is)/.test(w));
  const better = !held && grade.score > saved.score;
  if (better) {
    saveArticle(ROOT, slug, { title: f.title, seoTitle: f.seoTitle, description: f.metaDescription, seoDescription: f.metaDescription }, f.body);
    writeScore(ROOT, grade);
    say(`✓ saved: ${saved.score} → ${grade.score}`);
  } else say(`✗ kept the old article: ${held ? `held back (${held})` : `the rewrite scored ${grade.score}`}`);
  return { better, held, before: saved.score, after: grade.score, words: f.words, seconds: f.seconds };
}

async function worker(n) {
  while (!stopping && next < todo.length) {
    if (MAX_CREDITS && kiroCredits() >= MAX_CREDITS) { stopping = true; console.log(`Stopping: the --max-credits ${MAX_CREDITS} budget is used.`); break; }
    const a = todo[next++];
    const say = (msg) => console.log(`${time()} [w${n}] ${a.slug}: ${msg}`);
    const entry = { slug: a.slug, at: new Date().toISOString(), before: a.saved.score };
    try {
      const r = await fixOne(a, say);
      Object.assign(entry, { after: r.after, kept: r.better, reason: r.better ? "better" : r.held || "not better", writer: `kiro/${MODEL}`, words: r.words, seconds: r.seconds });
      if (r.better) { stats.kept++; stats.gain += r.after - r.before; } else if (r.held) stats.held++; else stats.worse++;
    } catch (err) {
      entry.error = String(err.message).slice(0, 300);
      stats.failed++;
      say(`✗ failed: ${entry.error}`);
    }
    fs.appendFileSync(LOG, JSON.stringify(entry) + "\n");
    done++;
    console.log(`${time()} [w${n}] ■ ${done}/${todo.length} · ${stats.kept} saved, ${stats.worse} not better, ${stats.held} held back, ${stats.failed} failed · ${kiroCredits().toFixed(1)} Kiro credits`);
  }
}
await Promise.all(Array.from({ length: WORKERS }, (_, n) => worker(n + 1)));
console.log(`Done: ${stats.kept} saved (average +${stats.kept ? Math.round(stats.gain / stats.kept) : 0} points), ${stats.worse} not better, ${stats.held} held back, ${stats.failed} failed, ${kiroCredits().toFixed(1)} Kiro credits. Log: workers/logs/seo/fix-articles.jsonl`);
process.exit(0);
