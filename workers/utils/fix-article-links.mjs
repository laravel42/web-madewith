#!/usr/bin/env bun
/**
 * Internal links in blog articles and project About texts that lead nowhere ("/technology/php",
 * "https://madewithwhat.net/stacks/symfony", "/galleries/headless-cms/"): each is pointed at the
 * gallery it names when there is one (/php/), else the link is dropped and its text kept. A link
 * counts as real when the last build (dist/) has a page or file at it, so build first. Project
 * texts are fixed in src/config/project-overrides.json and the gallery files, as text, so nothing
 * else in those files changes.
 *
 *   bun workers/utils/fix-article-links.mjs --dry-run   # list what would change
 *   bun workers/utils/fix-article-links.mjs             # change the articles
 *   ... --live    # check against https://madewithwhat.net instead of dist/ (when no full build is there)
 */
import fs from "node:fs";
import { join } from "node:path";
import { buildRedirectMap } from "../../src/lib/redirect-map.mjs";

const ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const DIST = join(ROOT, "dist");
const dry = process.argv.includes("--dry-run");
const LIVE = process.argv.includes("--live");
if (!LIVE && !fs.existsSync(join(DIST, "index.html"))) throw new Error("No build in dist/: run bun run build first, or pass --live.");

const catalog = JSON.parse(fs.readFileSync(join(ROOT, "src", "config", "domain-catalog.json"), "utf8"));
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
// A gallery by its slug, its technology name, or the usual spellings ("vuejs", "nextjs", "laravel").
const gallery = new Map();
for (const d of catalog) {
  for (const k of [d.slug, d.techName, `${d.slug}js`, d.slug.replace(/-/g, "")]) if (k) gallery.set(norm(k), d.slug);
}
// With --live, whether the live site answers for each path (fetched once each, before any edit).
const liveOk = new Map();
const exists = (path) => {
  const clean = path.split(/[?#]/)[0];
  if (clean === "/" || clean === "") return true;
  if (LIVE) return liveOk.get(clean) ?? true;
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
const projectFiles = [join(ROOT, "src", "config", "project-overrides.json"), ...catalog.map((d) => join(ROOT, "src", "data", `${d.slug}.json`)).filter((f) => fs.existsSync(f)),
  // Gallery copy (footer text with links to projects), written by fix-technologies.mjs.
  ...catalog.map((d) => join(ROOT, "src", "data", "config", `${d.slug}.json`)).filter((f) => fs.existsSync(f))];
// Old addresses that redirect: a link to one is pointed at where it leads now.
const redirects = buildRedirectMap(new URL(`file://${ROOT}/`));
const blogFiles = walk(join(ROOT, "src", "content", "blog"));
if (LIVE) {
  // Every site path linked from the texts, and each gallery a broken one could point at.
  const paths = new Set();
  const LINK = /(?<!!)\[[^\]]+\]\((?:https?:\/\/(?:www\.)?madewithwhat\.net)?(\/[^)\s#?]*)/g;
  for (const f of [...projectFiles, ...blogFiles]) for (const m of fs.readFileSync(f, "utf8").matchAll(LINK)) paths.add(m[1]);
  for (const d of catalog) paths.add(`/${d.slug}/`);
  const list = [...paths];
  for (let i = 0; i < list.length; i += 16) {
    await Promise.all(list.slice(i, i + 16).map(async (path) => {
      try {
        const res = await fetch(`https://madewithwhat.net${path}`, { method: "HEAD", redirect: "follow" });
        liveOk.set(path, res.status < 400);
      } catch { /* unknown: leave it */ }
    }));
  }
  console.log(`Checked ${list.length} paths against the live site; ${[...liveOk.values()].filter((v) => !v).length} do not exist.`);
}
// A site link, as a path or a full madewithwhat.net address: [label](/path) or [label](https://madewithwhat.net/path).
const SITE_LINK = /(?<!!)\[([^\]]+)\]\(((?:https?:\/\/(?:www\.)?madewithwhat\.net)?(\/[^)\s]*))\)/g;
function fixLinks(text, changes) {
  return text.replace(SITE_LINK, (all, label, href, path) => {
    const moved = redirects.get(path.split(/[?#]/)[0]);
    if (moved) { repointed++; changes.push(`${path} → ${moved}`); return `[${label}](${moved})`; }
    if (exists(path)) return all;
    // A project page that is gone: keep the name as text (a link labelled with the project to a
    // gallery that no longer lists it would mislead).
    if (/\/project\//.test(path)) { unlinked++; changes.push(`${path} → (text only)`); return label; }
    const to = galleryFor(path);
    if (to && exists(to)) { repointed++; changes.push(`${path} → ${to}`); return `[${label}](${to})`; }
    unlinked++; changes.push(`${path} → (text only)`);
    return label;
  });
}
// Project About texts: the overrides file and every gallery file, as text (JSON-escaped Markdown).
for (const file of projectFiles) {
  const text = fs.readFileSync(file, "utf8");
  const changes = [];
  const out = fixLinks(text, changes);
  if (out !== text) {
    files++;
    console.log(`${file.replace(ROOT + "/", "")}: ${changes.join(", ")}`);
    if (!dry) fs.writeFileSync(file, out);
  }
}
for (const file of blogFiles) {
  const text = fs.readFileSync(file, "utf8");
  const changes = [];
  const out = fixLinks(text, changes);
  if (out !== text) {
    files++;
    console.log(`${file.replace(ROOT + "/src/content/blog/", "")}: ${changes.join(", ")}`);
    if (!dry) fs.writeFileSync(file, out);
  }
}
console.log(`${repointed} links pointed at their gallery, ${unlinked} unlinked, in ${files} articles${dry ? " (dry run)" : ""}.`);
