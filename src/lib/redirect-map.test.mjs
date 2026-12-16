// node --test src/lib/redirect-map.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { flattenChains, liveProjectPages } from "./redirect-map.mjs";

test("a chain of redirects points straight at its end", () => {
  // /suitecrm/… moved to /alpine/…, which later left the Alpine gallery (2026-12-15).
  const m = flattenChains(new Map([["/a/", "/b/"], ["/b/", "/c/"], ["/c/", "/react/project/x/"]]));
  assert.equal(m.get("/a/"), "/react/project/x/");
  assert.equal(m.get("/b/"), "/react/project/x/");
});

test("a redirect loop is dropped rather than followed forever", () => {
  const m = flattenChains(new Map([["/a/", "/b/"], ["/b/", "/a/"]]));
  assert.equal(m.has("/a/") && m.has("/b/"), false);
});

test("a repo's live page is its primary gallery's copy", () => {
  const galleries = [
    { slug: "express", projects: [{ fullName: "vercel/next.js", slug: "next-js" }] },
    { slug: "react", projects: [{ fullName: "vercel/next.js", slug: "next-js" }, { fullName: "a/b", slug: "b" }] },
  ];
  const multi = new Map([["vercel/next.js", { primary: "react", galleries: ["express", "react"] }]]);
  const live = liveProjectPages(galleries, multi);
  assert.equal(live.get("vercel/next.js"), "/react/project/next-js/");
  assert.equal(live.get("a/b"), "/react/project/b/");
});

test("a removed repo's old page gets no redirect (404, not a soft 404 to its gallery)", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-"));
  fs.mkdirSync(path.join(dir, "src/data"), { recursive: true });
  fs.mkdirSync(path.join(dir, "src/config"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src/data/redirects.json"), JSON.stringify({
    "/express/project/next-js/": { repo: "vercel/next.js", to: "/express/" },
    "/svelte/project/ai--manus/": { repo: "spam/ai--manus", to: "/svelte/" },
  }));
  const { buildRedirectMap } = await import("./redirect-map.mjs");
  const galleries = [{ slug: "react", projects: [{ fullName: "vercel/next.js", slug: "next-js", author: "vercel" }] }];
  const m = buildRedirectMap(new URL(`file://${dir}/`), galleries, new Map());
  assert.equal(m.get("/express/project/next-js/"), "/react/project/next-js/");
  assert.equal(m.has("/svelte/project/ai--manus/"), false);
});
