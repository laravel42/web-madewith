// Every old address that now redirects, as one map: path → destination.
//
// These used to be Astro `redirects` entries in astro.config.mjs, ~29,700 of
// them (27,805 removed author pages + project pages that moved gallery). Astro
// treats each entry as its own route, and after rendering it loops over every
// route for every generated path (core/build/generate.js), which took many
// minutes at the end of each build. src/pages/[...redirect].astro renders the
// same redirect pages from this map as a single route instead.
import fs from "node:fs";
import { multiGalleryRepos } from "./repo-galleries.mjs";

/** Published galleries, read from src/config + src/data under `root` (a file: URL ending in "/"). */
export function loadGalleries(root) {
  return JSON.parse(fs.readFileSync(new URL("src/config/domain-catalog.json", root), "utf8"))
    .map((d) => {
      const file = new URL(`src/data/${d.slug}.json`, root);
      if (!fs.existsSync(file)) return null;
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      return { slug: d.slug, techName: d.techName, scrapedAt: data.scrapedAt, projects: data.projects ?? [] };
    })
    .filter(Boolean);
}

/**
 * Map of "/old/path/" → destination path.
 *  - Project pages that moved gallery (workers/utils/redirect-moved.mjs writes
 *    src/data/redirects.json), unless the old address is a live page again.
 *  - Author pages, removed after the SEO audit (2026-12-04): a one-project
 *    maintainer goes to that project's page (its canonical gallery), anyone
 *    else to the gallery holding most of their projects, filtered to them.
 */
export function buildRedirectMap(root, galleries = loadGalleries(root), multi = multiGalleryRepos(galleries)) {
  const map = new Map();

  const livePaths = new Set(galleries.flatMap((g) => g.projects.map((p) => `/${g.slug}/project/${p.slug}/`)));
  const live = liveProjectPages(galleries, multi);
  const redirectsFile = new URL("src/data/redirects.json", root);
  if (fs.existsSync(redirectsFile)) {
    for (const [from, e] of Object.entries(JSON.parse(fs.readFileSync(redirectsFile, "utf8")))) {
      const path = from.endsWith("/") ? from : `${from}/`;
      if (livePaths.has(path)) continue;
      // The repository's own page wherever it is live now (its canonical gallery): a project that
      // left one gallery, or moved twice, still lands on itself rather than on a gallery listing
      // that does not contain it (which search engines read as a soft 404).
      const liveTo = e.repo ? live.get(String(e.repo).toLowerCase()) : undefined;
      // A project page whose repo is on no gallery any more (deleted on GitHub, hidden as spam,
      // rejected from its only gallery) gets no redirect: the old URL answers 404 (CloudFront
      // serves the 404 page) instead of a redirect to an unrelated listing, which search engines
      // treat as a soft 404. The entry stays in redirects.json, so the URL redirects again if
      // the repo returns.
      if (!liveTo && e.repo && /\/project\//.test(path)) continue;
      const to = liveTo || e.to;
      if (to && to !== from && to !== path) map.set(path, to);
    }
  }

  // Redirects added by hand in the dev control panel (workers/admin/content_actions.py).
  const manualFile = new URL("src/config/manual-redirects.json", root);
  if (fs.existsSync(manualFile)) {
    for (const [from, to] of Object.entries(JSON.parse(fs.readFileSync(manualFile, "utf8")))) {
      if (from !== to && !livePaths.has(from)) map.set(from, to);
    }
  }

  const authorRepos = new Map(); // login → Map(repo → [{gallery, path}])
  for (const g of galleries) {
    for (const p of g.projects) {
      const login = (p.author || "").toLowerCase();
      const repo = (p.fullName || "").toLowerCase();
      if (!login || !repo) continue;
      if (!authorRepos.has(login)) authorRepos.set(login, new Map());
      const repos = authorRepos.get(login);
      if (!repos.has(repo)) repos.set(repo, []);
      repos.get(repo).push({ gallery: g.slug, path: `/${g.slug}/project/${p.slug}/` });
    }
  }
  for (const [login, repos] of authorRepos) {
    let to;
    if (repos.size === 1) {
      const [[repo, pages]] = [...repos];
      const primary = multi.get(repo)?.primary;
      to = (primary && pages.find((x) => x.gallery === primary)?.path) || pages[0].path;
    } else {
      const count = new Map();
      for (const pages of repos.values()) for (const x of pages) count.set(x.gallery, (count.get(x.gallery) ?? 0) + 1);
      const top = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
      to = `/${top}/?author=${encodeURIComponent(login)}`;
    }
    map.set(`/author/${encodeURIComponent(login)}/`, to);
  }
  return flattenChains(map);
}

/** fullName (lowercased) → the path of its canonical live page. */
export function liveProjectPages(galleries, multi = multiGalleryRepos(galleries)) {
  const pages = new Map();
  for (const g of galleries) {
    for (const p of g.projects) {
      const repo = (p.fullName || "").toLowerCase();
      if (!repo) continue;
      const path = `/${g.slug}/project/${p.slug}/`;
      const primary = multi.get(repo)?.primary;
      if (!pages.has(repo) || primary === g.slug) pages.set(repo, path);
    }
  }
  return pages;
}

/** Every redirect pointed straight at its final destination: a → b → c becomes a → c (and b → c). */
export function flattenChains(map) {
  for (const [from, to] of map) {
    let dest = to;
    const seen = new Set([from]);
    while (map.has(dest) && !seen.has(dest)) {
      seen.add(dest);
      dest = map.get(dest);
    }
    if (seen.has(dest)) map.delete(from); // a loop: leave the page out rather than redirect forever
    else if (dest !== to) map.set(from, dest);
  }
  return map;
}
