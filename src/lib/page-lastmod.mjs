// When each project page last changed in a way a reader would notice: its About
// text, summary, category, stack, demo link. Star counts and "updated 4 days ago"
// move every night and are left out, so the sitemap's <lastmod> only moves when
// the page's content does, and search engines can trust it to pick what to recrawl.
//
// The dates live in src/config/page-lastmod.json as { path: [fingerprint, iso] }.
// astro.config.mjs reads it, stamps any page whose fingerprint changed with the
// build time, and writes it back when the build finishes. The nightly job commits
// it with the content. workers/utils/seed-page-lastmod.mjs rebuilt it once from git history.
import { createHash } from "node:crypto";
import fs from "node:fs";

export const LASTMOD_FILE = new URL("../config/page-lastmod.json", import.meta.url);

export function pageFingerprint(p) {
  const fields = [p.name, p.desc, p.long1, p.long2, p.descriptionMd, p.category, p.demo, p.stack, p.topics, p.license];
  // A hand-written title tag or meta description changes the page too; added only when set,
  // so every other page keeps its fingerprint (and its date).
  if (p.seoTitle || p.seoDescription) fields.push(p.seoTitle || "", p.seoDescription || "");
  return createHash("sha1").update(JSON.stringify(fields)).digest("hex").slice(0, 16);
}

export function readLastmod(file = LASTMOD_FILE) {
  try {
    return new Map(Object.entries(JSON.parse(fs.readFileSync(file, "utf8"))));
  } catch {
    return new Map();
  }
}

// One entry per line, sorted, so a nightly commit shows only the pages that changed.
export function writeLastmod(map, file = LASTMOD_FILE) {
  const keys = [...map.keys()].sort();
  const body = keys.map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(map.get(k))}`).join(",\n");
  fs.writeFileSync(file, `{\n${body}\n}\n`);
}
