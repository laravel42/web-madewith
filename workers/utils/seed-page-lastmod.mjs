// One-off: rebuild src/config/page-lastmod.json from git history, so pages whose
// About text was rewritten get the date that text was committed, and pages that
// have not changed since the baseline keep an older date.
// usage: bun workers/utils/seed-page-lastmod.mjs <baseline-commit> [<commit> ...]
//   commits oldest first; the working tree is the final state.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { pageFingerprint, writeLastmod } from "../../src/lib/page-lastmod.mjs";

const root = new URL("../../", import.meta.url);
const commits = process.argv.slice(2);
if (!commits.length) throw new Error("give the baseline commit, then later commits, oldest first");
const slugs = JSON.parse(fs.readFileSync(new URL("src/config/domain-catalog.json", root), "utf8")).map((d) => d.slug);
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 30 });

function snapshot(read) {
  const out = new Map();
  for (const slug of slugs) {
    let data;
    try { data = JSON.parse(read(`src/data/${slug}.json`)); } catch { continue; }
    for (const p of data.projects ?? []) out.set(`${slug}|${(p.fullName || "").toLowerCase()}`, { p, slug });
  }
  return out;
}

const history = commits.map((c) => ({
  date: new Date(git("show", "-s", "--format=%cI", c).trim()).toISOString(),
  snap: snapshot((f) => git("show", `${c}:${f}`)),
}));
const current = snapshot((f) => fs.readFileSync(new URL(f, root), "utf8"));
const now = new Date().toISOString();
const baseline = history[0];

const lastmod = new Map();
const tally = { baseline: 0, changed: 0, new: 0 };
for (const [key, { p, slug }] of current) {
  const fp = pageFingerprint(p);
  // walk back while the fingerprint matches; the oldest match in that run is when this text arrived
  let since = null;
  for (let i = history.length - 1; i >= 0; i--) {
    const old = history[i].snap.get(key);
    if (!old || pageFingerprint(old.p) !== fp) break;
    since = i;
  }
  let date;
  if (since === 0) {
    const added = Date.parse(p.addedAt || "");
    date = Number.isNaN(added) ? baseline.date : new Date(Math.min(added, Date.parse(baseline.date))).toISOString();
    tally.baseline++;
  } else if (since !== null) {
    date = history[since].date;
    tally.changed++;
  } else {
    date = now;
    tally.new++;
  }
  lastmod.set(`/${slug}/project/${p.slug}/`, [fp, date]);
}
writeLastmod(lastmod);
console.log(`${lastmod.size} pages: ${tally.baseline} unchanged since ${commits[0]}, ${tally.changed} changed in the commits given, ${tally.new} only in the working tree`);
