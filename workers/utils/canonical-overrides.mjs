#!/usr/bin/env bun
/**
 * Google's choice of canonical copy for projects listed in several galleries, from Search Console,
 * written to src/config/canonical-gallery.json (fullName → gallery) for src/lib/repo-galleries.mjs.
 *
 * A project in several galleries has one page per gallery, all pointing at one canonical copy. When
 * Google prefers another copy it ignores our canonical, and the copies compete. Where Search Console
 * shows Google's choice clearly, we follow it:
 *   - URL Inspection's "Google-selected canonical" (workers/logs/seo/gsc/indexing.json), or
 *   - the 90-day pages report: at least --min impressions (5) on the copies, two thirds or more on one.
 * Everything else keeps the rule in repo-galleries.mjs.
 *
 *   bun workers/utils/canonical-overrides.mjs            # write the file
 *   bun workers/utils/canonical-overrides.mjs --dry-run  # only say what would change
 */
import fs from "node:fs";
import { join } from "node:path";
import { multiGalleryRepos } from "../../src/lib/repo-galleries.mjs";

const ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const args = process.argv.slice(2);
const MIN = Number(args[args.indexOf("--min") + 1] || 0) || 5;
const OUT = join(ROOT, "src", "config", "canonical-gallery.json");
const read = (p) => JSON.parse(fs.readFileSync(p, "utf8"));

const catalog = read(join(ROOT, "src", "config", "domain-catalog.json"));
const galleries = catalog.filter((d) => fs.existsSync(join(ROOT, "src", "data", `${d.slug}.json`)))
  .map((d) => ({ slug: d.slug, techName: d.techName || d.slug, projects: read(join(ROOT, "src", "data", `${d.slug}.json`)).projects ?? [] }));
// The rule alone, without earlier overrides, so each choice is made fresh.
const multi = multiGalleryRepos(galleries, { overrides: {} });
const repoOf = new Map();
for (const g of galleries) for (const p of g.projects) repoOf.set(`/${g.slug}/project/${p.slug}/`, (p.fullName || "").toLowerCase());
const pathOf = (url) => url.replace(/^https?:\/\/[^/]+/, "");

const chosen = new Map(); // repo → { gallery, why }
// 1. URL Inspection: Google says which copy it chose.
const inspected = join(ROOT, "workers", "logs", "seo", "gsc", "indexing.json");
if (fs.existsSync(inspected)) {
  for (const r of read(inspected).urls ?? []) {
    if (!r.googleCanonical) continue;
    const path = pathOf(r.googleCanonical), repo = repoOf.get(path);
    if (repo && multi.has(repo)) chosen.set(repo, { gallery: path.split("/")[1], why: "URL inspection" });
  }
}
// 2. Impressions: the copy Google shows is the one it treats as canonical.
const report = join(ROOT, "workers", "logs", "seo", "gsc", "report-90.json");
if (fs.existsSync(report)) {
  const seen = new Map();
  for (const row of read(report).pages ?? []) {
    const path = pathOf(row.page), repo = repoOf.get(path);
    if (!repo || !multi.has(repo) || chosen.has(repo)) continue;
    const m = seen.get(repo) ?? new Map();
    m.set(path.split("/")[1], (m.get(path.split("/")[1]) ?? 0) + row.impressions);
    seen.set(repo, m);
  }
  for (const [repo, m] of seen) {
    const total = [...m.values()].reduce((a, b) => a + b, 0);
    const [top, n] = [...m].sort((a, b) => b[1] - a[1])[0];
    if (total >= MIN && n >= (2 / 3) * total) chosen.set(repo, { gallery: top, why: `${n} of ${total} impressions` });
  }
}

const overrides = {};
let same = 0;
for (const [repo, c] of [...chosen].sort()) {
  if (c.gallery === multi.get(repo).primary) { same++; continue; }
  overrides[repo] = c.gallery;
}
console.log(`${multi.size} projects in several galleries; Google's choice is clear for ${chosen.size}: ${same} match the rule, `
  + `${Object.keys(overrides).length} differ and become overrides.`);
for (const [repo, g] of Object.entries(overrides).slice(0, 15)) console.log(`  ${repo}: ${multi.get(repo).primary} → ${g} (${chosen.get(repo).why})`);
if (!args.includes("--dry-run")) {
  fs.writeFileSync(OUT, JSON.stringify(overrides, null, 1) + "\n");
  console.log(`Wrote ${OUT.replace(ROOT + "/", "")}`);
}
