#!/usr/bin/env node
/**
 * Keep old project URLs working when a project moves gallery.
 *
 * Runs after every publish (next to stamp-added-at.mjs). It compares each
 * gallery dataset with the last committed version (git HEAD): every project
 * page that existed there but not any more gets an entry in
 * src/data/redirects.json pointing at the project's page in the gallery it
 * lives in now (its canonical gallery when it is in several). astro.config.mjs
 * turns the list into redirect pages, skipping any address that is live again.
 *
 * Entries accumulate across runs, so a URL that moved twice still lands on the
 * current page: targets are re-resolved from the repo name every time.
 *
 *   node workers/utils/redirect-moved.mjs [--dry-run]
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { multiGalleryRepos } from "../../src/lib/repo-galleries.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DRY = process.argv.includes("--dry-run");
const OUT = join(ROOT, "src", "data", "redirects.json");

function headVersion(rel) {
  try {
    return JSON.parse(execFileSync("git", ["show", `HEAD:${rel}`], {
      cwd: ROOT, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"],
    }));
  } catch {
    return null;
  }
}

const catalog = JSON.parse(readFileSync(join(ROOT, "src/config/domain-catalog.json"), "utf8"));
const galleries = [];
const old = new Map(); // old path → repo full name (lower)
for (const d of catalog) {
  const rel = `src/data/${d.slug}.json`;
  if (!existsSync(join(ROOT, rel))) continue;
  const now = JSON.parse(readFileSync(join(ROOT, rel), "utf8"));
  galleries.push({ slug: d.slug, techName: d.techName, projects: now.projects ?? [] });
  for (const p of headVersion(rel)?.projects ?? []) {
    if (p.slug && p.fullName) old.set(`/${d.slug}/project/${p.slug}/`, p.fullName.toLowerCase());
  }
}

// Where each repo lives now: its canonical (primary) gallery page.
const live = new Set();
const pages = new Map(); // repo → [path…]
for (const g of galleries) {
  for (const p of g.projects) {
    const path = `/${g.slug}/project/${p.slug}/`;
    live.add(path);
    const k = (p.fullName ?? "").toLowerCase();
    if (!pages.has(k)) pages.set(k, []);
    pages.get(k).push(path);
  }
}
const multi = multiGalleryRepos(galleries);
function targetFor(repo, fromPath) {
  const list = pages.get(repo);
  if (!list?.length) return `/${fromPath.split("/")[1]}/`; // gone everywhere: its old gallery
  const primary = multi.get(repo)?.primary;
  return (primary && list.find((p) => p.startsWith(`/${primary}/`))) || list[0];
}

// The committed list too: a page that came back for a while (its redirect dropped) and then left
// again gets its redirect back, even if it was not in the last commit's galleries.
const previous = { ...(headVersion("src/data/redirects.json") ?? {}), ...(existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {}) };
const next = {};
let added = 0;
for (const [from, entry] of Object.entries(previous)) {
  if (live.has(from)) continue; // the address is a real page again
  next[from] = { repo: entry.repo, to: targetFor(entry.repo, from) };
}
for (const [from, repo] of old) {
  if (live.has(from) || next[from]) continue;
  next[from] = { repo, to: targetFor(repo, from) };
  added++;
}
const sorted = Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b)));
console.log(`redirects: ${Object.keys(sorted).length} total, ${added} new since the last commit`);
if (!DRY) writeFileSync(OUT, JSON.stringify(sorted, null, 1) + "\n");
