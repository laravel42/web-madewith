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

// Author pages in the sitemap only for maintainers with 3+ projects: a one- or
// two-project author page repeats project cards that have their own pages, and
// listing all ~27,800 made them 40% of the sitemap (SEO audit, 2026-12-04).
// Every author page stays live and linked from its projects.
const MIN_AUTHOR_PROJECTS = 3;
const authorRepos = new Map();
for (const g of galleries) {
  for (const p of g.projects) {
    const login = (p.author || "").toLowerCase();
    if (!login) continue;
    if (!authorRepos.has(login)) authorRepos.set(login, new Set());
    authorRepos.get(login).add((p.fullName || "").toLowerCase());
  }
}
const sitemapAuthors = new Set(
  [...authorRepos].filter(([, repos]) => repos.size >= MIN_AUTHOR_PROJECTS).map(([login]) => `/author/${encodeURIComponent(login)}/`),
);

export default defineConfig({
  site: "https://madewithwhat.net",
  redirects: movedRedirects,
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
        (!new URL(page).pathname.startsWith("/author/") || sitemapAuthors.has(new URL(page).pathname)),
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
