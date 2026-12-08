#!/usr/bin/env bun
/**
 * Bulk "Fix SEO with AI" for the technology gallery pages: fills each gallery's title tag, meta
 * description, hero copy (eyebrow, H1, subcopy) and footer text (Markdown under the cards), the
 * same fields as the technology editor's SEO card, with Claude Opus 5.5 through the Claude Code
 * CLI, graded before and after by Gemini 3.8 Flash through Cursor.
 *
 * A gallery is done when it has a footer text and scores --below (80) or more; those are skipped.
 * A rewrite is saved when it scores higher, or, for a gallery with no footer text yet, no lower;
 * never when it names a project, number or date the page does not give. Saving does what the API
 * server's settings save does (server/src/admin.ts): the domain_settings row, the server's own copy
 * (server/.data/config) and the site's file (src/data/config/<slug>.json, read at build time).
 * Every attempt is logged to workers/logs/seo/fix-technologies.jsonl; finished ones are skipped
 * on the next run (--retry tries them again).
 *
 *   bun workers/utils/fix-technologies.mjs --dry-run
 *   bun workers/utils/fix-technologies.mjs --only react      # one gallery
 *   bun workers/utils/fix-technologies.mjs                   # all of them, 2 at a time
 * Flags: --below 80  --workers 2  --model claude-opus-5-5  --grader gemini-3.8-flash-low  --limit N  --only slug  --retry  --dry-run
 */
import fs from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { baselineForSlug, mergeDomainSettings } from "../../server/src/domain-settings.ts";
import { envValue, fixTechnology, readScore, scoreContent, scoreKey, writeScore } from "../../src/admin/api/seo.mjs";

const ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const flag = (name) => args.includes(name);
const BELOW = Number(opt("--below", 80));
const LIMIT = Number(opt("--limit", 0));
const ONLY = opt("--only", "");
const WORKERS = Math.max(1, Number(opt("--workers", 2)));
const MODEL = opt("--model", "claude-opus-5-5");
const GRADER = opt("--grader", "gemini-3.8-flash-low");
const LOG = join(ROOT, "workers", "logs", "seo", "fix-technologies.jsonl");
const COPY = ["seoTitle", "seoDescription", "eyebrow", "heroTitle", "tagline", "footerMd"];
// The pickable category filters (src/config/categories), as topCategoryFilters shows them.
const PICKABLE = new Set(["E-commerce", "Mobile", "AI & ML", "Authentication", "SaaS", "Real-time", "Dashboards", "Testing", "APIs", "Templates", "Docs", "Blogs", "UI Kits", "DevTools", "Apps", "Libraries"]);

// The API server's database (server/src/env.ts: SCRAPE_DATABASE_URL, else DATABASE_URL).
const dbUrl = (envValue(ROOT, "SCRAPE_DATABASE_URL") || envValue(ROOT, "DATABASE_URL")).replace(/([?&]sslmode=)(require|prefer|verify-ca)\b/, "$1verify-full");
const pool = new pg.Pool({ connectionString: dbUrl, max: 3 });
const overrideOf = async (slug) => {
  const { rows } = await pool.query("SELECT data FROM domain_settings WHERE slug = $1", [slug]);
  return rows[0] ? JSON.parse(rows[0].data) : null;
};

/** The gallery page's text as the editor grades it: the hero, the category filters, the count and the top 48 cards, then the footer. */
function pageInput(slug, copy, override) {
  const data = JSON.parse(fs.readFileSync(join(ROOT, "src", "data", `${slug}.json`), "utf8"));
  const projects = [...(data.projects || [])].sort((a, b) => (b.stars || 0) - (a.stars || 0));
  const total = projects.length;
  const counts = {};
  for (const p of projects) if (PICKABLE.has(p.category)) counts[p.category] = (counts[p.category] || 0) + 1;
  const visible = override?.visibleCategories;
  const filters = (Array.isArray(visible) && visible.length ? visible.map((c) => [c, counts[c] || 0]) : Object.entries(counts).sort((a, b) => b[1] - a[1])).slice(0, 5);
  const cards = projects.slice(0, 48).map((p) => `- [${p.name}](/${slug}/project/${p.slug}/) (${p.category}, ${(p.stars || 0).toLocaleString("en-US")} stars): ${p.desc || ""}`);
  const n = total.toLocaleString("en-US");
  const body = [copy.eyebrow, `# ${copy.heroTitle}`, copy.tagline.replaceAll("{total}", n),
    `Most stars\n\nAll\n\n${filters.map(([c, k]) => `${c} ${k}`).join("\n\n")}`, `Ranked by GitHub stars\n\n${n} projects`,
    ...cards, copy.footerMd.replaceAll("{total}", n)].filter(Boolean).join("\n\n");
  return { body, total, catalog: cards.slice(0, 15).join("\n") };
}
// What the editor's SEO card compares to mark a score outdated (domains-admin.ts currentKey).
const keyOf = (c) => `${c.seoTitle.length + c.eyebrow.length + c.heroTitle.length}:${c.seoDescription.length + c.tagline.length}:${c.footerMd.length}`;

async function grade(slug, tech, copy, override) {
  const { body } = pageInput(slug, copy, override);
  return scoreContent(ROOT, "technology", scoreKey("technology", slug), {
    title: copy.seoTitle, description: copy.seoDescription, body, keyphrase: tech, contentKey: keyOf(copy),
    context: `the /${slug}/ gallery: open-source projects made with ${tech}, ranked by GitHub stars.`,
  }, { cursor: GRADER, save: false });
}

/** As POST /admin/api/domains/<slug> does: the row, the server's store copy and the site's file. */
async function save(slug, override, copy) {
  const payload = { ...(override || {}), ...copy };
  const now = new Date().toISOString();
  await pool.query(`INSERT INTO domain_settings (slug, data, updated_at, updated_by) VALUES ($1, $2, $3, $4)
    ON CONFLICT (slug) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
  [slug, JSON.stringify(payload), now, "fix-technologies job"]);
  const config = { slug, ...mergeDomainSettings(baselineForSlug(slug), payload), updatedAt: now };
  const store = join(envValue(ROOT, "DATA_DIR") || join(ROOT, "server", ".data"), "config");
  fs.mkdirSync(store, { recursive: true });
  fs.writeFileSync(join(store, `${slug}.json`), JSON.stringify(config));
  fs.mkdirSync(join(ROOT, "src", "data", "config"), { recursive: true });
  fs.writeFileSync(join(ROOT, "src", "data", "config", `${slug}.json`), JSON.stringify(config, null, 2) + "\n");
}

// ── the galleries ──
const catalog = JSON.parse(fs.readFileSync(join(ROOT, "src", "config", "domain-catalog.json"), "utf8"));
const tried = new Set();
if (!flag("--retry") && fs.existsSync(LOG)) {
  for (const line of fs.readFileSync(LOG, "utf8").split("\n")) {
    try { const e = JSON.parse(line); if (!e.error) tried.add(e.slug); else tried.delete(e.slug); } catch {}
  }
}
const queue = [];
const counts = { done: 0, tried: 0, nodata: 0 };
for (const d of catalog) {
  if (ONLY && d.slug !== ONLY) continue;
  if (!fs.existsSync(join(ROOT, "src", "data", `${d.slug}.json`))) { counts.nodata++; continue; }
  const override = await overrideOf(d.slug);
  const merged = mergeDomainSettings(baselineForSlug(d.slug), override);
  const saved = readScore(ROOT, scoreKey("technology", d.slug));
  if (merged.footerMd && saved && saved.score >= BELOW && !ONLY) { counts.done++; continue; }
  if (tried.has(d.slug) && !ONLY) { counts.tried++; continue; }
  queue.push({ slug: d.slug, tech: d.techName || d.slug, override, merged });
}
const todo = LIMIT ? queue.slice(0, LIMIT) : queue;
console.log(`${catalog.length} technologies: ${counts.done} already have footer text and score ${BELOW}+, ${counts.tried} tried before, `
  + `${counts.nodata} without gallery data; filling ${todo.length} with ${MODEL} (Claude CLI), graded by ${GRADER} (Cursor), ${WORKERS} at a time${flag("--dry-run") ? " (dry run)" : ""}.`);
if (flag("--dry-run")) {
  for (const t of todo.slice(0, 20)) console.log(`  ${t.slug}: footer ${t.merged.footerMd ? "yes" : "none"}, score ${readScore(ROOT, scoreKey("technology", t.slug))?.score ?? "none"}`);
  await pool.end();
  process.exit(0);
}

let stopping = false;
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { stopping = true; console.log("Stopping after the galleries in flight (each one is saved as it finishes)."); });
const stats = { kept: 0, worse: 0, flagged: 0, failed: 0 };
const started = Date.now();
const time = () => new Date().toLocaleTimeString("en-GB");
const open = (checks) => checks.filter((c) => c.status !== "good").map((c) => `${c.status === "bad" ? "✗" : "!"} ${c.name}`);
let next = 0, done = 0;

async function fillOne({ slug, tech, override, merged }, say) {
  const t0 = Date.now();
  const copy = Object.fromEntries(COPY.map((k) => [k, String(merged[k] ?? "")]));
  const { total, catalog: top } = pageInput(slug, copy, override);
  say(`${total.toLocaleString("en-US")} projects; footer ${copy.footerMd ? `${copy.footerMd.split(/\s+/).length} words` : "none"}; title (${copy.seoTitle.length}): ${copy.seoTitle}`);
  say(`grading the current page with ${GRADER}…`);
  const before = await grade(slug, tech, copy, override);
  say(`current score ${before.score}/100; to fix: ${open(before.checks).join(" · ") || "nothing flagged"}`);
  writeScore(ROOT, before); // the current page's grade, so the fix works from it and the list shows it
  say(`writing with ${MODEL} (Claude CLI)…`);
  const f = await fixTechnology(ROOT, slug, { ...copy, total }, before, { writer: { claude: MODEL }, catalog: top });
  const rewrite = { seoTitle: f.title, seoDescription: f.metaDescription, eyebrow: f.eyebrow, heroTitle: f.heroTitle, tagline: f.tagline, footerMd: f.footerMd };
  say(`written in ${f.seconds}s: title (${rewrite.seoTitle.length}) "${rewrite.seoTitle}"; meta ${rewrite.seoDescription.length} chars; H1 "${rewrite.heroTitle}"; footer ${rewrite.footerMd.split(/\s+/).length} words`);
  for (const w of f.warnings) say(`warning: ${w}`);
  say(`grading the rewrite with ${GRADER}…`);
  const after = await grade(slug, tech, rewrite, override);
  say(`rewrite scored ${after.score}/100 (was ${before.score}); still open: ${open(after.checks).join(" · ") || "nothing"}`);
  const invented = f.warnings.find((w) => w.startsWith("Not in the current copy") || w.includes("{total}"));
  const kept = !invented && (after.score > before.score || (!copy.footerMd && after.score >= before.score));
  if (kept) {
    await save(slug, override, rewrite);
    writeScore(ROOT, after);
    say(`✓ saved: ${before.score} → ${after.score}; src/data/config/${slug}.json and the database updated`);
  } else {
    say(`✗ kept the current copy: ${invented ? `held back (${invented})` : `the rewrite scored ${after.score}, not better than ${before.score}`}`);
  }
  return { kept, invented, before, after, f, seconds: Math.round((Date.now() - t0) / 1000) };
}

async function worker(n) {
  while (!stopping && next < todo.length) {
    const i = next++;
    const row = todo[i];
    const say = (msg) => console.log(`${time()} [w${n}] ${row.slug}: ${msg}`);
    console.log(`\n${time()} [w${n}] ▶ ${i + 1}/${todo.length} ${row.tech} (/${row.slug}/)`);
    const entry = { slug: row.slug, at: new Date().toISOString() };
    try {
      const { kept, invented, before, after, f, seconds } = await fillOne(row, say);
      Object.assign(entry, { before: before.score, after: after.score, kept, reason: kept ? "saved" : invented || "not better", writer: f.model, seconds, warnings: f.warnings });
      if (kept) stats.kept++; else if (invented) stats.flagged++; else stats.worse++;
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
await pool.end();
console.log(`Done: ${stats.kept} saved, ${stats.worse} not better, ${stats.flagged} held back for an unsupported fact, ${stats.failed} failed. `
  + "The site shows them from the next build. Log: workers/logs/seo/fix-technologies.jsonl");
