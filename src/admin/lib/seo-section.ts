// The SEO section of the admin (SEO, Search Console, Site audit, Competitors): what each
// page's tab says about its data, so the tab bar on every page shows where things stand.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { envValue, readSeo } from "../api/seo.mjs";
import { oauthStatus } from "../api/gsc-oauth.mjs";

export type SeoTab = "seo" | "search-console" | "site-audit" | "competitors";
export type TabStatus = { text: string; tone: "" | "ok" | "warn" | "bad" | "muted" };

const n = (v: number) => v.toLocaleString("en-US");

/** "18:21 today", "yesterday", "3 days ago", "9 Dec". */
export function ago(iso: string | number | Date | null | undefined): string {
  if (!iso) return "never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "never";
  const now = new Date();
  const days = Math.floor((new Date(now.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000);
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (days <= 0) return `today ${time}`;
  if (days === 1) return `yesterday ${time}`;
  if (days < 7) return `${days} days ago`;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}

/** Whether Search Console can be read, and with what (the Google sign-in first). */
export function gscConnection(root: string) {
  const google = oauthStatus();
  const key = envValue(root, "GSC_SERVICE_ACCOUNT_FILE").replace(/^~/, homedir());
  const viaGoogle = google.connected && !!google.site;
  const viaKey = !!key && existsSync(key) && !!envValue(root, "GSC_SITE");
  return { google, viaGoogle, viaKey, connected: viaGoogle || viaKey, site: viaGoogle ? google.site : envValue(root, "GSC_SITE") };
}

export function sectionStatus(root: string): Record<SeoTab, TabStatus> {
  const seo = readSeo(root) as { keywords?: unknown[]; competitors?: unknown[] } | null;
  const gsc = gscConnection(root);
  const report = join(root, "workers", "logs", "seo", "gsc", "report-28.json");
  const auditDir = join(root, "workers", "logs", "seo", "audit");
  const runs = existsSync(auditDir) ? readdirSync(auditDir).filter((f) => /^\d{4}-.*\.json$/.test(f)).sort() : [];
  let audit: { errors: number; warnings: number } | null = null;
  try { if (runs.length) audit = JSON.parse(readFileSync(join(auditDir, runs.at(-1)!), "utf8")); } catch { /* unreadable */ }
  return {
    seo: seo?.keywords ? { text: `${n(seo.keywords.length)} keywords`, tone: "" } : { text: "No data", tone: "muted" },
    "search-console": !gsc.connected ? { text: "Not connected", tone: "warn" }
      : existsSync(report) ? { text: ago(statSync(report).mtime), tone: "" } : { text: "Connected", tone: "ok" },
    "site-audit": !audit ? { text: "Not run", tone: "muted" }
      : audit.errors ? { text: `${n(audit.errors)} error${audit.errors === 1 ? "" : "s"}`, tone: "bad" }
      : audit.warnings ? { text: `${n(audit.warnings)} warnings`, tone: "warn" } : { text: "Healthy", tone: "ok" },
    competitors: seo?.competitors ? { text: `${n(seo.competitors.length)} sites`, tone: "" } : { text: "No data", tone: "muted" },
  };
}
