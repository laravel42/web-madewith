import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import fs from "node:fs";
import { Readable } from "node:stream";
import { multiGalleryRepos } from "./src/lib/repo-galleries.mjs";
import { buildRedirectMap } from "./src/lib/redirect-map.mjs";
import { pageFingerprint, readLastmod, writeLastmod } from "./src/lib/page-lastmod.mjs";
import { readLedger } from "./src/lib/content-ledger.mjs";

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
// Project pages: the date their content last changed (src/lib/page-lastmod.mjs),
// not the repo's last push, which moves without the page changing.
const storedLastmod = readLastmod();
const projectLastmod = new Map();
const buildTime = new Date().toISOString();
let lastmodChanged = false;
const duplicatePaths = new Set();
for (const g of galleries) {
  for (const p of g.projects) {
    const path = `/${g.slug}/project/${p.slug}/`;
    const fp = pageFingerprint(p);
    const stored = storedLastmod.get(path);
    if (stored?.[0] === fp) projectLastmod.set(path, stored);
    else {
      projectLastmod.set(path, [fp, buildTime]);
      lastmodChanged = true;
    }
    const entry = multi.get((p.fullName || "").toLowerCase());
    if (entry && entry.primary !== g.slug) duplicatePaths.add(path);
  }
}
if (projectLastmod.size !== storedLastmod.size) lastmodChanged = true;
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

// Vite's server.proxy never sees /api/*: Astro 7 unshifts its own middlewares
// to the front of the stack, and its trailing-slash guard 404s "/api/chat"
// (trailingSlash: "always") before anything else runs. This forwarder is put
// in front of all of them, after Astro has added its own (a "post" hook's
// returned callback runs last), and streams the response so the chat's
// Server-Sent Events arrive token by token.
const isApiPath = (url = "") => apiProxyPaths.some((p) => url === p || url.startsWith(`${p}/`) || url.startsWith(`${p}?`));
function devApiProxy() {
  return {
    name: "madewith-dev-api-proxy",
    apply: "serve",
    configureServer: {
      order: "post",
      handler(server) {
        const forward = async (req, res, next) => {
          if (!isApiPath(req.url)) return next();
          try {
            const target = new URL(apiServerUrl);
            const headers = { ...req.headers };
            for (const h of ["host", "connection", "accept-encoding", "content-length"]) delete headers[h];
            if (headers.origin) headers.origin = target.origin;
            if (headers.referer) headers.referer = target.origin + "/";
            const hasBody = !["GET", "HEAD"].includes(req.method || "GET");
            const upstream = await fetch(new URL(req.url, target), {
              method: req.method,
              headers,
              body: hasBody ? Readable.toWeb(req) : undefined,
              duplex: hasBody ? "half" : undefined,
              redirect: "manual",
            });
            res.statusCode = upstream.status;
            upstream.headers.forEach((value, key) => {
              if (!["content-encoding", "content-length", "transfer-encoding", "connection"].includes(key)) res.setHeader(key, value);
            });
            if (upstream.body) for await (const chunk of upstream.body) res.write(chunk);
            res.end();
          } catch (err) {
            server.config.logger.error(`dev API proxy: ${req.method} ${req.url} -> ${apiServerUrl} failed: ${err}`);
            if (!res.headersSent) res.statusCode = 502;
            res.end();
          }
        };
        // Astro's own post hook may add its guards after ours runs; claiming the
        // front of the stack once the server is listening puts this one last
        // to be unshifted, i.e. first to run.
        const claimFront = () => {
          const stack = server.middlewares.stack;
          const i = stack.findIndex((m) => m.handle === forward);
          if (i > 0) stack.splice(i, 1);
          if (i !== 0) stack.unshift({ route: "", handle: forward });
        };
        return () => {
          claimFront();
          server.httpServer?.once("listening", claimFront);
          setTimeout(claimFront, 0);
        };
      },
    },
  };
}

// Old addresses that redirect (moved projects, removed author pages) are
// rendered by src/pages/[...redirect].astro from src/lib/redirect-map.mjs, as
// one route; here they're only kept out of the sitemap.
const redirectPaths = new Set(buildRedirectMap(new URL("./", import.meta.url), galleries, multi).keys());

// One /sitemap.xml for search engines (robots.txt points at it). @astrojs/sitemap
// writes sitemap-index.xml + sitemap-N.xml chunks; while everything fits in one
// chunk (under its 45,000-URL limit, below the protocol's 50,000), that chunk
// is copied to sitemap.xml. The index stays for anything that still reads it.
function singleSitemap() {
  return {
    name: "single-sitemap",
    hooks: {
      "astro:build:done": ({ dir, logger }) => {
        if (lastmodChanged) {
          writeLastmod(projectLastmod);
          logger.info("src/config/page-lastmod.json updated");
        }
        const index = new URL("sitemap-index.xml", dir);
        if (!fs.existsSync(index)) return;
        const chunks = [...fs.readFileSync(index, "utf8").matchAll(/<loc>[^<]*\/(sitemap-\d+\.xml)<\/loc>/g)].map((m) => m[1]);
        if (chunks.length !== 1) {
          logger.warn(`sitemap has ${chunks.length} chunks: /sitemap.xml not written, use /sitemap-index.xml`);
          return;
        }
        // Removed blog/video pages are redirect pages now (src/lib/content-ledger.mjs);
        // only the build knows which, so drop them from the sitemap here.
        const chunk = new URL(chunks[0], dir);
        const redirected = new Set(
          [...readLedger(new URL("./", import.meta.url)).keys()].filter((path) => {
            try {
              return fs.readFileSync(new URL(`.${path}index.html`, dir), "utf8").includes('http-equiv="refresh"');
            } catch {
              return false;
            }
          }),
        );
        if (redirected.size) {
          const xml = fs.readFileSync(chunk, "utf8").replace(/<url>.*?<\/url>/gs, (block) => {
            const loc = block.match(/<loc>([^<]*)<\/loc>/)?.[1];
            return loc && redirected.has(new URL(loc).pathname) ? "" : block;
          });
          fs.writeFileSync(chunk, xml);
          logger.info(`${redirected.size} removed blog/video pages redirect and are left out of the sitemap`);
        }
        fs.copyFileSync(chunk, new URL("sitemap.xml", dir));
        const urls = (fs.readFileSync(new URL("sitemap.xml", dir), "utf8").match(/<loc>/g) || []).length;
        logger.info(`sitemap.xml written (${urls} URLs)`);
      },
    },
  };
}

export default defineConfig({
  site: "https://madewithwhat.net",
  integrations: [
    sitemap({
      // Keep the index clean: no admin UI, no thin utility pages (newsletter /
      // submit / llm), and no generated OG image endpoints.
      filter: (page) =>
        !/^\/admin(\/|$)/.test(new URL(page).pathname) &&
        !/\/(newsletter|submit|llm)\/?$/.test(page) &&
        !/\/og\.png$/.test(page) &&
        !/^\/[^/]+\/cards\/$/.test(new URL(page).pathname) &&
        // Paginated gallery lists (/<gallery>/page/2/): crawlable and linked,
        // but every project they list is already in the sitemap on its own.
        !/^\/[^/]+\/page\/\d+\/$/.test(new URL(page).pathname) &&
        !duplicatePaths.has(new URL(page).pathname) &&
        !redirectPaths.has(new URL(page).pathname) &&
        !new URL(page).pathname.startsWith("/author/"),
      serialize(item) {
        const path = new URL(item.url).pathname;
        const gallery = path.split("/")[1];
        const lastmod = projectLastmod.get(path)?.[1] ?? (galleryLastmod.has(gallery) ? galleryLastmod.get(gallery) : undefined);
        const iso = validDate(lastmod);
        if (iso) item.lastmod = iso;
        return item;
      },
    }),
    singleSitemap(),
  ],
  trailingSlash: "always",
  // Render pages 8 at a time instead of one by one (the default); the build
  // spends almost all its time rendering ~46k static pages.
  build: { format: "directory", concurrency: 8 },
  devToolbar: { enabled: false },
  vite: {
    // Astro dev doesn't serve the API; devApiProxy forwards those paths.
    plugins: [devApiProxy(), tailwindcss()],
  },
});
