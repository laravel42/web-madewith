#!/usr/bin/env bun
/**
 * Site audit: read every page of the built site (dist/) and list what search engines would
 * trip on: broken internal links, redirect chains, canonicals that point at a redirect,
 * duplicate titles and descriptions, thin and orphan pages, missing H1s, structured data that
 * does not parse, images without alt text. Offline and free: it reads the HTML files, it does
 * not fetch the live site, so it cannot measure speed (Core Web Vitals).
 *
 * Each run is saved as workers/logs/seo/audit/<timestamp>.json (the admin's Site audit page
 * shows the latest) and summarised in workers/logs/seo/audit/index.jsonl (the history chart).
 *
 *   bun workers/utils/site-audit.mjs            # after `bun run build`
 *   bun workers/utils/site-audit.mjs --dist dist
 */
import fs from "node:fs";
import { join, relative, sep } from "node:path";

const ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const args = process.argv.slice(2);
const DIST = join(ROOT, args.includes("--dist") ? args[args.indexOf("--dist") + 1] : "dist");
const OUT = join(ROOT, "workers", "logs", "seo", "audit");
const SITE = "https://madewithwhat.net";
const EXAMPLES = 2000; // pages kept per issue (the counts are always complete)

if (!fs.existsSync(DIST)) {
  console.error(`No built site at ${DIST}: run \`bun run build\` first.`);
  process.exit(1);
}
const started = Date.now();

// ── read every page ──────────────────────────────────────────────────────────
function* htmlFiles(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* htmlFiles(p);
    else if (e.name.endsWith(".html")) yield p;
  }
}
const urlOf = (file) => {
  const rel = relative(DIST, file).split(sep).join("/");
  return rel === "index.html" ? "/" : rel.endsWith("/index.html") ? `/${rel.slice(0, -10)}` : `/${rel}`;
};
const decode = (s) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&nbsp;/g, " ");
const attr = (html, re) => { const m = html.match(re); return m ? decode(m[1]).trim() : null; };
const localPath = (href) => {
  let h = href.trim();
  if (h.startsWith(SITE)) h = h.slice(SITE.length) || "/";
  if (!h.startsWith("/") || h.startsWith("//")) return null;
  return h.split("#")[0].split("?")[0] || "/";
};

const pages = new Map();      // url → record
const redirects = new Map();  // url → target path
let files = 0;
for (const file of htmlFiles(DIST)) {
  files++;
  const url = urlOf(file);
  if (url === "/404.html") continue;
  const html = fs.readFileSync(file, "utf8");
  const refresh = html.match(/<meta\s+http-equiv="refresh"\s+content="\d+;\s*url=([^"]+)"/i);
  if (refresh) { redirects.set(url, localPath(decode(refresh[1])) ?? decode(refresh[1])); continue; }
  const main = html.match(/<main[\s>][\s\S]*?<\/main>/i)?.[0] ?? html.match(/<body[\s>][\s\S]*<\/body>/i)?.[0] ?? html;
  const text = decode(main.replace(/<(script|style|svg|nav|noscript)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " "));
  const links = new Set();
  for (const m of html.matchAll(/<a\s[^>]*?href="([^"]+)"/gi)) {
    const p = localPath(decode(m[1]));
    if (p) links.add(p);
  }
  let ldError = false;
  for (const m of html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { JSON.parse(m[1]); } catch { ldError = true; }
  }
  pages.set(url, {
    url,
    title: attr(html, /<title>([^<]*)<\/title>/i),
    description: attr(html, /<meta\s+name="description"\s+content="([^"]*)"/i),
    canonical: attr(html, /<link\s+rel="canonical"\s+href="([^"]+)"/i),
    noindex: /<meta\s+name="robots"\s+content="[^"]*noindex/i.test(html),
    h1: (html.match(/<h1[\s>]/gi) || []).length,
    words: (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length,
    imgNoAlt: (html.match(/<img\b(?![^>]*\balt=)[^>]*>/gi) || []).length,
    ldError,
    links: [...links],
  });
  if (files % 10000 === 0) console.log(`  read ${files} files…`);
}
console.log(`read ${files} files: ${pages.size} pages, ${redirects.size} redirects (${((Date.now() - started) / 1000).toFixed(0)}s)`);

// ── links ────────────────────────────────────────────────────────────────────
const fileCache = new Map();
const assetExists = (p) => {
  if (!fileCache.has(p)) {
    let rel = decodeURIComponent(p).replace(/^\//, "");
    fileCache.set(p, fs.existsSync(join(DIST, rel)) || fs.existsSync(join(DIST, rel, "index.html")));
  }
  return fileCache.get(p);
};
const resolves = (p) => pages.has(p) || redirects.has(p) || pages.has(`${p}/`) || redirects.has(`${p}/`) || assetExists(p);
const finalTarget = (p, hops = 0) => (redirects.has(p) && hops < 10 ? finalTarget(redirects.get(p), hops + 1) : p);

const inbound = new Map();
for (const pg of pages.values()) {
  for (const l of pg.links) {
    const target = finalTarget(l);
    if (target === pg.url) continue;
    inbound.set(target, (inbound.get(target) || 0) + 1);
  }
}

// ── issues ───────────────────────────────────────────────────────────────────
const issues = [];
function issue(id, name, why, severity, list) {
  issues.push({ id, name, why, severity, count: list.length, pages: list.slice(0, EXAMPLES) });
}
const indexable = [...pages.values()].filter((p) => !p.noindex);

issue("broken-links", "Broken internal links", "Pages that link to an address with no page, redirect or file behind it", "error",
  [...pages.values()].map((p) => ({ url: p.url, bad: p.links.filter((l) => !resolves(l)) })).filter((x) => x.bad.length)
    .map((x) => ({ url: x.url, detail: x.bad.slice(0, 5).join(" · ") + (x.bad.length > 5 ? ` · +${x.bad.length - 5} more` : "") })));
issue("redirect-chains", "Redirect chains", "A redirect that leads to another redirect before the page", "error",
  [...redirects].filter(([, to]) => redirects.has(to)).map(([from, to]) => ({ url: from, detail: `${from} → ${to} → ${redirects.get(to)}` })));
issue("redirect-broken", "Redirects to a missing page", "A redirect whose destination does not exist", "error",
  [...redirects].filter(([, to]) => !resolves(finalTarget(to))).map(([from, to]) => ({ url: from, detail: `→ ${to}` })));
issue("canonical-redirect", "Canonical points to a redirect or missing page", "The page's canonical URL redirects somewhere else or does not exist", "error",
  indexable.filter((p) => { const c = p.canonical && localPath(p.canonical); return c && (redirects.has(c) || !resolves(c)); })
    .map((p) => ({ url: p.url, detail: p.canonical })));

const groups = (key) => {
  const by = new Map();
  for (const p of indexable) { const k = key(p); if (k) by.set(k, [...(by.get(k) || []), p.url]); }
  return [...by].filter(([, urls]) => urls.length > 1).sort((a, b) => b[1].length - a[1].length);
};
const dupTitles = groups((p) => p.title);
const dupDescs = groups((p) => p.description);
issue("duplicate-titles", "Duplicate title tags", "Several pages share the same <title>", "warning",
  dupTitles.flatMap(([title, urls]) => urls.map((url) => ({ url, detail: title }))));
issue("thin-pages", "Thin pages", "Fewer than 200 words in the page's main content", "warning",
  indexable.filter((p) => p.words < 200).sort((a, b) => a.words - b.words).map((p) => ({ url: p.url, detail: `${p.words} words` })));
issue("meta-description", "Missing or short meta description", "No meta description, or under 70 characters", "warning",
  indexable.filter((p) => !p.description || p.description.length < 70).map((p) => ({ url: p.url, detail: p.description ? `${p.description.length} characters` : "none" })));
issue("orphan-pages", "Orphan pages", "No internal link reaches them; only the sitemap does", "warning",
  indexable.filter((p) => p.url !== "/" && !inbound.get(p.url)).map((p) => ({ url: p.url, detail: "" })));
issue("h1", "Missing or several H1 headings", "A page should have exactly one H1", "warning",
  indexable.filter((p) => p.h1 !== 1).map((p) => ({ url: p.url, detail: `${p.h1} H1` })));
issue("structured-data", "Structured data that does not parse", "A JSON-LD block that is not valid JSON", "warning",
  [...pages.values()].filter((p) => p.ldError).map((p) => ({ url: p.url, detail: "" })));
issue("duplicate-descriptions", "Duplicate meta descriptions", "Several pages share the same meta description", "notice",
  dupDescs.flatMap(([desc, urls]) => urls.map((url) => ({ url, detail: desc.slice(0, 120) }))));
issue("long-titles", "Title tag over 60 characters", "Search results cut it off", "notice",
  indexable.filter((p) => (p.title || "").length > 60).map((p) => ({ url: p.url, detail: `${p.title.length} characters` })));
issue("img-alt", "Images without alt text", "Screen readers and image search get nothing", "notice",
  [...pages.values()].filter((p) => p.imgNoAlt).sort((a, b) => b.imgNoAlt - a.imgNoAlt).map((p) => ({ url: p.url, detail: `${p.imgNoAlt} image${p.imgNoAlt > 1 ? "s" : ""}` })));
issue("one-inbound-link", "Pages with only one internal link to them", "Hard for crawlers and readers to reach", "notice",
  indexable.filter((p) => p.url !== "/" && inbound.get(p.url) === 1).map((p) => ({ url: p.url, detail: "" })));
issue("noindex", "Pages marked noindex", "Left out of search results on purpose; check none should be in", "notice",
  [...pages.values()].filter((p) => p.noindex).map((p) => ({ url: p.url, detail: "" })));

// ── summary, compared with the last crawl ────────────────────────────────────
fs.mkdirSync(OUT, { recursive: true });
const indexFile = join(OUT, "index.jsonl");
const previous = fs.existsSync(indexFile) ? fs.readFileSync(indexFile, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).at(-1) : null;
const sum = (sev) => issues.filter((i) => i.severity === sev).reduce((s, i) => s + i.count, 0);
const pagesWith = (sev) => new Set(issues.filter((i) => i.severity === sev).flatMap((i) => i.pages.map((p) => p.url))).size;
const total = pages.size;
const health = Math.max(0, Math.min(100, Math.round(100 - (100 * pagesWith("error")) / total - (30 * pagesWith("warning")) / total)));
const at = new Date().toISOString();
const summary = {
  at, pages: total, redirects: redirects.size, health, errors: sum("error"), warnings: sum("warning"), notices: sum("notice"),
  counts: Object.fromEntries(issues.map((i) => [i.id, i.count])), seconds: Math.round((Date.now() - started) / 1000),
};
for (const i of issues) i.change = previous?.counts?.[i.id] === undefined ? null : i.count - previous.counts[i.id];
const report = {
  ...summary, previous: previous ? { at: previous.at, pages: previous.pages, health: previous.health, errors: previous.errors, warnings: previous.warnings, notices: previous.notices } : null,
  issues, duplicateTitles: dupTitles.slice(0, 500).map(([title, urls]) => ({ title, count: urls.length, urls: urls.slice(0, 10) })),
};
const file = join(OUT, `${at.replace(/[:.]/g, "-")}.json`);
fs.writeFileSync(file, JSON.stringify(report));
fs.appendFileSync(indexFile, JSON.stringify(summary) + "\n");
console.log(`health ${health} · ${summary.errors} errors, ${summary.warnings} warnings, ${summary.notices} notices over ${total} pages (${summary.seconds}s)`);
for (const i of issues) console.log(`  ${i.severity.padEnd(7)} ${String(i.count).padStart(6)}  ${i.name}`);
console.log(`saved ${relative(ROOT, file)}`);
