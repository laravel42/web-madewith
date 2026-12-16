// Server side of the dev-only control panel, served at /admin/dev-api/<action>
// by a Vite dev-server middleware (devAdminApi in astro.config.mjs). The
// production build never includes it.
//
// Every call must come from the dev server's own pages: the host must be
// localhost and the request must carry the x-admin-dev header (a cross-site page
// cannot add a custom header without a CORS preflight, which this never answers).
import { execFile, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import { join } from "node:path";
import { chosenName, leadDescription, leadTitle } from "../../lib/seo-text.ts";
import { listLlmLog, llmLogDays, readLlmCall } from "./llm-trace.mjs";
import { authUrl, disconnect as gscDisconnect, finishSignIn, listSites as gscSites, oauthStatus, redirectUri, saveClient as gscSaveClient, saveSite as gscSaveSite } from "./gsc-oauth.mjs";
import { envValue, findIdeas, fixProject, llmModel, fixTechnology, pageTitleTag, readScore, readSeo, refreshSeo, scoreContent, scoreIndex, scoreKey, scoreOf, seoBalance } from "./seo.mjs";

const SLUG = /^[a-z0-9][a-z0-9-]{0,180}$/;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SITE_PATH = /^\/[a-z0-9][a-z0-9/._-]*\/$/;

// ── jobs ────────────────────────────────────────────────────────────────────
// Every long task runs as its own systemd user unit (it survives a dev-server
// restart) with its output in workers/logs/jobs/<unit>.log.
const PY = "workers/.venv/bin/python";
export const JOBS = {
  "add-projects": { label: "Find, describe and publish new projects", group: "Projects", cmd: "bun run add:projects" },
  "publish-projects": { label: "Publish projects (Postgres → galleries)", group: "Projects", cmd: "bun run pipeline projects:publish" },
  // Resumable: each run checks the next 1,000 not checked yet, likeliest-wrong first.
  "score-pages": { label: "Score SEO of articles and projects with 500+ stars", group: "Site", cmd: "bun workers/utils/score-pages.mjs --min-stars 500", confirm: "Score about 7,900 pages with Gemini on the Neon AI Gateway? About $65 in Neon AI credits and two hours. Pages already scored and unchanged are skipped." },
  // workers/utils/fix-pages.mjs: resumable (projects tried before are skipped), lowest score first;
  // a rewrite is saved only when Gemini grades it higher than the page's current score.
  "fix-seo": { label: "Rewrite project SEO: 500+ star projects below 70", group: "Site",
    cmd: "bun workers/utils/fix-pages.mjs --writer kiro --model claude-sonnet-5 --below 70 --grader neon --no-regrade --retry-held --order score --max-credits 7000 --workers 8",
    confirm: "Rewrite every project with 500+ stars scoring below 70 with Sonnet 5 on the Kiro CLI, graded by Gemini on the Neon AI Gateway? About 0.3 Kiro credits a project; stops at 7,000 credits. A rewrite is saved only when it scores higher." },
  // workers/utils/fix-articles.mjs: blog articles below 80, from their SEO review; resumable.
  "fix-articles": { label: "Rewrite article SEO: blog articles below 80", group: "Site",
    cmd: "bun workers/utils/fix-articles.mjs --below 80 --workers 3 --max-credits 500",
    confirm: "Rewrite every blog article scoring below 80 with Sonnet 5 on the Kiro CLI, graded on Neon? About 1.3 Kiro credits an article. A rewrite is saved only when it scores higher and keeps every image, link and fact." },
  // workers/utils/site-audit.mjs: reads every page of dist/ (offline, ~30 s); the Site audit page shows the latest run.
  "site-audit": { label: "Site audit: check every page of the built site", group: "Site", cmd: "bun workers/utils/site-audit.mjs" },
  "fix-seo-local": { label: "Fix SEO with LM Studio: every scored project below 80", group: "Site", cmd: "bun workers/utils/fix-pages.mjs --writer lmstudio --min-stars 0 --rescore --below 80 --workers 2",
    confirm: "Rewrite every scored project page below 80 with the LM Studio model chosen in Settings (free, local), graded by Gemini 3.8 Flash (Cursor plan)? Pages scored under older rules are graded again first and rewritten only if still below 80. A rewrite is saved only when it scores higher. LM Studio must be running." },
  // workers/utils/fix-technologies.mjs: resumable; galleries with footer text scoring 80+ are skipped.
  "fill-technologies": { label: "Fill technology pages with AI: title, meta, hero and footer text", group: "Site", cmd: "bun workers/utils/fix-technologies.mjs --below 80 --workers 2",
    confirm: "Write the title tag, meta description, hero copy and footer text of every technology gallery that has no footer text or scores below 80, with Claude Opus 5.5 (Claude plan) and Gemini 3.8 Flash grading (Cursor plan)? About a minute per gallery, two at a time. A rewrite is saved only when it scores higher (or, with no footer yet, no lower)." },
  // workers/quality: content quality pipelines per content type (stages: bun run quality list).
  "quality-projects": { label: "Quality: projects pipeline", group: "Quality", cmd: "bun run quality run projects --apply",
    confirm: "Moderate and gallery-check new projects with Claude Sonnet, refresh new licenses from GitHub, then fix text claims, texts and links in project texts and gallery copy?" },
  "quality-articles": { label: "Quality: articles pipeline", group: "Quality", cmd: "bun run quality run articles --apply",
    confirm: "Repair and fix internal links in every blog article (drafts included), then report?" },
  "quality-videos": { label: "Quality: videos pipeline", group: "Quality", cmd: "bun run quality run videos --apply",
    confirm: "Repair and fix internal links in every video summary and transcription, then report?" },
  "quality-fix": { label: "Quality: fixes without model calls, all content", group: "Quality", cmd: "bun run quality run fix --apply",
    confirm: "Correct license claims, repair texts and fix internal links across projects, articles and videos?" },
  "quality-licenses": { label: "Quality: refresh every license from GitHub", group: "Quality", cmd: "bun run quality run projects.licenses --refresh all --apply",
    confirm: "Look up every project's license on GitHub (about 25 minutes, free) and correct the gallery files and text claims?" },
  "quality-identity": { label: "Quality: GitHub ids and renamed duplicates", group: "Quality", cmd: "bun run quality run projects.identity --apply",
    confirm: "Store real GitHub ids for repos that lack one and merge repos published under an old and a current name?" },
  "quality-report": { label: "Quality: reports for projects, articles and videos", group: "Quality", cmd: "bun run seo:quality" },
  "quality-crawl": { label: "Quality: check the build (pre-deploy gate)", group: "Quality", cmd: "bun run seo:crawl" },
  "check-categories": { label: "Check project categories with AI (next 1,000)", group: "Projects", cmd: `${PY} workers/projects/category_check.py --limit 1000` },
  "videos-scrape": { label: "Find new videos", group: "Videos", cmd: "bun run pipeline videos:scrape" },
  "videos-publish": { label: "Transcribe, summarise and publish videos", group: "Videos", cmd: "bun run pipeline videos:publish" },
  "fix-summaries": { label: "Rewrite malformed video summaries", group: "Videos", cmd: `${PY} workers/videos/summaries.py --fix` },
  "resummarize": { label: "Rewrite one video's summary", group: "Videos", cmd: `${PY} workers/videos/summaries.py --fix --`, param: "video" },
  "retranscribe": { label: "Re-enrich one video (chapters, summary)", group: "Videos", cmd: `${PY} workers/videos/enrich_transcripts.py --force --video-id`, param: "video" },
  "gsc-ideas": { label: "Refresh Search Console article ideas", group: "Blog", cmd: `${PY} workers/posts/gsc_queries.py` },
  "write-article": { label: "Write an article", group: "Blog", cmd: `${PY} workers/posts/write_article.py`, param: "brief" },
  "review-drafts": { label: "Check every draft (advice only)", group: "Blog", cmd: `${PY} workers/posts/review.py` },
  "publish-due": { label: "Publish scheduled articles that are due", group: "Blog", cmd: `${PY} workers/posts/publish_due.py` },
  build: { label: "Production build", group: "Site", cmd: "bun run build" },
  deploy: { label: "Deploy dist/ to production", group: "Site", cmd: "bun run deploy:s3 --delete", confirm: "Upload the current dist/ to madewithwhat.net and delete stale files?" },
  "build-deploy": { label: "Build, then deploy to production", group: "Site", cmd: "bun run build && bun run seo:crawl && bun run deploy:s3 --delete", confirm: "Build the site and deploy it to madewithwhat.net?" },
  nightly: { label: "Full nightly run (no deploy)", group: "Nightly", cmd: "NIGHTLY_DEPLOY=0 workers/nightly.sh" },
  "nightly-deploy": { label: "Full nightly run, then deploy", group: "Nightly", cmd: "NIGHTLY_DEPLOY=1 workers/nightly.sh", confirm: "Start a full nightly run that ends by deploying to madewithwhat.net?" },
};

/** Claude Code models the article writer offers (workers/posts/write_article.py MODELS). */
export const WRITER_MODELS = { "claude-fable-5-2": "Fable 5.2", "claude-opus-5-5": "Opus 5.5", "claude-sonnet-5-5": "Sonnet 5.5" };

const jobsDir = (root) => join(root, "workers", "logs", "jobs");

function startJob(root, id, param) {
  const job = JOBS[id];
  if (!job) throw new Error("unknown job");
  let arg = "";
  let briefText = "";
  if (job.param === "video") {
    if (!VIDEO_ID.test(param || "")) throw new Error("a video id is required");
    arg = ` ${param}`;
  } else if (job.param === "brief") {
    // The admin's "Write an article": the editor's brief and model (workers/posts/write_article.py).
    const model = String(param?.model || "");
    const brief = String(param?.brief || "").trim();
    if (!WRITER_MODELS[model]) throw new Error("pick one of the writer models");
    if (brief.length < 10 || brief.length > 8000) throw new Error("the brief must be 10 to 8,000 characters");
    briefText = brief;
    arg = ` --model ${model} --brief-file '__BRIEF__'`;
  } else if (job.param === "count") {
    const n = Number(param || 3);
    if (!Number.isInteger(n) || n < 1 || n > 10) throw new Error("count must be 1-10");
    arg = ` ${n}`;
  }
  const unit = `madewith-job-${id}-${Date.now()}`;
  fs.mkdirSync(jobsDir(root), { recursive: true });
  const log = join(jobsDir(root), `${unit}.log`);
  if (briefText) {
    const briefFile = join(jobsDir(root), `${unit}.brief.md`);
    fs.writeFileSync(briefFile, briefText);
    arg = arg.replace("__BRIEF__", briefFile);
  }
  const command = `${job.cmd}${arg}`;
  fs.writeFileSync(log, `$ ${command}\n`);
  fs.appendFileSync(join(jobsDir(root), "index.jsonl"),
    JSON.stringify({ unit, job: id, label: job.label, command, started: new Date().toISOString() }) + "\n");
  const child = spawn("systemd-run", [
    "--user", `--unit=${unit}`, `--working-directory=${root}`,
    `--setenv=PATH=${os.homedir()}/.bun/bin:${os.homedir()}/.local/bin:/usr/local/bin:/usr/bin:/bin`,
    "--setenv=PYTHONUNBUFFERED=1", "--setenv=NODE_OPTIONS=--max-old-space-size=12288",
    "bash", "-lc", `(${command}) >> '${log}' 2>&1; echo "[job finished: exit $?]" >> '${log}'`,
  ], { cwd: root, detached: true, stdio: "ignore" });
  child.unref();
  return { unit, label: job.label };
}

/** Which of these systemd user units are still running. A job's log ends with "[job finished:
 *  exit N]" only when its shell gets to write it: a job stopped (systemctl stop), killed or cut
 *  short by a reboot never does, so the log alone would show it as running forever. One
 *  systemctl call for all of them. */
function unitsRunning(units) {
  const running = new Set();
  if (!units.length) return running;
  try {
    const out = execFileSync("systemctl", ["--user", "show", "-p", "Id", "-p", "ActiveState", ...units.map((u) => `${u}.service`)], { encoding: "utf8", timeout: 5000 });
    for (const block of out.split("\n\n")) {
      const id = block.match(/^Id=(.+?)\.service$/m)?.[1];
      const state = block.match(/^ActiveState=(.+)$/m)?.[1];
      if (id && ["active", "activating", "deactivating", "reloading"].includes(state)) running.add(id);
    }
  } catch {
    // systemd unreachable: trust the logs, as before.
    for (const u of units) running.add(u);
  }
  return running;
}

/** What a running job's log says about its progress: the last "■ N/M ..." line the SEO and
 *  scoring jobs print, with its counts, and the last line of output. */
function jobProgress(tail) {
  const lines = tail.split("\n").map((l) => l.trim()).filter(Boolean);
  const last = lines.at(-1) || "";
  const mark = [...lines].reverse().find((l) => /■ \d+\/\d+/.test(l) || /… \d+\/\d+ scored/.test(l));
  if (!mark) return { lastLine: last.slice(0, 240) };
  const [, done, total] = mark.match(/(\d+)\/(\d+)/);
  const num = (re) => Number(mark.match(re)?.[1] ?? NaN);
  const out = { done: Number(done), total: Number(total), lastLine: last.slice(0, 240) };
  for (const [k, re] of [["saved", /(\d+) saved/], ["held", /(\d+) held back/], ["notBetter", /(\d+) not better/], ["failed", /(\d+) failed/], ["minutesLeft", /~?(\d+) min left|ETA (\d+) min/]]) {
    const v = k === "minutesLeft" ? Number(mark.match(re)?.[1] ?? mark.match(re)?.[2] ?? NaN) : num(re);
    if (!Number.isNaN(v)) out[k] = v;
  }
  const credits = mark.match(/([\d.]+) Kiro credits/);
  if (credits) out.credits = Number(credits[1]);
  return out;
}

export function listJobs(root, limit = 30) {
  const index = join(jobsDir(root), "index.jsonl");
  if (!fs.existsSync(index)) return [];
  const jobs = fs.readFileSync(index, "utf8").split("\n").filter(Boolean).slice(-limit).reverse().map((line) => {
    const j = JSON.parse(line);
    const log = join(jobsDir(root), `${j.unit}.log`);
    const exists = fs.existsSync(log);
    const tail = exists ? fs.readFileSync(log, "utf8").slice(-400) : "";
    const m = tail.match(/\[job finished: exit (\d+)\]\s*$/);
    // When the log last changed: the end of a finished run, so how long it took.
    const ended = exists ? fs.statSync(log).mtimeMs : null;
    return { ...j, state: m ? (m[1] === "0" ? "ok" : "failed") : "running", exit: m ? Number(m[1]) : null, ended };
  });
  // No "finished" line: running only if systemd says so; otherwise it was stopped or killed.
  const running = unitsRunning(jobs.filter((j) => j.state === "running").map((j) => j.unit));
  for (const j of jobs) {
    if (j.state === "running" && !running.has(j.unit)) j.state = "stopped";
    if (j.state === "running") {
      // Progress for the Jobs page's "Running now" card, from the end of the log.
      const log = join(jobsDir(root), `${j.unit}.log`);
      const size = fs.statSync(log).size;
      const fd = fs.openSync(log, "r");
      const buf = Buffer.alloc(Math.min(size, 6000));
      fs.readSync(fd, buf, 0, buf.length, size - buf.length);
      fs.closeSync(fd);
      j.progress = jobProgress(buf.toString("utf8"));
    }
  }
  return jobs;
}

/** Stop a job gently: SIGTERM to the job's own worker processes (bun, node, python), not to the
 *  model CLIs they run, so a job that handles it (the SEO jobs) finishes the pages in flight and
 *  exits normally; anything still running after 20 minutes is stopped by systemd. */
function stopJob(unit) {
  if (!/^madewith-job-[a-z-]+-\d+$/.test(unit)) throw new Error("bad job");
  if (!unitsRunning([unit]).has(unit)) throw new Error("that job is not running");
  const cg = execFileSync("systemctl", ["--user", "show", "-p", "ControlGroup", "--value", `${unit}.service`], { encoding: "utf8" }).trim();
  const procs = cg ? fs.readFileSync(`/sys/fs/cgroup${cg}/cgroup.procs`, "utf8").split("\n").filter(Boolean).map(Number) : [];
  const workers = procs.filter((pid) => {
    try { return /^(bun|node|python3?|python3\.\d+)$/.test(fs.readFileSync(`/proc/${pid}/comm`, "utf8").trim()); } catch { return false; }
  });
  if (!workers.length) {
    execFileSync("systemctl", ["--user", "stop", `${unit}.service`]);
    return "stopped";
  }
  for (const pid of workers) { try { process.kill(pid, "SIGTERM"); } catch { /* gone */ } }
  execFile("systemd-run", ["--user", "--on-active=20min", "systemctl", "--user", "stop", `${unit}.service`], () => {});
  return "stopping after the work in flight";
}

/** What a deploy would publish: when dist/ was built and what has changed since. */
async function deployInfo(root) {
  const index = join(root, "dist", "index.html");
  const builtAt = fs.existsSync(index) ? fs.statSync(index).mtime.toISOString() : null;
  const git = (args) => new Promise((resolve) => execFile("git", args, { cwd: root }, (err, out) => resolve(err ? "" : out)));
  const commitsSince = builtAt ? Number((await git(["rev-list", "--count", `--since=${builtAt}`, "HEAD"])).trim() || 0) : null;
  const uncommitted = (await git(["status", "--porcelain"])).split("\n").filter(Boolean).length;
  const lastDeploy = listJobs(root, 200).find((j) => ["deploy", "build-deploy", "nightly-deploy"].includes(j.job) && j.state === "ok") ?? null;
  return { builtAt, commitsSince, uncommitted, lastDeploy: lastDeploy && { started: lastDeploy.started, label: lastDeploy.label } };
}

function jobLog(root, unit, offset) {
  if (!/^madewith-job-[a-z-]+-\d+$/.test(unit)) throw new Error("bad job");
  const log = join(jobsDir(root), `${unit}.log`);
  if (!fs.existsSync(log)) throw new Error("no such job");
  const buf = fs.readFileSync(log);
  const start = Math.max(0, Math.min(offset || 0, buf.length));
  const text = buf.subarray(start).toString("utf8");
  const finished = /\[job finished: exit \d+\]\s*$/.test(buf.toString("utf8").slice(-200));
  // A stopped or killed job never writes its "finished" line: done once systemd has let it go.
  return { text, offset: buf.length, done: finished || !unitsRunning([unit]).has(unit) };
}

// ── cron ────────────────────────────────────────────────────────────────────
function crontab() {
  return new Promise((resolve) => execFile("crontab", ["-l"], (err, out) => resolve(err ? "" : out)));
}

async function setCron(paused) {
  const tab = await crontab();
  const lines = tab.split("\n");
  const i = lines.findIndex((l) => l.includes("workers/nightly.sh"));
  if (i < 0) throw new Error("no nightly.sh line in crontab");
  const bare = lines[i].replace(/^#\s*(PAUSED\s+)?/, "");
  lines[i] = paused ? `# PAUSED ${bare}` : bare;
  await new Promise((resolve, reject) => {
    const p = spawn("crontab", ["-"], { stdio: ["pipe", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(err || `crontab exited ${code}`))));
    p.stdin.end(lines.join("\n").replace(/\n*$/, "\n"));
  });
  return `nightly cron ${paused ? "paused" : "active"}: ${lines[i]}`;
}

// ── services ────────────────────────────────────────────────────────────────
const portOpen = (port) =>
  new Promise((resolve) => {
    const s = net.connect(port, "127.0.0.1");
    s.setTimeout(800);
    s.once("connect", () => { s.destroy(); resolve(true); });
    s.once("error", () => resolve(false));
    s.once("timeout", () => { s.destroy(); resolve(false); });
  });
const which = (bin) => new Promise((resolve) => execFile("which", [bin], (err, out) => resolve(err ? "" : out.trim())));

async function services() {
  const out = [];
  try {
    const r = await fetch("http://127.0.0.1:1234/v1/models", { signal: AbortSignal.timeout(1500) });
    const models = ((await r.json()).data || []).map((m) => m.id);
    out.push({ name: "LM Studio", ok: r.ok, detail: `${models.length} model(s): ${models.slice(0, 3).join(", ")}` });
  } catch {
    out.push({ name: "LM Studio", ok: false, detail: "not answering on :1234 (open LM Studio → Developer → Start server)" });
  }
  out.push({ name: "Postgres", ok: await portOpen(5433), detail: "local catalog database, :5433 (bun run db:start)" });
  out.push({ name: "Redis", ok: await portOpen(6379), detail: ":6379, podman container madewith-redis (dev starts it)" });
  out.push({ name: "API server", ok: await portOpen(8787), detail: ":8787, used by Technologies, Submissions, Newsletter" });
  const claude = await which("claude");
  out.push({ name: "Claude Code (Fable writer)", ok: !!claude, detail: claude || "claude CLI not found" });
  const vpn = join(os.homedir(), "vpn-wg");
  const confs = fs.existsSync(vpn) ? fs.readdirSync(vpn).filter((f) => f.endsWith(".conf")).length : 0;
  out.push({ name: "VPN rotation (transcripts)", ok: confs > 0, detail: `${confs} WireGuard config(s) in ~/vpn-wg` });
  return out;
}

// ── settings ────────────────────────────────────────────────────────────────
export const SETTINGS = {
  NIGHTLY_TARGET: { label: "New projects to find per night", type: "int", min: 0, max: 1000 },
  NIGHTLY_PROJECTS: { label: "Cap on new projects published per night (empty = no cap)", type: "int?", min: 0, max: 5000 },
  NIGHTLY_DESCRIBE: { label: "Cap on About texts written per night (empty = all new)", type: "int?", min: 0, max: 5000 },
  NIGHTLY_CRAWL_HOURS: { label: "GitHub crawl time limit (hours)", type: "int", min: 0, max: 12 },
  NIGHTLY_VIDEOS: { label: "Videos to transcribe per night", type: "int", min: 0, max: 500 },
  NIGHTLY_DEPLOY: { label: "Deploy at the end of the night", type: "enum", options: ["1", "0"] },
  NEW_PROJECT_MIN_STARS: { label: "Stars a new project needs (unless it has a website)", type: "int", min: 0, max: 100000 },
};
const confPath = (root) => join(root, "workers", "nightly.conf");

function readSettings(root) {
  const values = {};
  if (fs.existsSync(confPath(root))) {
    for (const line of fs.readFileSync(confPath(root), "utf8").split("\n")) {
      const m = line.match(/^([A-Z_]+)=(.*)$/);
      if (m && SETTINGS[m[1]]) values[m[1]] = m[2];
    }
  }
  return values;
}

function writeSettings(root, input) {
  const values = readSettings(root);
  for (const [key, spec] of Object.entries(SETTINGS)) {
    if (!(key in input)) continue;
    const v = String(input[key]).trim();
    if (spec.type === "enum" && !spec.options.includes(v)) throw new Error(`${spec.label}: one of ${spec.options.join(", ")}`);
    if (spec.type.startsWith("int") && !(spec.type === "int?" && v === "")) {
      const n = Number(v);
      if (!Number.isInteger(n) || n < spec.min || n > spec.max) throw new Error(`${spec.label}: a whole number from ${spec.min} to ${spec.max}`);
    }
    values[key] = v;
  }
  const body = Object.keys(SETTINGS).map((k) => `${k}=${values[k] ?? ""}`).join("\n");
  fs.writeFileSync(confPath(root),
    "# Options for workers/nightly.sh, edited from the dev control panel (Settings).\n" +
    "# An environment variable of the same name still wins for a single run.\n" + body + "\n");
  return "settings saved to workers/nightly.conf; the next nightly run uses them";
}

// ── LLM content generation model (Settings) ─────────────────────────────────
// The LM Studio model every local writer uses: project About texts (discovery_worker.py),
// articles (content_factory.py), video summaries and descriptions, and the SEO fix. Saved as
// LLM_MODEL in .env, which they all read; per-tool variables (FACTORY_MODEL, ENRICH_MODEL,
// DESC_MODEL, SEO_FIX_MODEL) still win when set.
async function llmModels(root) {
  const base = (envValue(root, "LLM_BASE_URL") || "http://localhost:1234/v1").replace(/\/+$/, "");
  const auth = { Authorization: `Bearer ${envValue(root, "LLM_API_KEY") || "lm-studio"}` };
  // LM Studio's own API says what each model is and whether it is loaded; /v1/models only lists ids.
  const rich = await fetch(`${base.replace(/\/v1$/, "")}/api/v0/models`, { headers: auth, signal: AbortSignal.timeout(5000) })
    .then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (rich?.data) return rich.data.filter((m) => m.type === "llm" || m.type === "vlm").map((m) => ({ id: m.id, loaded: m.state === "loaded", vision: m.type === "vlm" }));
  const plain = await fetch(`${base}/models`, { headers: auth, signal: AbortSignal.timeout(5000) }).then((r) => r.json());
  return (plain.data || []).filter((m) => !/embed/i.test(m.id)).map((m) => ({ id: m.id, loaded: null, vision: false }));
}

function saveLlmModel(root, id) {
  const path = join(root, ".env");
  const text = fs.existsSync(path) ? fs.readFileSync(path, "utf8") : "";
  const line = `LLM_MODEL=${id}`;
  fs.writeFileSync(path, /^\s*LLM_MODEL\s*=.*$/m.test(text) ? text.replace(/^\s*LLM_MODEL\s*=.*$/m, line) : `${text.replace(/\n?$/, "\n")}${line}\n`);
}

// ── projects search ─────────────────────────────────────────────────────────
let projectIndex = null;
// The Projects page searches as you type, and this runs on the dev server's only thread, so
// each keystroke must cost almost nothing. What is slow to work out (the 39,000 projects from
// every gallery file, ~0.7 s; their SEO scores and edit dates, ~0.1 s) is kept and checked for
// changes at most every FRESH_MS: a bulk job saving a project every few seconds would otherwise
// rebuild it on nearly every keystroke. A search then only filters and pages the kept rows.
const FRESH_MS = 30_000;
let projectChecked = 0, projectJoined = 0, overridesCache = { mtime: 0, data: {} };
function projects(root, q, gallery, limit, offset = 0, opts = {}) {
  // One row per project, not per gallery entry: a repo listed in several galleries
  // (nrwl/nx is in seven) is one project. Rebuilt when any gallery file changes; the
  // directory's own mtime misses files rewritten in place.
  const now = Date.now();
  let stamp = projectIndex?.stamp;
  let files = projectIndex?.files;
  if (!projectIndex || now - projectChecked > FRESH_MS) {
    projectChecked = now;
    const slugs = JSON.parse(fs.readFileSync(join(root, "src", "config", "domain-catalog.json"), "utf8")).map((d) => d.slug);
    files = slugs.map((slug) => [slug, join(root, "src", "data", `${slug}.json`)]).filter(([, f]) => fs.existsSync(f));
    stamp = files.reduce((m, [, f]) => Math.max(m, fs.statSync(f).mtimeMs), 0) + files.length;
  }
  if (!projectIndex || projectIndex.stamp !== stamp) {
    // When each page last changed for a reader (the sitemap's dates, src/lib/page-lastmod.mjs).
    let lastmod = {};
    try { lastmod = JSON.parse(fs.readFileSync(join(root, "src", "config", "page-lastmod.json"), "utf8")); } catch { /* none yet */ }
    const byRepo = new Map();
    for (const [slug, file] of files) {
      for (const p of JSON.parse(fs.readFileSync(file, "utf8")).projects || []) {
        const key = (p.fullName || "").toLowerCase();
        if (!key) continue;
        let row = byRepo.get(key);
        if (!row) {
          row = { gallery: slug, galleries: [], slug: p.slug, name: p.name, repo: p.fullName, stars: 0, categories: {}, desc: (p.desc || "").slice(0, 140), addedAt: p.addedAt };
          byRepo.set(key, row);
        }
        row.galleries.push(slug);
        row.stars = Math.max(row.stars, Number(p.stars) || 0);
        if (p.category) row.categories[p.category] = (row.categories[p.category] || 0) + 1;
        if (p.addedAt && (!row.addedAt || p.addedAt < row.addedAt)) row.addedAt = p.addedAt;
        const changed = lastmod[`/${slug}/project/${p.slug}/`]?.[1];
        if (changed && (!row.updated || changed > row.updated)) row.updated = changed;
      }
    }
    const rows = [...byRepo.values()].map(({ categories, ...r }) => {
      const ranked = Object.entries(categories).sort((a, b) => b[1] - a[1]).map(([c]) => c);
      // `mixed` lists the other categories when galleries disagree.
      return { ...r, category: ranked[0], ...(ranked.length > 1 ? { mixed: ranked.slice(1) } : {}) };
    });
    // Kept by stars, the default order, so the usual search needs no sort; and the text a search
    // looks in, lower-cased once here rather than on every keystroke.
    rows.sort((a, b) => b.stars - a.stars);
    const hay = rows.map((r) => `${r.repo} ${r.name} ${r.desc}`.toLowerCase());
    projectIndex = { stamp, files, rows, hay };
    projectJoined = 0;
  }
  if (now - projectJoined > FRESH_MS) {
    projectJoined = now;
    // SEO scores (workers/logs/seo/scores, from the editor or the bulk job).
    const scores = scoreIndex(root);
    // Hand edits and AI fixes (editedAt in project-overrides.json) count from the moment they are saved,
    // before a build moves the sitemap's date. The 7 MB file is parsed again only when it changes.
    const file = join(root, "src", "config", "project-overrides.json");
    try {
      const mtime = fs.statSync(file).mtimeMs;
      if (mtime !== overridesCache.mtime) overridesCache = { mtime, data: JSON.parse(fs.readFileSync(file, "utf8")) };
    } catch { /* none */ }
    const overrides = overridesCache.data;
    for (const r of projectIndex.rows) {
      r.seo = scoreOf(scores, "project", r.repo);
      const edited = overrides[r.repo.toLowerCase()]?.editedAt;
      r.updatedAt = edited && (!r.updated || edited > r.updated) ? edited : r.updated || r.addedAt || "";
    }
  }
  const needle = (q || "").trim().toLowerCase();
  const category = opts.category || "";
  const { rows, hay } = projectIndex;
  const hit = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if ((!gallery || r.galleries.includes(gallery)) && (!category || r.category === category) && (!needle || hay[i].includes(needle))) hit.push(r);
  }
  const dir = opts.dir === "asc" ? 1 : -1;
  const key = { name: (r) => r.name.toLowerCase(), gallery: (r) => r.gallery, category: (r) => r.category || "", added: (r) => r.addedAt || "", updated: (r) => r.updatedAt || "", stars: (r) => r.stars, seo: (r) => r.seo ?? -1 }[opts.sort] || ((r) => r.stars);
  // Already in stars order (most first) unless another order is asked for.
  if (!((opts.sort || "stars") === "stars" && dir === -1)) hit.sort((a, b) => {
    // Unscored projects go last whichever way SEO is sorted.
    if (opts.sort === "seo" && (a.seo == null) !== (b.seo == null)) return a.seo == null ? 1 : -1;
    const x = key(a), y = key(b);
    return (x < y ? -1 : x > y ? 1 : 0) * dir || b.stars - a.stars;
  });
  const start = Math.max(0, Math.min(offset, hit.length));
  const out = { total: projectIndex.rows.length, matches: hit.length, offset: start, rows: hit.slice(start, start + limit) };
  if (opts.facets) {
    const counts = {};
    for (const r of projectIndex.rows) if (r.category) counts[r.category] = (counts[r.category] || 0) + 1;
    out.categories = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, n }));
  }
  return out;
}

// ── search (the Ctrl K palette) ─────────────────────────────────────────────
const PAGES = [
  ["Home", "/admin/"], ["Projects", "/admin/projects/"], ["Videos", "/admin/videos/"], ["Articles", "/admin/blog/"],
  ["Pages", "/admin/domains/"], ["SEO", "/admin/seo/"], ["Search Console", "/admin/search-console/"], ["Site audit", "/admin/site-audit/"], ["Competitors", "/admin/competitors/"], ["Jobs", "/admin/jobs/"], ["Logs", "/admin/logs/"], ["Nightly", "/admin/nightly/"], ["Redirects", "/admin/redirects/"],
  ["Submissions", "/admin/submissions/"], ["Newsletter", "/admin/newsletter/"], ["Settings", "/admin/settings/"],
];
let searchIndex = null;
function searchAll(root, q) {
  const needle = (q || "").trim().toLowerCase();
  if (!needle) return { results: PAGES.map(([title, href]) => ({ kind: "Page", title, href })) };
  const stamp = `${fs.statSync(join(root, "src", "data")).mtimeMs}:${fs.statSync(join(root, "src", "content", "blog")).mtimeMs}`;
  if (!searchIndex || searchIndex.stamp !== stamp) {
    const articles = walkMd(join(root, "src", "content", "blog")).map((f) => {
      const front = (fs.readFileSync(f, "utf8").match(/^---\n([\s\S]*?)\n---/) || [, ""])[1];
      return { slug: fieldValue(front, "slug"), title: fieldValue(front, "title"), draft: /^draft: true$/m.test(front) };
    }).filter((a) => a.slug);
    const videos = [];
    const seen = new Set();
    for (const f of fs.readdirSync(join(root, "src", "data", "videos")).filter((n) => n.endsWith(".json"))) {
      const data = JSON.parse(fs.readFileSync(join(root, "src", "data", "videos", f), "utf8"));
      for (const v of data.videos || []) if (!seen.has(v.id)) { seen.add(v.id); videos.push({ id: v.id, title: v.title, gallery: data.slug }); }
    }
    searchIndex = { stamp, articles, videos };
  }
  projects(root, "", "", 0); // fills projectIndex
  const score = (text) => { const t = (text || "").toLowerCase(); return t === needle ? 3 : t.startsWith(needle) ? 2 : t.includes(needle) ? 1 : 0; };
  const top = (rows, toResult, n) => rows.map((r) => [r, toResult(r)]).filter(([, x]) => x.score > 0)
    .sort((a, b) => b[1].score - a[1].score || (b[1].rank || 0) - (a[1].rank || 0)).slice(0, n).map(([, x]) => x);
  const results = [
    ...top(PAGES, ([title, href]) => ({ kind: "Page", title, href, score: score(title) }), 3),
    ...top(Object.entries(JOBS), ([id, j]) => ({ kind: "Job", title: j.label, sub: j.group, href: `/admin/jobs/#job-${id}`, score: Math.max(score(j.label), score(id)) }), 4),
    ...top(searchIndex.articles, (a) => ({ kind: a.draft ? "Draft" : "Article", title: a.title, sub: a.slug, href: `/admin/edit/?type=article&id=${encodeURIComponent(a.slug)}`, score: Math.max(score(a.title), score(a.slug)) }), 6),
    ...top(projectIndex.rows, (r) => ({ kind: "Project", title: r.name, sub: `${r.repo} · ${r.gallery}`, href: `/admin/edit/?type=project&id=${encodeURIComponent(r.repo)}`, score: Math.max(score(r.name), score(r.repo)), rank: r.stars }), 8),
    ...top(searchIndex.videos, (v) => ({ kind: "Video", title: v.title, sub: v.gallery, href: `/admin/edit/?type=video&id=${encodeURIComponent(v.id)}`, score: Math.max(score(v.title), v.id.toLowerCase() === needle ? 3 : 0) }), 6),
  ];
  // one entry per project (a repo listed in several galleries appears once)
  const dedup = new Set();
  return { results: results.filter((r) => (dedup.has(r.href) ? false : dedup.add(r.href))).map(({ score: _s, rank: _r, ...r }) => r) };
}

// ── editing ─────────────────────────────────────────────────────────────────
const ARTICLE_FIELDS = ["title", "description", "excerpt", "category", "primaryTechnology", "secondaryTechnology", "date", "seoTitle", "seoDescription"];
const ARTICLE_ROOTS = ["src/content/blog", "workers/posts/dist/articles", "workers/posts/output/articles"];

function walkMd(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? walkMd(p) : e.name.endsWith(".md") ? [p] : [];
  });
}

/** Every copy of an article: the site's file plus the writer's output copy hydrate-blog would sync back. */
function articleFiles(root, slug) {
  const re = new RegExp(`^slug: "?${slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"?$`, "m");
  return ARTICLE_ROOTS.flatMap((r) => walkMd(join(root, r))).filter((p) => re.test(fs.readFileSync(p, "utf8")));
}

function splitArticle(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) throw new Error("the article has no front matter");
  return { front: m[1], body: m[2] };
}

const fieldValue = (front, key) => {
  const m = front.match(new RegExp(`^${key}: (.*)$`, "m"));
  if (!m) return "";
  try { return JSON.parse(m[1]); } catch { return m[1].replace(/^"|"$/g, ""); }
};

function loadArticle(root, slug) {
  const files = articleFiles(root, slug);
  if (!files.length) throw new Error(`no article with slug ${slug}`);
  const site = files.find((f) => f.includes("/src/content/blog/")) ?? files[0];
  const { front, body } = splitArticle(fs.readFileSync(site, "utf8"));
  return {
    slug, path: site.slice(root.length).replace(/^\/+/, ""), copies: files.length, draft: /^draft: true$/m.test(front),
    updated: fieldValue(front, "updated"), words: body.split(/\s+/).filter(Boolean).length,
    fields: Object.fromEntries(ARTICLE_FIELDS.map((k) => [k, fieldValue(front, k)])), body: body.replace(/^\n/, ""),
  };
}

function setLine(front, key, value, { indent = "", after } = {}) {
  const re = new RegExp(`^${indent}${key}: .*$`, "m");
  const line = `${indent}${key}: ${JSON.stringify(value)}`;
  if (re.test(front)) return value === "" && !indent ? front.replace(new RegExp(`^${key}: .*\n?`, "m"), "") : front.replace(re, line);
  if (value === "" || indent) return front;
  const anchor = after && new RegExp(`^${after}: .*$`, "m").exec(front);
  return anchor ? front.slice(0, anchor.index + anchor[0].length) + `\n${line}` + front.slice(anchor.index + anchor[0].length) : `${front}\n${line}`;
}

export function saveArticle(root, slug, input, body) {
  const fields = {};
  for (const k of ARTICLE_FIELDS) if (k in input) fields[k] = String(input[k] ?? "").trim();
  if (!fields.title) throw new Error("the title cannot be empty");
  if ((fields.description || "").length > 300) throw new Error("the description is over 300 characters");
  if ((fields.seoTitle || "").length > 70) throw new Error("the title tag is over 70 characters");
  if ((fields.seoDescription || "").length > 200) throw new Error("the meta description is over 200 characters");
  if (fields.date && !/^\d{4}-\d{2}-\d{2}$/.test(fields.date)) throw new Error("the date must look like 2026-12-07");
  if (!String(body || "").trim()) throw new Error("the body cannot be empty");
  const files = articleFiles(root, slug);
  if (!files.length) throw new Error(`no article with slug ${slug}`);
  const today = new Date().toISOString().slice(0, 10);
  for (const file of files) {
    let { front } = splitArticle(fs.readFileSync(file, "utf8"));
    for (const [k, v] of Object.entries(fields)) front = setLine(front, k, v, { after: k === "secondaryTechnology" ? "primaryTechnology" : k === "seoTitle" ? "description" : k === "seoDescription" ? "seoTitle" : undefined });
    front = setLine(front, "updated", today, { after: "date" });
    // Open Graph and the JSON-LD headline repeat the title and description.
    front = setLine(front, "title", fields.title, { indent: "  " });
    if (fields.description) front = setLine(front, "description", fields.description, { indent: "  " });
    const ld = front.match(/^jsonLd: (".*")$/m);
    if (ld) {
      try {
        const graph = JSON.parse(JSON.parse(ld[1]));
        for (const node of Array.isArray(graph) ? graph : [graph]) {
          if (node["@type"] === "TechArticle") {
            node.headline = fields.title;
            if (fields.description) node.description = fields.description;
            node.dateModified = today;
          }
        }
        front = front.replace(ld[0], `jsonLd: ${JSON.stringify(JSON.stringify(graph))}`);
      } catch { /* leave an unreadable jsonLd alone */ }
    }
    fs.writeFileSync(file, `---\n${front}\n---\n\n${String(body).trim()}\n`);
  }
  return `saved ${slug} (${files.length} file${files.length > 1 ? "s" : ""}); updated ${today}`;
}

function loadProject(root, repo) {
  const key = repo.toLowerCase();
  const slugs = JSON.parse(fs.readFileSync(join(root, "src", "config", "domain-catalog.json"), "utf8")).map((d) => d.slug);
  const galleries = [];
  let record = null;
  for (const slug of slugs) {
    const file = join(root, "src", "data", `${slug}.json`);
    if (!fs.existsSync(file)) continue;
    const p = (JSON.parse(fs.readFileSync(file, "utf8")).projects || []).find((x) => (x.fullName || "").toLowerCase() === key);
    if (p) { galleries.push({ gallery: slug, slug: p.slug }); record ??= p; }
  }
  if (!record) throw new Error(`${repo} is not in any gallery`);
  const overrides = JSON.parse(fs.readFileSync(join(root, "src", "config", "project-overrides.json"), "utf8"));
  return {
    repo: record.fullName, galleries, overridden: Object.keys(overrides[key] || {}).filter((k) => !k.startsWith("_") && k !== "editedAt"),
    originals: Object.keys(overrides[key]?._original || {}), addedAt: record.addedAt || "", editedAt: overrides[key]?.editedAt || "",
    fields: { name: record.name, desc: record.desc, descriptionMd: record.descriptionMd || "", category: record.category, demo: record.demo || "", seoTitle: record.seoTitle || "", seoDescription: record.seoDescription || "" },
    stars: record.stars,
  };
}

function loadVideo(root, id) {
  let video = null, gallery = "";
  for (const f of fs.readdirSync(join(root, "src", "data", "videos")).filter((n) => n.endsWith(".json"))) {
    const data = JSON.parse(fs.readFileSync(join(root, "src", "data", "videos", f), "utf8"));
    const v = (data.videos || []).find((x) => x.id === id);
    if (v) { video = v; gallery = data.slug; break; }
  }
  if (!video) throw new Error(`no video ${id}`);
  const overrides = JSON.parse(fs.readFileSync(join(root, "src", "config", "video-overrides.json"), "utf8"))[id] || {};
  const tPath = join(root, "src", "data", "transcripts", `${id}.json`);
  const t = fs.existsSync(tPath) ? JSON.parse(fs.readFileSync(tPath, "utf8")) : null;
  const title = overrides.title ?? video.title ?? "";
  const pageSlug = `${title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "") || "video"}-${id}`;
  return {
    id, gallery, page: `/video/${pageSlug}/`, channel: video.channel || "", views: video.views || 0, addedAt: video.discoveredAt || "",
    hidden: JSON.parse(fs.readFileSync(join(root, "src", "config", "hidden-videos.json"), "utf8")).includes(id),
    url: video.url, editedAt: t?.editedAt || null, hasTranscript: !!t, overridden: Object.keys(overrides),
    fields: { title: overrides.title ?? video.title, description: overrides.description ?? video.description, summary: t?.summary || "", seoDescription: t?.seoDescription || "" },
  };
}

function runWithInput(root, cmd, args, input) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd: root });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("close", (code) => resolve({ code, output: out.trim() }));
    p.stdin.end(JSON.stringify(input));
  });
}

// ── helpers ─────────────────────────────────────────────────────────────────
function run(root, cmd, args, timeoutMs = 600_000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd: root, timeout: timeoutMs, maxBuffer: 20 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === "number" ? err.code : 1) : 0;
      resolve({ code, output: `${stdout}${stderr}`.trim() });
    });
  });
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

const CONTENT_ACTIONS = {
  "hide-project": (b) => (REPO.test(b.repo || "") ? [b.repo] : null),
  "restore-project": (b) => (REPO.test(b.repo || "") ? [b.repo] : null),
  "hide-video": (b) => (VIDEO_ID.test(b.video || "") ? [b.video] : null),
  "show-video": (b) => (VIDEO_ID.test(b.video || "") ? [b.video] : null),
  "unpublish-article": (b) => (SLUG.test(b.slug || "") && (!b.to || SITE_PATH.test(b.to)) ? [b.slug, ...(b.to ? [b.to] : [])] : null),
  "set-redirect": (b) => (SITE_PATH.test(b.path || "") && SITE_PATH.test(b.to || "") ? [b.path, b.to] : null),
  "remove-redirect": (b) => (SITE_PATH.test(b.path || "") ? [b.path] : null),
};

export async function handleDevAdmin(req, res, root) {
  const url = new URL(req.url, "http://localhost");
  const host = (req.headers.host || "").replace(/:\d+$/, "");
  if (!["localhost", "127.0.0.1", "[::1]"].includes(host) || req.headers["x-admin-dev"] !== "1") {
    return send(res, 403, { error: "dev admin only" });
  }
  const action = url.pathname.replace(/^\/admin\/dev-api\//, "").replace(/\/$/, "");
  const py = join(root, "workers", ".venv", "bin", "python");
  const posts = join(root, "workers", "posts");
  const q = url.searchParams;

  try {
    if (req.method === "GET") {
      switch (action) {
        case "seo": return send(res, 200, { snapshot: readSeo(root) });
        case "seo-score": {
          const kind = q.get("type") || "article", id = q.get("id") || q.get("slug") || "";
          return send(res, 200, { score: ["article", "project", "video", "technology"].includes(kind) && id ? readScore(root, scoreKey(kind, id)) : null });
        }
        case "seo-balance": return send(res, 200, { balance: await seoBalance(root) });
        case "status": {
          const part = q.get("part") || "";
          if (!["videos", "projects"].includes(part)) return send(res, 400, { error: "part must be videos or projects" });
          const { output } = await run(root, py, [join(root, "workers", "admin", "dev_status.py"), part], 180_000);
          return send(res, 200, JSON.parse(output.split("\n").filter((l) => l.startsWith("{")).at(-1) || "{}"));
        }
        case "services": return send(res, 200, { services: await services() });
        case "jobs": return send(res, 200, { jobs: listJobs(root, Math.min(1000, Math.max(1, Number(q.get("limit")) || 30))), catalog: JOBS });
        case "deploy-info": return send(res, 200, await deployInfo(root));
        case "job-log": return send(res, 200, jobLog(root, q.get("unit") || "", Number(q.get("offset") || 0)));
        case "settings": return send(res, 200, { values: readSettings(root), schema: SETTINGS });
        case "site-audit": {
          // The Site audit page: the latest crawl (workers/utils/site-audit.mjs) and the history of all.
          const dir = join(root, "workers", "logs", "seo", "audit");
          const runs = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^\d{4}-.*\.json$/.test(f)).sort() : [];
          const history = fs.existsSync(join(dir, "index.jsonl"))
            ? fs.readFileSync(join(dir, "index.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).slice(-12) : [];
          return send(res, 200, { latest: runs.length ? JSON.parse(fs.readFileSync(join(dir, runs.at(-1)), "utf8")) : null, history });
        }
        case "gsc": {
          // The Search Console page: the saved report (workers/utils/gsc_report.py) for a range, and whether it can refresh.
          const days = [7, 28, 90, 365].includes(Number(q.get("days"))) ? Number(q.get("days")) : 28;
          const file = join(root, "workers", "logs", "seo", "gsc", `report-${days}.json`);
          const key = envValue(root, "GSC_SERVICE_ACCOUNT_FILE").replace(/^~/, os.homedir());
          const google = oauthStatus();
          const viaGoogle = google.connected && !!google.site;
          return send(res, 200, { days, connected: viaGoogle || (!!key && fs.existsSync(key) && !!envValue(root, "GSC_SITE")), site: viaGoogle ? google.site : envValue(root, "GSC_SITE"),
            report: fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null });
        }
        case "llm-log": {
          // The Logs page: one day's LLM calls (workers/logs/llm/<day>.jsonl), newest first.
          const days = llmLogDays();
          const day = q.get("day") || days[0] || new Date().toISOString().slice(0, 10);
          return send(res, 200, { days, day, ...listLlmLog({ day, q: q.get("q") || "", source: q.get("source") || "", status: q.get("status") || "",
            offset: Math.max(0, Number(q.get("offset")) || 0), limit: Math.min(200, Math.max(1, Number(q.get("limit")) || 50)) }) });
        }
        case "llm-call": {
          const call = readLlmCall(String(q.get("day") || ""), String(q.get("id") || ""));
          return call ? send(res, 200, { call }) : send(res, 404, { error: "no such call" });
        }
        case "llm-models": {
          const current = llmModel(root);
          try {
            return send(res, 200, { current, models: await llmModels(root) });
          } catch (err) {
            return send(res, 200, { current, models: [], error: `LM Studio is not answering: ${err.message}` });
          }
        }
        case "nightly-log": {
          const date = q.get("date") || "";
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return send(res, 400, { error: "bad date" });
          const file = join(root, "workers", "logs", "nightly", `${date}.log`);
          if (!fs.existsSync(file)) return send(res, 404, { error: "no log for that date" });
          return send(res, 200, { date, text: fs.readFileSync(file, "utf8").split("\n").slice(-300).join("\n") });
        }
        case "search": return send(res, 200, searchAll(root, q.get("q")));
        case "projects": return send(res, 200, projects(root, q.get("q"), q.get("gallery"), Math.min(Number(q.get("limit") || 100), 500), Math.max(0, Number(q.get("offset") || 0)),
          { category: q.get("category"), sort: q.get("sort"), dir: q.get("dir"), facets: q.get("facets") === "1" }));
        case "content": {
          const type = q.get("type"), id = q.get("id") || "";
          if (type === "article" && SLUG.test(id)) return send(res, 200, loadArticle(root, id));
          if (type === "project" && REPO.test(id)) return send(res, 200, loadProject(root, id));
          if (type === "video" && VIDEO_ID.test(id)) return send(res, 200, loadVideo(root, id));
          return send(res, 400, { error: "type must be article, project or video, with a valid id" });
        }
        // "Connect with Google" for Search Console (src/admin/api/gsc-oauth.mjs).
        case "gsc-oauth": return send(res, 200, { ...oauthStatus(), redirectUri: redirectUri(`http://${req.headers.host}`) });
        case "gsc-sites": return send(res, 200, { sites: await gscSites() });
        default: return send(res, 404, { error: "unknown action" });
      }
    }
    if (req.method !== "POST") return send(res, 405, { error: "GET or POST" });

    const body = await readJson(req);
    const slug = String(body.slug || "");
    switch (action) {
      case "seo-fix": {
        // Rewrites a project's summary, About text, title tag and meta description (the LM Studio model chosen in Settings) from
        // its saved SEO score; the editor fills its fields and saves only when the editor does.
        const id = String(body.id || "");
        if (body.type === "technology") {
          // A gallery page: rewrites its title tag, meta description and hero copy; the editor saves them.
          if (!SLUG.test(id)) return send(res, 400, { error: "bad technology" });
          const tscore = readScore(root, scoreKey("technology", id));
          if (!tscore) return send(res, 400, { error: "score the page first" });
          const cur = Object.fromEntries(["seoTitle", "seoDescription", "eyebrow", "heroTitle", "tagline"].map((k) => [k, String(body[k] || "").slice(0, 600)]));
          return send(res, 200, await fixTechnology(root, id, { ...cur, footerMd: String(body.footerMd || "").slice(0, 20000), total: Number(body.total) || 0 },
            tscore, { catalog: String(body.catalog || "").slice(0, 8000) }));
        }
        if (body.type !== "project" || !/^[\w.-]+\/[\w.-]+$/.test(id)) return send(res, 400, { error: "fixing works on project and technology pages" });
        const score = readScore(root, scoreKey("project", id));
        if (!score) return send(res, 400, { error: "score the page first" });
        const current = { name: String(body.name || ""), category: String(body.category || ""), desc: String(body.desc || ""), descriptionMd: String(body.descriptionMd || ""),
          seoTitle: String(body.seoTitle || "").slice(0, 200), seoDescription: String(body.seoDescription || "").slice(0, 400) };
        return send(res, 200, await fixProject(root, id, current, score));
      }
      case "seo-score": {
        // Gemini grades the page as it is in the editor.
        const kind = String(body.type || "");
        const id = String(body.id || "");
        const input = { title: String(body.title || ""), description: String(body.description || ""), body: String(body.body || ""), keyphrase: "", context: String(body.context || "").slice(0, 300) };
        // The editor compares its own field lengths to mark a score outdated.
        input.contentKey = /^\d+:\d+:\d+$/.test(String(body.contentKey || "")) ? String(body.contentKey) : `${input.title.length}:${input.description.length}:${input.body.length}`;
        if (kind === "article") {
          if (!SLUG.test(id)) return send(res, 400, { error: "bad slug" });
          const files = articleFiles(root, id);
          if (!files.length) return send(res, 404, { error: `no article with slug ${id}` });
          input.keyphrase = fieldValue(splitArticle(fs.readFileSync(files.find((f) => f.includes("/src/content/blog/")) ?? files[0], "utf8")).front, "primaryKeyphrase");
        } else if (kind === "project" || kind === "video") {
          if (kind === "project" ? !/^[\w.-]+\/[\w.-]+$/.test(id) : !/^[\w-]{11}$/.test(id)) return send(res, 400, { error: `bad ${kind} id` });
          // Grade the title tag the page really sends (src/pages/[domain]/project/[slug].astro,
          // src/pages/video/[slug].astro; fitTitle in src/lib/seo-text.ts, 60 characters).
          const tech = JSON.parse(fs.readFileSync(join(root, "src", "config", "domain-catalog.json"), "utf8")).find((d) => d.slug === String(body.gallery || ""))?.techName || String(body.gallery || "");
          if (kind === "project") input.keyphrase = String(body.name || input.title);
          // The editor sends the title tag read from the rendered page; otherwise rebuild it.
          if (!body.titleIsTag) input.title = pageTitleTag(kind, input.title, tech);
          // Typed in the editor or read from the page: the template leads both with the exact name.
          if (kind === "project") {
            const lead = chosenName({ name: input.keyphrase, fullName: id });
            input.title = leadTitle(input.title, lead);
            input.description = leadDescription(input.description, lead);
          }
        } else if (kind === "technology") {
          // A gallery page: the editor sends its title tag and meta description (typed or as rendered)
          // and the page's visible text as Markdown; the main phrase is the technology's name.
          const d = JSON.parse(fs.readFileSync(join(root, "src", "config", "domain-catalog.json"), "utf8")).find((x) => x.slug === id);
          if (!SLUG.test(id) || !d) return send(res, 400, { error: `no technology ${id}` });
          input.keyphrase = d.techName || id;
          input.context = `the /${id}/ gallery: open-source projects made with ${d.techName || id}, ranked by GitHub stars.`;
        } else return send(res, 400, { error: "type must be article, project, video or technology" });
        if (input.body.length < 200) return send(res, 400, { error: "the main text is too short to score" });
        // The Score button grades through Cursor's agent CLI (Gemini 3.8 Flash, on the Cursor plan);
        // SCORE_CURSOR_MODEL=off in .env uses the API scorer (scoreProvider) instead, as the bulk
        // job does. If Cursor fails (signed out, not installed), the API scorer takes over.
        const cursorModel = envValue(root, "SCORE_CURSOR_MODEL") || "gemini-3.8-flash-low";
        if (cursorModel !== "off") {
          try {
            return send(res, 200, await scoreContent(root, kind, scoreKey(kind, id), input, { cursor: cursorModel }));
          } catch (err) {
            console.warn(`[seo-score] Cursor failed, using the API scorer: ${err.message}`);
          }
        }
        return send(res, 200, await scoreContent(root, kind, scoreKey(kind, id), input));
      }
      case "seo-ideas": {
        // Paid (about $0.08 a gallery): article ideas for one gallery's technology.
        const gallery = JSON.parse(fs.readFileSync(join(root, "src", "config", "domain-catalog.json"), "utf8")).find((d) => d.slug === slug);
        if (!gallery) return send(res, 400, { error: "unknown gallery" });
        const saved = await findIdeas(root, gallery.slug, gallery.techName || gallery.slug);
        return send(res, 200, { ok: true, count: saved.ideas.length, fits: saved.ideas.filter((i) => i.fits).length, cost: saved.cost });
      }
      case "seo-refresh": {
        // Paid (about $0.25): the SEO page asks the editor first.
        const snapshot = await refreshSeo(root);
        return send(res, 200, { ok: true, snapshot });
      }
      case "schedule-article": {
        // Approve a draft for a time (ISO 8601 with offset), or now; "now" also starts a build and deploy.
        if (!SLUG.test(slug)) return send(res, 400, { error: "bad slug" });
        const at = body.now ? "" : String(body.at || "");
        if (!body.now && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([+-]\d{2}:\d{2}|Z)$/.test(at)) return send(res, 400, { error: "pick a date and time" });
        const r = await run(root, py, [join(posts, "approve.py"), slug, ...(at ? ["--at", at] : [])]);
        if (r.code !== 0) return send(res, 400, { ok: false, error: r.output.split("\n").at(-1) });
        if (!body.now) return send(res, 200, { ok: true, output: r.output });
        const started = startJob(root, "build-deploy");
        return send(res, 200, { ok: true, ...started, output: `${r.output}\nstarted: ${started.label}` });
      }
      case "unschedule-article": {
        if (!SLUG.test(slug)) return send(res, 400, { error: "bad slug" });
        const r = await run(root, py, [join(posts, "approve.py"), "--unschedule", slug]);
        return send(res, r.code === 0 ? 200 : 400, r.code === 0 ? { ok: true, output: r.output } : { error: r.output.split("\n").at(-1) });
      }
      case "reject": {
        if (!SLUG.test(slug)) return send(res, 400, { error: "bad slug" });
        const r = await run(root, py, [join(posts, "approve.py"), ...(action === "reject" ? ["--reject"] : []), slug]);
        return send(res, r.code === 0 ? 200 : 500, { ok: r.code === 0, output: r.output });
      }
      case "review": {
        if (!SLUG.test(slug)) return send(res, 400, { error: "bad slug" });
        const r = await run(root, py, [join(posts, "review.py"), ...(body.rulesOnly ? ["--rules-only"] : []), slug]);
        return send(res, r.code === 0 ? 200 : 500, { ok: r.code === 0, output: r.output });
      }
      case "job-stop": return send(res, 200, { ok: true, output: stopJob(String(body.unit || "")) });
      case "job-start": {
        const started = startJob(root, String(body.job || ""), body.param);
        return send(res, 200, { ok: true, ...started, output: `started: ${started.label}` });
      }
      case "nightly-start": {
        // Kept for the Nightly page's buttons; same as the nightly jobs.
        const started = startJob(root, body.deploy ? "nightly-deploy" : "nightly");
        return send(res, 200, { ok: true, ...started, output: `started: ${started.label}` });
      }
      case "cron": return send(res, 200, { ok: true, output: await setCron(body.paused !== false) });
      case "settings": return send(res, 200, { ok: true, output: writeSettings(root, body.values || {}) });
      case "gsc-oauth-client": gscSaveClient(body.clientId, body.clientSecret); return send(res, 200, { ok: true });
      case "gsc-oauth-start": return send(res, 200, { url: authUrl(`http://${req.headers.host}`) });
      case "gsc-oauth-finish": await finishSignIn(String(body.code || ""), String(body.state || "")); return send(res, 200, { ok: true });
      case "gsc-site": gscSaveSite(String(body.site || "")); return send(res, 200, { ok: true });
      case "gsc-disconnect": await gscDisconnect(); return send(res, 200, { ok: true });
      case "gsc-refresh": {
        // Fetch a fresh Search Console report for a range (free; about a minute, 60 edits compared included).
        const days = [7, 28, 90, 365].includes(Number(body.days)) ? Number(body.days) : 28;
        const r = await run(root, join(root, "workers", ".venv", "bin", "python"), [join(root, "workers", "utils", "gsc_report.py"), "--days", String(days)], 300_000);
        return r.code === 0 ? send(res, 200, { ok: true, output: r.output }) : send(res, 400, { error: r.output.split("\n").at(-1) || "Search Console failed" });
      }
      case "llm-model": {
        const id = String(body.model || "");
        const models = await llmModels(root).catch(() => []);
        if (!models.some((m) => m.id === id)) return send(res, 400, { error: `LM Studio has no model "${id}"` });
        saveLlmModel(root, id);
        return send(res, 200, { ok: true, output: `LLM_MODEL=${id} saved to .env: new content and the SEO fix use it from now on (jobs already running keep the model they started with)` });
      }
      case "save-article": {
        if (!SLUG.test(slug)) return send(res, 400, { error: "bad slug" });
        return send(res, 200, { ok: true, output: saveArticle(root, slug, body.fields || {}, body.body) });
      }
      case "revert-field": {
        const kind = body.type === "project" ? "revert-project" : body.type === "video" ? "revert-video" : null;
        if (!kind) return send(res, 400, { error: "type must be project or video" });
        const r = await runWithInput(root, py, [join(root, "workers", "admin", "edit_content.py"), kind], body);
        return send(res, r.code === 0 ? 200 : 400, r.code === 0 ? { ok: true, output: r.output } : { error: r.output.split("\n").at(-1) });
      }
      case "save-project":
      case "save-video": {
        const kind = action === "save-project" ? "project" : "video";
        const r = await runWithInput(root, py, [join(root, "workers", "admin", "edit_content.py"), kind], body);
        return send(res, r.code === 0 ? 200 : 400, r.code === 0 ? { ok: true, output: r.output } : { error: r.output.split("\n").at(-1) });
      }
      default: {
        const toArgs = CONTENT_ACTIONS[action];
        if (!toArgs) return send(res, 404, { error: "unknown action" });
        const args = toArgs(body);
        if (!args) return send(res, 400, { error: "missing or malformed input" });
        const r = await run(root, py, [join(root, "workers", "admin", "content_actions.py"), action, ...args]);
        return send(res, r.code === 0 ? 200 : 400, { ok: r.code === 0, output: r.output });
      }
    }
  } catch (err) {
    return send(res, 400, { error: String(err.message || err) });
  }
}
