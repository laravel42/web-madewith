// Readers for the dev-only admin panel (src/admin/pages). They run on every
// request of the dev server, so each page shows the current state of the files
// on disk. Never imported by a page that is part of the production build.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

export const ROOT = process.cwd();
const BLOG = join(ROOT, "src", "content", "blog");
const NIGHTLY_LOGS = join(ROOT, "workers", "logs", "nightly");

function walk(dir: string, ext: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(path, ext));
    else if (entry.name.endsWith(ext)) out.push(path);
  }
  return out;
}

function field(text: string, name: string): string {
  const m = text.match(new RegExp(`^${name}: "?(.*?)"?$`, "m"));
  return m ? m[1] : "";
}

function jsonl<T>(path: string): T[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .flatMap((l) => {
      try {
        return [JSON.parse(l) as T];
      } catch {
        return [];
      }
    });
}

// ── blog ──────────────────────────────────────────────────────────────────
export interface ArticleRow {
  path: string;
  slug: string;
  title: string;
  date: string;
  category: string;
  primary: string;
  words: number;
  draft: boolean;
  /** When an approved article goes live (ISO 8601), set by workers/posts/approve.py. */
  publishAt: string;
  status: "draft" | "scheduled" | "published";
  modified: number;
}

export function articles(): ArticleRow[] {
  // An approved article with a publishAt is scheduled until a production build
  // has published it (its page is in the ledger), even once its time has passed.
  const ledgerPath = join(ROOT, "src", "config", "published-content.json");
  const live = new Set(existsSync(ledgerPath) ? Object.keys(JSON.parse(readFileSync(ledgerPath, "utf8"))) : []);
  return walk(BLOG, ".md")
    .map((path) => {
      const text = readFileSync(path, "utf8");
      const body = text.split(/\n---\n/).slice(1).join("\n");
      return {
        path: relative(ROOT, path),
        slug: field(text, "slug"),
        title: field(text, "title"),
        date: field(text, "date"),
        category: field(text, "category"),
        primary: field(text, "primaryTechnology"),
        words: body.split(/\s+/).filter(Boolean).length,
        draft: /^draft: true$/m.test(text),
        publishAt: field(text, "publishAt"),
        status: /^draft: true$/m.test(text) ? "draft" as const
          : field(text, "publishAt") && !live.has(`/blog/${field(text, "slug")}/`) ? "scheduled" as const : "published" as const,
        modified: statSync(path).mtimeMs,
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.modified - a.modified);
}

export const writtenTopics = () =>
  jsonl<{ date: string; slug: string; title: string; query: string }>(
    join(ROOT, "workers", "posts", "data", "written-topics.jsonl"),
  ).reverse();

export function topicIdeas(): { source: string; exported: string; queries: Array<{ query: string; impressions: number; clicks: number }> } | null {
  for (const name of ["topic-ideas.json", "gsc-queries.json"]) {
    const path = join(ROOT, "workers", "posts", "data", name);
    if (!existsSync(path)) continue;
    const data = JSON.parse(readFileSync(path, "utf8"));
    return { source: data.source, exported: data.exported, queries: data.queries ?? data.rows ?? [] };
  }
  return null;
}

// ── nightly ───────────────────────────────────────────────────────────────
export function cronState(): { state: "active" | "paused" | "missing"; line: string } {
  try {
    const tab = execFileSync("crontab", ["-l"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const line = tab.split("\n").find((l) => l.includes("workers/nightly.sh")) ?? "";
    if (!line) return { state: "missing", line: "" };
    return { state: line.trim().startsWith("#") ? "paused" : "active", line: line.trim() };
  } catch {
    return { state: "missing", line: "" };
  }
}

export function nightlyRunning(): boolean {
  try {
    execFileSync("pgrep", ["-f", "workers/nightly.sh"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export interface NightlyRun {
  date: string;
  started: string;
  ended: string;
  steps: Array<{ time: string; label: string; failed: boolean }>;
  failures: string[];
  outcome: "ok" | "problems" | "unfinished";
}

export function nightlyRuns(): NightlyRun[] {
  if (!existsSync(NIGHTLY_LOGS)) return [];
  return readdirSync(NIGHTLY_LOGS)
    .filter((f) => f.endsWith(".log"))
    .sort()
    .reverse()
    .map((f) => {
      const text = readFileSync(join(NIGHTLY_LOGS, f), "utf8");
      const steps: NightlyRun["steps"] = [];
      for (const m of text.matchAll(/^==== (\S+ \S+)\s+(.+?) ====$/gm)) steps.push({ time: m[1], label: m[2], failed: false });
      const failures = [...text.matchAll(/^!! (.+)$/gm)].map((m) => m[1]);
      for (const s of steps) s.failed = failures.some((x) => x.startsWith(`${s.label} failed`));
      const done = steps.filter((s) => s.label === "nightly done").at(-1);
      return {
        date: f.replace(/\.log$/, ""),
        started: steps[0]?.time ?? "",
        ended: done?.time ?? "",
        steps: steps.filter((s) => !s.label.startsWith("nightly ")),
        failures,
        outcome: !done ? "unfinished" : /steps with problems/.test(text.slice(text.lastIndexOf("nightly done"))) ? "problems" : "ok",
      };
    });
}

export function nightlyLogTail(date: string, lines = 250): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "";
  const path = join(NIGHTLY_LOGS, `${date}.log`);
  if (!existsSync(path)) return "";
  return readFileSync(path, "utf8").split("\n").slice(-lines).join("\n");
}

// ── health ────────────────────────────────────────────────────────────────
export function ledgerStats(): { total: number; blog: number; video: number } {
  const path = join(ROOT, "src", "config", "published-content.json");
  if (!existsSync(path)) return { total: 0, blog: 0, video: 0 };
  const keys = Object.keys(JSON.parse(readFileSync(path, "utf8")));
  return { total: keys.length, blog: keys.filter((k) => k.startsWith("/blog/")).length, video: keys.filter((k) => k.startsWith("/video/")).length };
}

export function lastBuildSitemap(): { urls: number; built: string } | null {
  const path = join(ROOT, "dist", "sitemap.xml");
  if (!existsSync(path)) return null;
  const xml = readFileSync(path, "utf8");
  return { urls: (xml.match(/<loc>/g) || []).length, built: new Date(statSync(path).mtimeMs).toLocaleString("en-GB") };
}

// ── dashboard ─────────────────────────────────────────────────────────────
export interface DeployRun { started: string; result: string }

/** Deploys recorded in workers/logs/deploy.log, newest first. */
export function deploys(limit = 5): DeployRun[] {
  const path = join(ROOT, "workers", "logs", "deploy.log");
  if (!existsSync(path)) return [];
  const runs: DeployRun[] = [];
  let current: DeployRun | null = null;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const start = line.match(/^=== deploy (.+)$/);
    if (start) {
      current = { started: start[1], result: "unfinished or failed" };
      runs.push(current);
    } else if (current && /^done: /.test(line)) {
      current.result = line.replace(/^done: /, "");
    }
  }
  return runs.reverse().slice(0, limit);
}

export interface SiteTotals { galleries: number; projectPages: number; uniqueProjects: number; videos: number; articles: number; drafts: number; scheduled: number }

export function siteTotals(listedVideos: number): SiteTotals {
  const slugs = (JSON.parse(readFileSync(join(ROOT, "src", "config", "domain-catalog.json"), "utf8")) as Array<{ slug: string }>).map((d) => d.slug);
  let galleries = 0, projectPages = 0;
  const unique = new Set<string>();
  for (const slug of slugs) {
    const file = join(ROOT, "src", "data", `${slug}.json`);
    if (!existsSync(file)) continue;
    const projects = (JSON.parse(readFileSync(file, "utf8")).projects ?? []) as Array<{ fullName?: string }>;
    if (projects.length) galleries++;
    projectPages += projects.length;
    for (const p of projects) unique.add((p.fullName ?? "").toLowerCase());
  }
  const all = articles();
  return { galleries, projectPages, uniqueProjects: unique.size, videos: listedVideos, articles: all.filter((a) => a.status === "published").length, drafts: all.filter((a) => a.draft).length, scheduled: all.filter((a) => a.status === "scheduled").length };
}

export function readJsonFile<T>(rel: string, fallback: T): T {
  const path = join(ROOT, rel);
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return fallback;
  }
}

// ── navigation ────────────────────────────────────────────────────────────
export interface NavCounts { projects: number; videos: number; articles: number; drafts: number; technologies: number; nightly: "active" | "paused" | "missing" }
let navCache: { at: number; value: NavCounts } | null = null;

/** Counts for the sidebar, reused for 30 seconds (every admin page shows them). */
export function navCounts(listedVideos: () => number): NavCounts {
  if (navCache && Date.now() - navCache.at < 30_000) return navCache.value;
  const t = siteTotals(listedVideos());
  const value: NavCounts = { projects: t.uniqueProjects, videos: t.videos, articles: t.articles, drafts: t.drafts, technologies: t.galleries, nightly: cronState().state };
  navCache = { at: Date.now(), value };
  return value;
}

/** Whether a variable is set to a non-empty value in .env (the value itself is never read out). */
export function envHas(name: string): boolean {
  if ((process.env[name] ?? "").trim()) return true;
  const path = join(ROOT, ".env");
  if (!existsSync(path)) return false;
  return new RegExp(`^${name}=\\s*\\S`, "m").test(readFileSync(path, "utf8"));
}

const MONTHS: Record<string, number> = { gen: 0, jan: 0, feb: 1, mar: 2, apr: 3, mag: 4, may: 4, giu: 5, jun: 5, lug: 6, jul: 6, ago: 7, aug: 7, set: 8, sep: 8, ott: 9, oct: 9, nov: 10, dic: 11, dec: 11 };

/** Parse the `date` output deploy.log records ("lun 7 dic 2026, 22:12:02, CST"); null when unknown. */
export function parseLogDate(text: string): Date | null {
  const m = text.match(/(\d{1,2}) ([a-z]{3})[a-z]* (\d{4}),? (\d{1,2}):(\d{2})(?::(\d{2}))?/i);
  if (!m || MONTHS[m[2].toLowerCase()] === undefined) {
    const d = new Date(text);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return new Date(Number(m[3]), MONTHS[m[2].toLowerCase()], Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0));
}
