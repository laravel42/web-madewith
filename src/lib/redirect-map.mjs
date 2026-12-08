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
  const redirectsFile = new URL("src/data/redirects.json", root);
  if (fs.existsSync(redirectsFile)) {
    for (const [from, e] of Object.entries(JSON.parse(fs.readFileSync(redirectsFile, "utf8")))) {
      const path = from.endsWith("/") ? from : `${from}/`;
      if (!livePaths.has(path) && e.to && e.to !== from && e.to !== path) map.set(path, e.to);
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
  return map;
}
