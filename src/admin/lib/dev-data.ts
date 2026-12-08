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
  modified: number;
}

export function articles(): ArticleRow[] {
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
        modified: statSync(path).mtimeMs,
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.modified - a.modified);
}

export interface ReviewVerdict {
  at: string;
  slug: string;
  decision: "publish" | "reject";
  reasons: string[];
  dry_run?: boolean;
}

export const reviewLog = (limit = 60): ReviewVerdict[] =>
  jsonl<ReviewVerdict>(join(ROOT, "workers", "logs", "blog-review.log")).reverse().slice(0, limit);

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
