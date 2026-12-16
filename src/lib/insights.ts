// MadeWithWhat Insights: research reports computed from the catalog by workers/insights and saved
// as src/data/insights/<slug>.json (the per-repository rows are in public/insights/<slug>.csv).

export interface InsightSection {
  heading: string;
  text?: string;
  /** [label, count, share %] rows drawn as bars (share is the bar length). */
  chart?: [string, number, number][];
  table?: { columns: string[]; rows: (string | number)[][] };
}

export interface InsightReport {
  slug: string;
  title: string;
  description: string;
  collectedAt: string;
  snapshot: { id: string; uniqueRepositories: number; galleryListings: number; galleries: number };
  keyFindings: string[];
  sections: InsightSection[];
  methodology: string[];
  inclusion: string[];
  exclusion: string[];
  limitations: string[];
  sources: [string, string][];
  dataFile?: { path: string; columns: string[]; rows: number };
}

const files = import.meta.glob<InsightReport>("../data/insights/*.json", { eager: true, import: "default" });

export const INSIGHT_REPORTS: InsightReport[] = Object.values(files).sort((a, b) => b.collectedAt.localeCompare(a.collectedAt) || a.title.localeCompare(b.title));

/** A table cell: shares (columns named "… (%)") with one decimal, counts with thousands separators. */
export function formatCell(v: string | number, column = ""): string {
  if (typeof v !== "number") return v;
  return column.includes("%") ? v.toFixed(1) : v.toLocaleString("en-US");
}
