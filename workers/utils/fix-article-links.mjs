#!/usr/bin/env bun
/**
 * Internal links in blog articles that lead nowhere ("/technology/php", "/stacks/symfony",
 * "/galleries/headless-cms/"): each is pointed at the gallery it names when there is one
 * (/php/), else the link is dropped and its text kept. A link counts as real when the last
 * build (dist/) has a page or file at it, so build first.
 *
 *   bun workers/utils/fix-article-links.mjs --dry-run   # list what would change
 *   bun workers/utils/fix-article-links.mjs             # change the articles
 */
import fs from "node:fs";
import { join } from "node:path";

const ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const DIST = join(ROOT, "dist");
const dry = process.argv.includes("--dry-run");
if (!fs.existsSync(join(DIST, "index.html"))) throw new Error("No build in dist/: run bun run build first.");

const catalog = JSON.parse(fs.readFileSync(join(ROOT, "src", "config", "domain-catalog.json"), "utf8"));
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
// A gallery by its slug, its technology name, or the usual spellings ("vuejs", "nextjs", "laravel").
const gallery = new Map();
for (const d of catalog) {
  for (const k of [d.slug, d.techName, `${d.slug}js`, d.slug.replace(/-/g, "")]) if (k) gallery.set(norm(k), d.slug);
}
const exists = (path) => {
  const clean = path.split(/[?#]/)[0];
  if (clean === "/" || clean === "") return true;
  const p = join(DIST, decodeURIComponent(clean));
  return fs.existsSync(p) && (fs.statSync(p).isFile() || fs.existsSync(join(p, "index.html")));
};
/** The gallery a broken path names: any segment that is a gallery ("/technologies/php" → php). */
const galleryFor = (path) => {
  const parts = path.split(/[?#]/)[0].split("/").filter(Boolean).reverse();
  for (const part of parts) { const g = gallery.get(norm(part)); if (g) return `/${g}/`; }
  return null;
};

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith(".md") ? [join(d, e.name)] : []));
let repointed = 0, unlinked = 0, files = 0;
for (const file of walk(join(ROOT, "src", "content", "blog"))) {
  const text = fs.readFileSync(file, "utf8");
  const changes = [];
  const out = text.replace(/(?<!!)\[([^\]]+)\]\((\/[^)\s]*)\)/g, (all, label, path) => {
    if (exists(path)) return all;
    const to = galleryFor(path);
    if (to && exists(to)) { repointed++; changes.push(`${path} → ${to}`); return `[${label}](${to})`; }
    unlinked++; changes.push(`${path} → (text only)`);
    return label;
  });
  if (out !== text) {
    files++;
    console.log(`${file.replace(ROOT + "/src/content/blog/", "")}: ${changes.join(", ")}`);
    if (!dry) fs.writeFileSync(file, out);
  }
}
console.log(`${repointed} links pointed at their gallery, ${unlinked} unlinked, in ${files} articles${dry ? " (dry run)" : ""}.`);
