#!/usr/bin/env node
// Score pages' SEO in bulk with the same grader as the editor's "SEO score" card
// (src/admin/api/seo.mjs: Gemini on the Neon AI Gateway). Each page is built exactly as
// the editor sends it, and each score is saved where the editor reads it
// (workers/logs/seo/scores/), so opening a page in the admin shows its score.
//
//   bun workers/utils/score-pages.mjs                      # articles + projects with 500+ stars
//   bun workers/utils/score-pages.mjs --min-stars 1000     # a different star cutoff
//   bun workers/utils/score-pages.mjs --limit 20 --dry-run
//   ... --no-articles | --no-projects | --workers 8 | --rescore | --missing (never-scored pages only)
//   ... --repos owner/a,owner/b       # only these projects (any stars), e.g. just-published ones
//   ... --model amazon-ergo-1-0      # another model on the Neon AI Gateway (free in its catalog)
//   ... --kiro claude-opus-4.8       # a model on the Kiro CLI, in Kiro credits (kiro-cli chat --list-models)
//
// Pages are graded on what they really send: a project's title tag and meta description are
// built with the page's own functions and its layout's trims (src/lib/preview-text.ts,
// src/layouts/CatalogLayout.astro); an article's are read from the dev server's page. Runs
// under Bun, which loads the site's TypeScript helpers.
//
// Resumable: a page already scored and unchanged since is skipped, so a stopped run
// picks up where it left off at no extra cost. About $0.008 a project and $0.02 an
// article at Neon's price ($1.50 / $7.50 per million tokens).
import fs from "node:fs";
import { join } from "node:path";
import { prepareAboutMarkdown } from "../../src/lib/about-markdown.ts";
import { chosenName, projectHead, projectMetaDescription, projectPageTitle, projectTitleName } from "../../src/lib/preview-text.ts";
import { fitDescription, shortenTitle } from "../../src/lib/seo-text.ts";
import { SCORE_RULES, envValue, readScore, scoreContent, scoreKey, scoreProvider } from "../../src/admin/api/seo.mjs";

const ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const flag = (name) => args.includes(name);
const REPOS = new Set((opt("--repos", "") || "").split(",").map((r) => r.trim().toLowerCase()).filter(Boolean));
const MIN_STARS = REPOS.size ? 0 : Number(opt("--min-stars", 500));
const LIMIT = Number(opt("--limit", 0));
const WORKERS = Math.max(1, Number(opt("--workers", 8)));
// --model <id>: grade with another model on the Neon AI Gateway (e.g. amazon-ergo-1-0, free in its
// catalog), instead of the default Gemini scorer; its scores are saved under that model's name.
const MODEL = opt("--model", "");
// --kiro <model>: grade through the Kiro CLI on the Kiro plan it is signed in with (credits, not dollars).
const KIRO = opt("--kiro", "");
const NEON = (() => {
  const root = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
  const base = envValue(root, "NEON_AI_GATEWAY_BASE_URL"), token = envValue(root, "NEON_AI_GATEWAY_TOKEN");
  return base && token ? { endpoint: `${base.replace(/\/$/, "")}/v1`, token } : null;
})();
const PROVIDER = KIRO
  ? { name: "kiro", label: `Kiro CLI (${KIRO})`, model: KIRO, priceIn: 0, priceOut: 0 }
  : MODEL
  ? (NEON ? { name: "neon", label: `Neon AI Gateway (${MODEL})`, model: MODEL, ...NEON, priceIn: Number(opt("--price-in", 0)), priceOut: Number(opt("--price-out", 0)) } : null)
  : scoreProvider(new URL("../..", import.meta.url).pathname.replace(/\/$/, ""));
const PRICE_IN = PROVIDER?.priceIn ?? 1.5, PRICE_OUT = PROVIDER?.priceOut ?? 7.5; // $ per million tokens
const DEV = process.env.DEV_SITE_URL || "http://localhost:4321";

/** The title tag and meta description a page sends, read from the dev server. */
async function pageHead(url) {
  try {
    const html = await (await fetch(url, { signal: AbortSignal.timeout(60_000) })).text();
    const title = html.match(/<title>([^<]*)<\/title>/)?.[1]?.trim();
    const description = html.match(/<meta name="description" content="([^"]*)"/)?.[1]?.trim();
    const unescape = (t) => t.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
    return title ? { title: unescape(title), description: unescape(description || "") } : null;
  } catch { return null; }
}

const fm = (front, key) => {
  const m = front.match(new RegExp(`^${key}:\\s*(.*)$`, "m"));
  if (!m) return "";
  try { return JSON.parse(m[1]); } catch { return m[1].replace(/^"|"$/g, ""); }
};
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith(".md") ? [join(dir, e.name)] : []));
const keyOf = (title, description, body) => `${title.length}:${description.length}:${body.length}`;

// ── the pages ──
const pages = [];
if (!flag("--no-articles")) {
  for (const file of walk(join(ROOT, "src", "content", "blog"))) {
    const m = fs.readFileSync(file, "utf8").match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
    if (!m) continue;
    const slug = fm(m[1], "slug");
    const title = String(fm(m[1], "title")), description = String(fm(m[1], "description")), body = m[2].replace(/^\n/, "");
    if (!slug || body.length < 200) continue;
    pages.push({ kind: "article", id: slug, input: { title, description, body, keyphrase: String(fm(m[1], "primaryKeyphrase")), contentKey: keyOf(title, description, body) }, headUrl: `${DEV}/blog/${slug}/` });
  }
}
if (!flag("--no-projects")) {
  const catalog = JSON.parse(fs.readFileSync(join(ROOT, "src", "config", "domain-catalog.json"), "utf8"));
  const byRepo = new Map();
  for (const d of catalog) { // catalog order: a project's first gallery is the one the editor uses
    const file = join(ROOT, "src", "data", `${d.slug}.json`);
    if (!fs.existsSync(file)) continue;
    const galleryProjects = JSON.parse(fs.readFileSync(file, "utf8")).projects ?? [];
    for (const p of galleryProjects) {
      const key = (p.fullName || "").toLowerCase();
      if (!key) continue;
      const row = byRepo.get(key) ?? { p, galleries: [], tech: d.techName || d.slug, siblings: null };
      row.galleries.push(d.slug);
      row.siblings ??= galleryProjects;
      if ((p.stars || 0) > (row.p.stars || 0)) row.p = { ...p, slug: row.p.slug };
      byRepo.set(key, row);
    }
  }
  for (const { p, galleries, tech, siblings } of [...byRepo.values()].sort((a, b) => (b.p.stars || 0) - (a.p.stars || 0))) {
    if ((p.stars || 0) < MIN_STARS) continue;
    if (REPOS.size && !REPOS.has((p.fullName || "").toLowerCase())) continue;
    const name = p.name || "", body = prepareAboutMarkdown(p.descriptionMd || "", name, chosenName(p));
    if (body.length < 200) continue;
    // As src/pages/[domain]/project/[slug].astro builds them and CatalogLayout trims them.
    const { title: titleTag, description: meta } = projectHead(p, projectTitleName(p, siblings), tech);
    pages.push({ kind: "project", id: p.fullName, input: {
      title: titleTag, description: meta, body, keyphrase: name, contentKey: `${name.length + (p.seoTitle || "").length}:${(p.desc || "").length + (p.seoDescription || "").length}:${body.length}`,
      context: `${p.fullName} on GitHub, listed in the ${galleries.join(", ")} galler${galleries.length > 1 ? "ies" : "y"}; category ${p.category || ""}.`,
    } });
  }
}

// Skip what is already scored and unchanged.
const todo = pages.filter((pg) => {
  if (flag("--rescore")) return true;
  const saved = readScore(ROOT, scoreKey(pg.kind, pg.id));
  // --missing: only pages never scored (an outdated score is left as it is).
  if (flag("--missing")) return !saved;
  // Re-score pages graded under older rules (before the title and meta fixes) or changed since.
  return !saved || saved.rules !== SCORE_RULES || saved.contentKey !== pg.input.contentKey;
});
const queue = LIMIT ? todo.slice(0, LIMIT) : todo;
const counts = pages.reduce((c, pg) => ({ ...c, [pg.kind]: (c[pg.kind] || 0) + 1 }), {});
console.log(`${pages.length} pages (${counts.article || 0} articles, ${counts.project || 0} projects with ${MIN_STARS}+ stars); `
  + `${pages.length - todo.length} already scored and unchanged; scoring ${queue.length}, ${WORKERS} at a time on ${PROVIDER?.label ?? "no scorer"}${flag("--dry-run") ? " (dry run)" : ""}.`);
if (flag("--dry-run")) {
  for (const pg of queue.slice(0, 10)) console.log(`  ${pg.kind} ${pg.id}: "${pg.input.title}" (${pg.input.body.length} chars)`);
  process.exit(0);
}

// ── score them ──
let done = 0, failed = 0, tokensIn = 0, tokensOut = 0, scoreSum = 0, credits = 0;
const spent = () => (KIRO ? `${credits.toFixed(1)} Kiro credits` : `$${((tokensIn * PRICE_IN + tokensOut * PRICE_OUT) / 1e6).toFixed(2)}`);
const started = Date.now();
let stopping = false;
process.on("SIGTERM", () => { stopping = true; console.log("Stopping after the scores in flight (each score is already saved)."); });
process.on("SIGINT", () => { stopping = true; console.log("Stopping after the scores in flight (each score is already saved)."); });

let next = 0;
async function worker() {
  while (!stopping && next < queue.length) {
    const pg = queue[next++];
    if (pg.headUrl) {
      const head = await pageHead(pg.headUrl);
      if (head) pg.input = { ...pg.input, title: head.title, description: head.description || pg.input.description };
    }
    for (let attempt = 1; attempt <= 6; attempt++) {
      try {
        const r = await scoreContent(ROOT, pg.kind, scoreKey(pg.kind, pg.id), pg.input,
          KIRO ? { kiro: KIRO } : MODEL ? { endpoint: PROVIDER.endpoint, token: PROVIDER.token, model: MODEL, timeoutMs: 240_000 } : {});
        done++;
        scoreSum += r.score;
        tokensIn += r.tokens?.in || 0;
        tokensOut += r.tokens?.out || 0;
        credits += r.credits || 0;
        if (done % 25 === 0 || done === queue.length) {
          const rate = (Date.now() - started) / 1000 / done;
          console.log(`  … ${done}/${queue.length} scored, average ${(scoreSum / done).toFixed(1)}, ${spent()} so far, ~${Math.round(((queue.length - done) * rate) / 60)} min left`);
        }
        break;
      } catch (err) {
        // The gateway allows 400,000 input tokens a minute per account (shared with any other
        // job on it): on a rate limit, wait out the minute instead of failing the page.
        const limited = / 429:|REQUEST_LIMIT_EXCEEDED/.test(String(err.message));
        if (attempt === 6 || stopping) {
          failed++;
          console.log(`  ✗ ${pg.kind} ${pg.id}: ${String(err.message).slice(0, 160)}`);
          break;
        }
        await new Promise((r) => setTimeout(r, limited ? 30_000 * attempt : 3000 * attempt));
      }
    }
  }
}
await Promise.all(Array.from({ length: WORKERS }, worker));
console.log(`\n${done} scored, ${failed} failed${stopping ? ", stopped early" : ""}. Average score ${done ? (scoreSum / done).toFixed(1) : "—"}. `
  + `${(tokensIn / 1e6).toFixed(2)}M tokens in, ${(tokensOut / 1e6).toFixed(2)}M out: about ${spent()} on ${PROVIDER?.label ?? "the scorer"}.`);
process.exit(failed && !done ? 1 : 0);
