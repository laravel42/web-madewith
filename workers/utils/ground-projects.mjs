#!/usr/bin/env bun
/**
 * Check project pages against their repository's README and correct the claims it does not support.
 *
 * For each repo: the grounding check (seo.mjs groundingCheck, on the Neon AI Gateway's grader)
 * lists the fabrications in the page's title tag, meta description, summary and About text; when
 * there are any, the fix writer (LM Studio's model by default) corrects exactly those from the
 * README, and the corrected text is checked again. It is saved (edit_content.py, kept across
 * publishes) only when the check finds no fabrication; otherwise the page keeps its text and is
 * listed for a person to look at. Up to --passes corrections per page.
 *
 * --refit-meta only rewrites meta descriptions under 140 characters (cut short by a trim) from the page's
 * own summary and About text, checked against the README before saving.
 *
 * Usage:
 *   bun workers/utils/ground-projects.mjs --repos owner/a,owner/b [--file list.txt] [--dry-run] [--passes 2] [--check-only]
 */
import fs from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { SCORE_MODEL, correctProject, envValue, groundingCheck, writeMetaDescription } from "../../src/admin/api/seo.mjs";

const ROOT = join(import.meta.dir, "..", "..");
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const flag = (n) => args.includes(n);
const DRY = flag("--dry-run"), CHECK_ONLY = flag("--check-only"), REFIT_META = flag("--refit-meta");
const PASSES = Number(opt("--passes", "2"));
const PY = fs.existsSync(join(ROOT, "workers", ".venv", "bin", "python")) ? join(ROOT, "workers", ".venv", "bin", "python") : "python3";

const repos = [...(opt("--repos", "") || "").split(","), ...(opt("--file") ? fs.readFileSync(opt("--file"), "utf8").split("\n") : [])]
  .map((s) => s.trim()).filter(Boolean);
if (!repos.length) { console.error("give --repos owner/a,owner/b or --file list.txt"); process.exit(2); }

const base = envValue(ROOT, "NEON_AI_GATEWAY_BASE_URL"), token = envValue(ROOT, "NEON_AI_GATEWAY_TOKEN");
if (!base || !token) { console.error("needs NEON_AI_GATEWAY_BASE_URL and NEON_AI_GATEWAY_TOKEN in .env"); process.exit(2); }
const GW = { endpoint: `${base.replace(/\/$/, "")}/v1`, token, model: SCORE_MODEL };

// The page as the site shows it: the gallery record (overrides are applied to it on save and publish).
function record(repo) {
  for (const f of fs.readdirSync(join(ROOT, "src", "data")).filter((x) => x.endsWith(".json"))) {
    let d; try { d = JSON.parse(fs.readFileSync(join(ROOT, "src", "data", f), "utf8")); } catch { continue; }
    const p = (d.projects || []).find((x) => x.fullName?.toLowerCase() === repo.toLowerCase());
    if (p) return p;
  }
  return null;
}
const pageText = (c) => `Title: ${c.seoTitle || ""}\nMeta description: ${c.seoDescription || ""}\nSummary: ${c.desc || ""}\n\n${c.descriptionMd || ""}`;
const LOG = join(ROOT, "workers", "logs", "seo", "ground-projects.jsonl");
fs.mkdirSync(join(ROOT, "workers", "logs", "seo"), { recursive: true });
const log = (e) => fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), ...e }) + "\n");

const stats = { clean: 0, fixed: 0, held: 0, failed: 0 };
for (const repo of repos) {
  const say = (m) => console.log(`${new Date().toTimeString().slice(0, 8)} ${repo}: ${m}`);
  try {
    const p = record(repo);
    if (!p) throw new Error("not in the galleries");
    let cur = { desc: p.desc || "", descriptionMd: p.descriptionMd || "", seoTitle: p.seoTitle || "", seoDescription: p.seoDescription || "" };
    if (REFIT_META) {
      if (!cur.seoDescription || cur.seoDescription.length >= 140) { say(`meta description ${cur.seoDescription.length || "not set"}: left as it is`); continue; }
      const meta = await writeMetaDescription(ROOT, repo, cur);
      const mg = await groundingCheck(ROOT, repo, `Meta description: ${meta}`, GW);
      if (mg.fabrications.length || meta.length < 120) { stats.held++; log({ repo, result: "meta-held", meta, fabrications: mg.fabrications }); say(`kept the old meta: "${meta}" (${meta.length}) ${mg.fabrications.map((i) => i.claim).join("; ")}`); continue; }
      say(`meta (${cur.seoDescription.length} -> ${meta.length}): ${meta}`);
      if (DRY) { stats.fixed++; continue; }
      const r = spawnSync(PY, [join(ROOT, "workers", "admin", "edit_content.py"), "project"],
        { input: JSON.stringify({ repo: p.fullName, seoDescription: meta, _source: "ground-projects: refit meta description" }), encoding: "utf8" });
      if (r.status !== 0) throw new Error(`save failed: ${(r.stderr || r.stdout).trim().split("\n").at(-1)}`);
      stats.fixed++; log({ repo, result: "meta-saved", seoDescription: meta }); continue;
    }
    let g = await groundingCheck(ROOT, repo, pageText(cur), GW);
    say(`${g.fabrications.length} unsupported claims`);
    if (!g.fabrications.length) { stats.clean++; log({ repo, result: "clean" }); continue; }
    for (const i of g.fabrications) say(`  ✗ "${i.claim}"`);
    if (CHECK_ONLY) { stats.held++; log({ repo, result: "flagged", fabrications: g.fabrications }); continue; }
    let next = null;
    for (let pass = 1; pass <= PASSES && g.fabrications.length; pass++) {
      const c = await correctProject(ROOT, repo, cur, g.fabrications);
      next = { desc: c.summary, descriptionMd: c.about, seoTitle: c.title, seoDescription: c.metaDescription };
      g = await groundingCheck(ROOT, repo, pageText(next), GW);
      say(`pass ${pass} (${c.model}): ${g.fabrications.length} unsupported claims left`);
      for (const i of g.fabrications) say(`  ✗ "${i.claim}"`);
      cur = next;
    }
    if (g.fabrications.length) { stats.held++; log({ repo, result: "held", fabrications: g.fabrications }); say("kept the old text: still unsupported claims"); continue; }
    if (DRY) { stats.fixed++; log({ repo, result: "would-save", ...next }); say(`clean (dry run, not saved)\n    title: ${next.seoTitle}\n    meta:  ${next.seoDescription}`); continue; }
    const r = spawnSync(PY, [join(ROOT, "workers", "admin", "edit_content.py"), "project"],
      { input: JSON.stringify({ repo: p.fullName, ...next, _source: "ground-projects: README-checked correction" }), encoding: "utf8" });
    if (r.status !== 0) throw new Error(`save failed: ${(r.stderr || r.stdout).trim().split("\n").at(-1)}`);
    stats.fixed++; log({ repo, result: "saved", ...next });
    say(`✓ saved: ${r.stdout.trim()}`);
  } catch (err) {
    stats.failed++; log({ repo, result: "error", error: err.message }); say(`! ${err.message}`);
  }
}
console.log(`Done: ${stats.clean} already grounded, ${stats.fixed} corrected${DRY ? " (dry run)" : ""}, ${stats.held} held for review, ${stats.failed} failed. Log: ${LOG}`);
process.exit(0);
