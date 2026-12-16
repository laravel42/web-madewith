// MadeWithWhat Insights: research reports computed from the catalog by workers/insights and saved
// as src/data/insights/<slug>.json (the per-repository rows are in public/insights/<slug>.csv).

/** A table cell: text, a number, or a technology linked to its gallery. */
export type InsightCell = string | number | { text: string; href: string };

export interface InsightSection {
  heading: string;
  text?: string;
  /** [label, count, share %] rows drawn as bars. */
  chart?: [string, number, number][];
  /** "count": bars and labels show the count (scaled to the largest); default: the share in %. */
  chartValue?: "count" | "share";
  /** What the share means when it is not "of all repositories" (e.g. "pushed within 6 months"). */
  chartLabel?: string;
  table?: { columns: string[]; rows: InsightCell[][] };
}

export interface InsightReport {
  slug: string;
  title: string;
  description: string;
  collectedAt: string;
  snapshot: { id: string; uniqueRepositories: number; galleryListings: number; galleries: number };
  highlights?: { value: string; label: string }[];
  keyFindings: string[];
  sections: InsightSection[];
  methodology: string[];
  inclusion: string[];
  exclusion: string[];
  limitations: string[];
  sources: [string, string][];
  dataFile?: { path: string; columns: string[]; describe?: Record<string, string>; rows: number };
}

const files = import.meta.glob<InsightReport>("../data/insights/*.json", { eager: true, import: "default" });

export const INSIGHT_REPORTS: InsightReport[] = Object.values(files).sort((a, b) => b.collectedAt.localeCompare(a.collectedAt) || a.title.localeCompare(b.title));

/** A table cell: shares (columns named "… (%)") with one decimal, counts with thousands separators. */
export function formatCell(v: InsightCell, column = ""): string {
  if (typeof v === "object") return v.text;
  if (typeof v !== "number") return v;
  return column.includes("%") ? v.toFixed(1) : v.toLocaleString("en-US");
}

/** Bars for a chart: width in % of the track, and the label to print. */
export function chartBars(section: InsightSection): { label: string; width: number; value: string; title: string }[] {
  const rows = section.chart ?? [];
  const byCount = section.chartValue === "count";
  const max = Math.max(1, ...rows.map((r) => r[1]));
  return rows.map(([label, n, share]) => ({
    label,
    width: Math.max(byCount ? (100 * n) / max : share, 0.6),
    value: byCount ? n.toLocaleString("en-US") : `${share.toFixed(1)}%`,
    title: `${label}: ${n.toLocaleString("en-US")} repositories${byCount ? "" : ` (${share.toFixed(1)}%${section.chartLabel ? ` ${section.chartLabel}` : ""})`}`,
  }));
}

export function formatDate(iso: string, month: "long" | "short" = "long"): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { year: "numeric", month, day: "numeric", timeZone: "UTC" });
}
