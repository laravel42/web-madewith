import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import fs from "node:fs";
import { multiGalleryRepos } from "./src/lib/repo-galleries.mjs";

// Sitemap data straight from the published catalogs: lastmod per page, and the
// non-canonical copies of repos listed in several galleries (their pages point
// a canonical link at the primary gallery, so they stay out of the sitemap).
const galleries = JSON.parse(fs.readFileSync(new URL("./src/config/domain-catalog.json", import.meta.url), "utf8"))
  .map((d) => {
    const file = new URL(`./src/data/${d.slug}.json`, import.meta.url);
    if (!fs.existsSync(file)) return null;
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    return { slug: d.slug, techName: d.techName, scrapedAt: data.scrapedAt, projects: data.projects ?? [] };
  })
  .filter(Boolean);
const multi = multiGalleryRepos(galleries);
const galleryLastmod = new Map(galleries.map((g) => [g.slug, g.scrapedAt]));
const projectLastmod = new Map();
const duplicatePaths = new Set();
for (const g of galleries) {
  for (const p of g.projects) {
    const path = `/${g.slug}/project/${p.slug}/`;
    projectLastmod.set(path, p.pushedAt || p.addedAt || g.scrapedAt);
    const entry = multi.get((p.fullName || "").toLowerCase());
    if (entry && entry.primary !== g.slug) duplicatePaths.add(path);
  }
}
const validDate = (v) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : undefined);

// The catalog is a network of per-technology showcase galleries, all served from
// madewithwhat.net under /<slug>/ from this one build.
// Local dev proxies the API paths to the Node app (server/). In production
// nginx does the same reverse-proxy in front of the built static site.
const apiServerUrl = process.env.API_SERVER_URL || "http://127.0.0.1:8787";
// /api covers chat + the form endpoints (/api/newsletter, /api/submit). The
// bare /newsletter and /submit paths are NOT proxied: they are static pages,
// and prefix-proxying them shadowed those pages in dev (and collided with the
// static directories behind nginx in production).
const apiProxyPaths = ["/admin/api", "/api", "/data", "/config"];

// Project pages that moved gallery (workers/utils/redirect-moved.mjs): each old
// address becomes a small redirect page, unless it is a live page again.
const livePaths = new Set(galleries.flatMap((g) => g.projects.map((p) => `/${g.slug}/project/${p.slug}/`)));
const redirectsFile = new URL("./src/data/redirects.json", import.meta.url);
const movedRedirects = fs.existsSync(redirectsFile)
  ? Object.fromEntries(
      Object.entries(JSON.parse(fs.readFileSync(redirectsFile, "utf8")))
        .filter(([from, e]) => !livePaths.has(from) && e.to && e.to !== from)
        .map(([from, e]) => [from.replace(/\/$/, ""), { status: 301, destination: e.to }]),
    )
  : {};
const redirectPaths = new Set(Object.keys(movedRedirects).map((k) => `${k}/`));

// Author pages were removed (SEO audit, 2026-12-04: ~27,800 pages, median 27
// words, 40% of the sitemap). Every old /author/<login>/ address redirects: a
// one-project maintainer to that project's page (its canonical gallery), anyone
// else to the gallery holding most of their projects, filtered to them.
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
const authorRedirects = {};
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
  authorRedirects[`/author/${encodeURIComponent(login)}`] = { status: 301, destination: to };
}

export default defineConfig({
  site: "https://madewithwhat.net",
  redirects: { ...movedRedirects, ...authorRedirects },
  integrations: [
    sitemap({
      // Keep the index clean: no admin UI, no thin utility pages (newsletter /
      // submit / llm), and no generated OG image endpoints.
      filter: (page) =>
        !/^\/admin(\/|$)/.test(new URL(page).pathname) &&
        !/\/(newsletter|submit|llm)\/?$/.test(page) &&
        !/\/og\.png$/.test(page) &&
        !/^\/[^/]+\/cards\/$/.test(new URL(page).pathname) &&
        !duplicatePaths.has(new URL(page).pathname) &&
        !redirectPaths.has(new URL(page).pathname) &&
        !new URL(page).pathname.startsWith("/author/"),
      serialize(item) {
        const path = new URL(item.url).pathname;
        const gallery = path.split("/")[1];
        const lastmod = projectLastmod.get(path) ?? (galleryLastmod.has(gallery) ? galleryLastmod.get(gallery) : undefined);
        const iso = validDate(lastmod);
        if (iso) item.lastmod = iso;
        return item;
      },
    }),
  ],
  trailingSlash: "always",
  build: { format: "directory" },
  devToolbar: { enabled: false },
  vite: {
    plugins: [tailwindcss()],
    server: {
      // Astro dev doesn't serve the API; proxy those paths to the Node app.
      proxy: Object.fromEntries(
        apiProxyPaths.map((p) => [
          p,
          { target: apiServerUrl, changeOrigin: true, timeout: 300_000, proxyTimeout: 300_000 },
        ]),
      ),
    },
  },
});
