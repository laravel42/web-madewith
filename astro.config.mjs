import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import fs from "node:fs";
import { Readable } from "node:stream";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import net from "node:net";
import { multiGalleryRepos } from "./src/lib/repo-galleries.mjs";
import { buildRedirectMap } from "./src/lib/redirect-map.mjs";
import { pageFingerprint, readLastmod, writeLastmod } from "./src/lib/page-lastmod.mjs";
import { readLedger } from "./src/lib/content-ledger.mjs";

// Sitemap data straight from the published catalogs: lastmod per page, and the
// non-canonical copies of repos listed in several galleries (their pages point
// a canonical link at the primary gallery, so they stay out of the sitemap).
const fileURLToPathSafe = (url) => decodeURIComponent(url.pathname);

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
// A gallery (and its category pages) changed when one of its projects last did, not at every
// nightly scrape: scrapedAt moves even when nothing on the page is different.
for (const g of galleries) {
  const latest = g.projects.map((p) => projectLastmod.get(`/${g.slug}/project/${p.slug}/`)?.[1]).filter(Boolean).sort().at(-1);
  if (latest) galleryLastmod.set(g.slug, latest);
}
const validDate = (v) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : undefined);
// Video pages: the date their generated text (summary, transcription, chapters) last changed,
// from the transcript file's last commit. The YouTube id is the last 11 characters of the slug.
// Pages whose text came later than Google's first crawl need the date to be recrawled.
const videoLastmod = new Map();
{
  const log = spawnSync("git", ["log", "--name-only", "--format=@%cI", "--", "src/data/transcripts"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  let date = "";
  for (const line of (log.stdout || "").split("\n")) {
    if (line.startsWith("@")) date = line.slice(1);
    else if (line.endsWith(".json")) {
      const id = line.split("/").pop().slice(0, -5);
      if (!videoLastmod.has(id)) videoLastmod.set(id, date);
    }
  }
}
const videoLastmodFor = (path) => {
  const m = path.match(/^\/video\/[^/]+\/$/);
  return m ? videoLastmod.get(path.slice(0, -1).slice(-11)) : undefined;
};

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
            if (req.url.startsWith("/admin/api/")) {
              // The admin's API calls need a signed-in admin, like every /admin page.
              const gate = await import("./src/admin/api/auth-gate.mjs");
              if (!gate.adminSession(req, fileURLToPathSafe(new URL("./", import.meta.url)))) {
                res.statusCode = 401;
                res.setHeader("content-type", "application/json");
                return res.end(JSON.stringify({ error: "Sign in to the admin first." }));
              }
            }
            const target = new URL(apiServerUrl);
            const headers = { ...req.headers };
            // Dev admin: the API server devAdmin started trusts this one-time token.
            if (devAdminToken && req.url.startsWith("/admin/api/")) headers.authorization = `Bearer ${devAdminToken}`;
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

// The admin panel exists only under `astro dev`: its routes are injected here
// for the dev server and never for a build, so no admin page, data or action can
// reach the deployed site. Old pages live in src/pages/_admin (the underscore
// keeps them out of normal routing); the dev tools in src/admin/pages and their
// actions in src/admin/api/dev-actions.mjs (devAdminApi, a dev-server middleware).
// The old admin pages read and write through the local API server (server/,
// port 8787, which needs Redis on 6379). Under `astro dev` this starts Redis
// (podman container "madewith-redis") and the API server when they are not
// running, with a random ADMIN_TOKEN that lives only in memory for this dev
// session; devApiProxy adds it to /admin/api calls, so no login is needed.
let devAdminToken = "";
let devApiChild = null;
const portOpen = (port) =>
  new Promise((resolve) => {
    const sock = net.connect(port, "127.0.0.1");
    sock.once("connect", () => { sock.destroy(); resolve(true); });
    sock.once("error", () => resolve(false));
  });

function devAdmin() {
  return {
    name: "dev-admin",
    hooks: {
      "astro:server:setup": async ({ logger }) => {
        const note = (m) => fs.appendFileSync(new URL("./workers/logs/dev-admin.log", import.meta.url), `${new Date().toISOString()} ${m}\n`);
        note("dev server started");
        if (!(await portOpen(6379))) {
          const started = spawnSync("podman", ["start", "madewith-redis"], { stdio: "ignore" }).status === 0;
          if (!started) {
            const run = spawnSync("podman", ["run", "-d", "--name", "madewith-redis", "-p", "127.0.0.1:6379:6379", "docker.io/library/redis:7-alpine"], { encoding: "utf8" });
            note(`redis: podman run exited ${run.status} ${run.error ?? ""} ${(run.stderr || "").trim().slice(0, 300)}`);
          } else note("redis: started the existing madewith-redis container");
        }
        // An API server a previous dev session started (its pid file says so) is stopped and
        // replaced: only one this session starts knows the token the proxy sends.
        const pidFile = new URL("./workers/logs/dev-api-server.pid", import.meta.url);
        if (await portOpen(8787)) {
          const pid = Number(fs.existsSync(pidFile) ? fs.readFileSync(pidFile, "utf8") : 0);
          let ours = false;
          try { ours = pid > 0 && fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("src/server.ts"); } catch { /* not running */ }
          if (ours) {
            process.kill(pid);
            for (let i = 0; i < 50 && (await portOpen(8787)); i++) await new Promise((r) => setTimeout(r, 100));
            note(`api server: stopped the previous session's server (pid ${pid})`);
          }
          if (await portOpen(8787)) {
            logger.info("admin: an API server is already running on :8787; stop it so dev can start one it can authorise");
            return;
          }
        }
        devAdminToken = randomBytes(24).toString("hex");
        const apiLog = fs.openSync(new URL("./workers/logs/dev-api-server.log", import.meta.url), "a");
        devApiChild = spawn("./node_modules/.bin/tsx", ["src/server.ts"], {
          cwd: fileURLToPathSafe(new URL("./server/", import.meta.url)),
          env: { ...process.env, ADMIN_TOKEN: devAdminToken },
          stdio: ["ignore", apiLog, apiLog],
        });
        if (devApiChild.pid) fs.writeFileSync(pidFile, String(devApiChild.pid));
        devApiChild.on("error", (err) => note(`api server: spawn failed ${err}`));
        devApiChild.on("exit", (code) => { note(`api server: exited ${code}`); if (code) logger.warn(`admin: API server exited (${code})`); });
        note("api server: spawned");
        logger.info("admin: started the API server on :8787 for /admin/ (dev only)");
      },
      "astro:server:done": () => {
        devApiChild?.kill();
        devApiChild = null;
      },
      "astro:config:setup": ({ command, injectRoute, logger }) => {
        if (command !== "dev") return;
        const routes = {
          "/admin": "src/admin/pages/dashboard.astro",
          "/admin/jobs": "src/admin/pages/jobs.astro",
          "/admin/nightly": "src/admin/pages/nightly.astro",
          "/admin/projects": "src/admin/pages/projects.astro",
          "/admin/videos": "src/admin/pages/videos.astro",
          "/admin/blog": "src/admin/pages/blog.astro",
          "/admin/redirects": "src/admin/pages/redirects.astro",
          "/admin/seo": "src/admin/pages/seo.astro",
          "/admin/competitors": "src/admin/pages/competitors.astro",
          "/admin/search-console": "src/admin/pages/search-console.astro",
          "/admin/search-console/callback": "src/admin/pages/gsc-callback.astro",
          "/admin/site-audit": "src/admin/pages/site-audit.astro",
          "/admin/settings": "src/admin/pages/settings.astro",
          "/admin/logs": "src/admin/pages/logs.astro",
          "/admin/logs/jobs": "src/admin/pages/job-runs.astro",
          "/admin/edit": "src/admin/pages/edit.astro",
          "/admin/login": "src/admin/pages/login.astro",
          // Older pages that talk to the local API server (server/, :8787).
          "/admin/domains": "src/pages/_admin/domains/index.astro",
          "/admin/domains/[slug]": "src/pages/_admin/domains/[slug].astro",
          "/admin/submissions": "src/pages/_admin/submissions.astro",
          "/admin/newsletter": "src/pages/_admin/newsletter.astro",
          "/admin/settings/api": "src/pages/_admin/settings.astro",
        };
        for (const [pattern, entrypoint] of Object.entries(routes)) injectRoute({ pattern, entrypoint: `./${entrypoint}` });
        logger.info("admin panel available at /admin/ (dev only)");
      },
    },
  };
}

// Saving in the admin writes the gallery data (src/data/*.json) and the content and config
// files, and Vite answered each write with a full reload of every open page, the editor
// included. Pages render on request under `astro dev`, so a manual refresh still shows the
// new data; the reload is skipped (the changed modules are still invalidated).
function quietDataReloads() {
  const quiet = /[\\/]src[\\/](data|config|content)[\\/]/;
  return {
    name: "madewith-quiet-data-reloads",
    apply: "serve",
    enforce: "pre",
    handleHotUpdate({ file, modules, server }) {
      if (!quiet.test(file)) return;
      for (const m of modules) server.moduleGraph.invalidateModule(m);
      return [];
    },
    // A NEW or deleted file under those folders (a job saving a gallery's first settings file,
    // a new article) reaches the pages through import.meta.glob, and Astro answers it with a bare
    // {type: "full-reload"} (no file named) that handleHotUpdate never sees. Drop such a reload
    // when the file event just before it was in those folders; code and page edits still reload.
    configureServer(server) {
      let last = { quiet: false, at: 0 };
      server.watcher.on("all", (_event, file) => { last = { quiet: quiet.test(file), at: Date.now() }; });
      const channels = new Set([server.ws, server.environments?.client?.hot].filter(Boolean));
      for (const channel of channels) {
        const send = channel.send.bind(channel);
        channel.send = (payload, ...rest) => {
          if (payload?.type === "full-reload") {
            const named = String(payload.triggeredBy || payload.path || "");
            if (named ? quiet.test(named) : last.quiet && Date.now() - last.at < 2000) return;
          }
          return send(payload, ...rest);
        };
      }
    },
  };
}

// The admin panel's actions (/admin/dev-api/*): a dev-server middleware placed at
// the front of the stack like devApiProxy, so Astro's routing never sees it.
function devAdminApi() {
  return {
    name: "madewith-dev-admin-api",
    apply: "serve",
    configureServer: {
      order: "post",
      handler(server) {
        const root = fileURLToPathSafe(new URL("./", import.meta.url));
        const handle = async (req, res, next) => {
          const path = (req.url || "").split("?")[0];
          // Every /admin route needs a signed-in admin (Neon Auth + ADMIN_EMAILS,
          // src/admin/api/auth-gate.mjs); /admin/api/* is checked in devApiProxy.
          if ((path !== "/admin" && !path.startsWith("/admin/")) || path.startsWith("/admin/api/")) return next();
          try {
            const gate = await import("./src/admin/api/auth-gate.mjs");
            if (await gate.handleSession(req, res, root)) return;
            if (path === "/admin/login" || path === "/admin/login/") return next();
            if (!gate.adminSession(req, root)) {
              const page = req.method === "GET" && (req.headers.accept || "").includes("text/html") && !path.startsWith("/admin/dev-api/");
              if (page) {
                res.statusCode = 302;
                res.setHeader("Location", `/admin/login/?next=${encodeURIComponent(req.url)}`);
              } else {
                res.statusCode = 401;
                res.setHeader("content-type", "application/json");
                res.write(JSON.stringify({ error: "Sign in to the admin first." }));
              }
              return res.end();
            }
            if (!path.startsWith("/admin/dev-api/")) return next();
            // Through Vite, not import(): Vite reloads dev-actions.mjs and what it imports
            // (seo.mjs, gsc-oauth.mjs, ...) when they change, so edits need no dev-server restart.
            const { handleDevAdmin } = await server.ssrLoadModule("/src/admin/api/dev-actions.mjs");
            await handleDevAdmin(req, res, root);
          } catch (err) {
            server.config.logger.error(`dev admin API: ${req.method} ${req.url} failed: ${err}`);
            if (!res.headersSent) res.statusCode = 500;
            res.end();
          }
        };
        const claimFront = () => {
          const stack = server.middlewares.stack;
          const i = stack.findIndex((m) => m.handle === handle);
          if (i > 0) stack.splice(i, 1);
          if (i !== 0) stack.unshift({ route: "", handle });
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
        // Removed blog/video pages are redirect pages now (src/lib/content-ledger.mjs);
        // only the build knows which, so drop them from the sitemap here.
        const redirected = new Set(
          [...readLedger(new URL("./", import.meta.url)).keys()].filter((path) => {
            try {
              return fs.readFileSync(new URL(`.${path}index.html`, dir), "utf8").includes('http-equiv="refresh"');
            } catch {
              return false;
            }
          }),
        );
        let urls = 0;
        for (const name of chunks) {
          const chunk = new URL(name, dir);
          let xml = fs.readFileSync(chunk, "utf8");
          if (redirected.size) {
            xml = xml.replace(/<url>.*?<\/url>/gs, (block) => {
              const loc = block.match(/<loc>([^<]*)<\/loc>/)?.[1];
              return loc && redirected.has(new URL(loc).pathname) ? "" : block;
            });
            fs.writeFileSync(chunk, xml);
          }
          urls += (xml.match(/<loc>/g) || []).length;
        }
        if (redirected.size) logger.info(`${redirected.size} removed blog/video pages redirect and are left out of the sitemap`);
        // robots.txt names /sitemap.xml: the one chunk while everything fits in it, else the
        // index of the chunks (a sitemap index is valid at that address too), so a catalog that
        // outgrows 45,000 URLs keeps being submitted instead of silently dropping out.
        fs.copyFileSync(chunks.length === 1 ? new URL(chunks[0], dir) : index, new URL("sitemap.xml", dir));
        logger.info(`sitemap.xml written (${urls} URLs${chunks.length === 1 ? "" : `, an index of ${chunks.length} files`})`);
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
        // Utility pages only (/llm/, /<gallery>/newsletter/), not a project slugged "llm".
        !/^\/(?:[^/]+\/)?(newsletter|submit|llm)\/?$/.test(new URL(page).pathname) &&
        !/\/og\.png$/.test(page) &&
        !/^\/[^/]+\/cards\/$/.test(new URL(page).pathname) &&
        // Paginated gallery lists (/<gallery>/page/2/): crawlable and linked,
        // but every project they list is already in the sitemap on its own.
        !/^\/[^/]+\/page\/\d+\/$/.test(new URL(page).pathname) &&
        !duplicatePaths.has(new URL(page).pathname) &&
        !redirectPaths.has(new URL(page).pathname) &&
        !new URL(page).pathname.startsWith("/author/") &&
        // An HTML list of feed links, not content for search.
        new URL(page).pathname !== "/blog/rss/",
      serialize(item) {
        const path = new URL(item.url).pathname;
        const gallery = path.split("/")[1];
        const lastmod = projectLastmod.get(path)?.[1] ?? videoLastmodFor(path) ?? (galleryLastmod.has(gallery) ? galleryLastmod.get(gallery) : undefined);
        const iso = validDate(lastmod);
        if (iso) item.lastmod = iso;
        return item;
      },
    }),
    singleSitemap(),
    devAdmin(),
  ],
  trailingSlash: "always",
  // Render pages 8 at a time instead of one by one (the default); the build
  // spends almost all its time rendering ~46k static pages.
  build: { format: "directory", concurrency: 8 },
  devToolbar: { enabled: false },
  vite: {
    // Astro dev doesn't serve the API; devApiProxy forwards those paths.
    plugins: [quietDataReloads(), devApiProxy(), devAdminApi(), tailwindcss()],
  },
});
