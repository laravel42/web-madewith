import type { CatalogData, Project } from "./catalog";
import { categoryHref } from "./category-pages";

/**
 * "Health & momentum" facts for a project page, computed from the catalog —
 * no LLM. They answer what people want to know before adopting a project (is
 * it alive, how does it rank, what does the license let me do, what else is
 * there) and are unique to each page, unlike a rewrite of the README.
 */

export type ActivityTone = "good" | "ok" | "warn";

export interface ProjectHealth {
  /** `short` is the compact age for a big-number tile: "3d", "3 mo", "2 yr". */
  activity: { label: string; detail: string; short: string; tone: ActivityTone } | null;
  rank: { position: number; of: number; topPercent: number };
  categoryRank: { position: number; of: number; label: string; href: string } | null;
  growth: { delta: number; percent: number } | null;
  releases: { count: number; latest: { name: string; url: string } } | null;
  community: { forks?: number; issues?: number; watchers?: number } | null;
  /** `kind` is the one-word family shown on the badge: Permissive, Copyleft, … */
  license: { name: string; kind: string; summary: string; tone: ActivityTone };
  alternatives: Project[];
  /** The projects ranked just above and below in the gallery (by stars). */
  neighbors: { above: Project | null; below: Project | null };
  /** Share of all stars in its category, in percent (null when it has no category page). */
  categoryShare: number | null;
  /**
   * Forks and open issues per 100 stars, next to the gallery's median of the same
   * ratio, so the page can say "more forked than most". Null when the scrape has no forks.
   */
  engagement: {
    forksPer100: number; forksMedian: number;
    issuesPer100: number | null; issuesMedian: number;
  } | null;
}

const DAY = 86_400_000;

function activityOf(pushedAt: string | undefined, now: number): ProjectHealth["activity"] {
  const t = pushedAt ? Date.parse(pushedAt) : NaN;
  if (Number.isNaN(t)) return null;
  const days = Math.max(0, Math.floor((now - t) / DAY));
  const ago =
    days === 0 ? "today" : days === 1 ? "yesterday" : days < 60 ? `${days} days ago`
    : days < 730 ? `${Math.round(days / 30.44)} months ago` : `${Math.floor(days / 365)} years ago`;
  const short = days === 0 ? "today" : days < 60 ? `${days}d` : days < 730 ? `${Math.round(days / 30.44)} mo` : `${Math.floor(days / 365)} yr`;
  if (days <= 90) return { label: "Actively developed", detail: `Last commit ${ago}`, short, tone: "good" };
  if (days <= 365) return { label: "Maintained", detail: `Last commit ${ago}`, short, tone: "ok" };
  return { label: "Inactive", detail: `No commits for ${ago.replace(" ago", "")}`, short, tone: "warn" };
}

const PERMISSIVE = /^(MIT|MIT-0|Apache-2\.0|BSD-[0-4]-Clause(-Clear)?|ISC|0BSD|Unlicense|CC0-1\.0|Zlib|BSL-1\.0|WTFPL|PostgreSQL)$/i;

function licenseOf(spdx: string | undefined): ProjectHealth["license"] {
  const id = (spdx || "").trim();
  if (!id || id === "—" || id === "-" || id === "NOASSERTION") {
    return { name: "No license", kind: "All rights reserved", summary: "Without a license the code is all rights reserved: check with the author before reusing it.", tone: "warn" };
  }
  if (PERMISSIVE.test(id)) return { name: id, kind: "Permissive", summary: "Permissive: use, modify and ship it commercially, keeping the copyright notice.", tone: "good" };
  if (/^AGPL/i.test(id)) return { name: id, kind: "Network copyleft", summary: "Strong copyleft, also over a network: if you run a modified version as a service, you must publish your changes.", tone: "ok" };
  if (/^(L?GPL)/i.test(id)) {
    return /^LGPL/i.test(id)
      ? { name: id, kind: "Weak copyleft", summary: "Weak copyleft: you can link it from closed-source code; changes to the library itself stay open.", tone: "ok" }
      : { name: id, kind: "Copyleft", summary: "Copyleft: software you distribute with it must be released under the GPL too.", tone: "ok" };
  }
  if (/^(MPL|EPL|EUPL)/i.test(id)) return { name: id, kind: "File-level copyleft", summary: "File-level copyleft: changed files stay open; the rest of your code can use any license.", tone: "ok" };
  if (/^CC-BY/i.test(id)) return { name: id, kind: "Attribution", summary: "Creative Commons: free to reuse with attribution, but not designed for software.", tone: "ok" };
  return { name: id, kind: "Custom terms", summary: "Check the license terms on GitHub before reusing the code.", tone: "ok" };
}

interface GalleryIndex {
  byStars: Map<string, number>;
  sorted: Project[];
  byCategory: Map<string, Project[]>;
  total: number;
  forksMedian: number;
  issuesMedian: number;
}

const per100 = (n: number, stars: number) => (n / stars) * 100;
function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const indexCache = new WeakMap<CatalogData, GalleryIndex>();

function galleryIndex(data: CatalogData): GalleryIndex {
  const cached = indexCache.get(data);
  if (cached) return cached;
  const sorted = [...data.projects].sort((a, b) => b.stars - a.stars);
  const byStars = new Map(sorted.map((p, i) => [p.fullName.toLowerCase(), i + 1]));
  const byCategory = new Map<string, Project[]>();
  for (const p of sorted) {
    const list = byCategory.get(p.category);
    if (list) list.push(p);
    else byCategory.set(p.category, [p]);
  }
  // Ratios are noisy on tiny repos: the medians only count projects with 100+ stars.
  const sized = sorted.filter((p) => p.stars >= 100);
  const index = {
    byStars, sorted, byCategory, total: sorted.length,
    forksMedian: median(sized.filter((p) => p.forks).map((p) => per100(p.forks!, p.stars))),
    issuesMedian: median(sized.filter((p) => p.forks).map((p) => per100(p.issues ?? 0, p.stars))),
  };
  indexCache.set(data, index);
  return index;
}

export function projectHealth(project: Project, data: CatalogData, themeSlug: string, now = Date.now()): ProjectHealth {
  const index = galleryIndex(data);
  const key = project.fullName.toLowerCase();
  const position = index.byStars.get(key) ?? index.total;
  const inCategory = index.byCategory.get(project.category) ?? [];
  const catPosition = inCategory.findIndex((p) => p.fullName.toLowerCase() === key) + 1;

  const versions = (project.versions ?? []).filter((v) => v?.name && v?.url);
  const community = { forks: project.forks || undefined, issues: project.issues || undefined, watchers: project.watchers || undefined };
  const delta = project.starsDelta30d;

  return {
    activity: activityOf(project.pushedAt, now),
    rank: { position, of: index.total, topPercent: Math.max(1, Math.ceil((position / index.total) * 100)) },
    categoryRank:
      catPosition > 0 && inCategory.length > 1 && project.category !== "Other"
        ? { position: catPosition, of: inCategory.length, label: project.category, href: categoryHref(themeSlug, project.category) }
        : null,
    growth:
      typeof delta === "number" && delta !== 0 && project.stars - delta > 0
        ? { delta, percent: Math.round((delta / (project.stars - delta)) * 1000) / 10 }
        : null,
    releases: versions.length ? { count: versions.length, latest: versions[0] } : null,
    community: community.forks || community.issues || community.watchers ? community : null,
    license: licenseOf(project.license),
    alternatives: inCategory.filter((p) => p.fullName.toLowerCase() !== key && project.category !== "Other").slice(0, 3),
    neighbors: { above: index.sorted[position - 2] ?? null, below: index.sorted[position] ?? null },
    categoryShare: (() => {
      if (catPosition <= 0 || inCategory.length < 2 || project.category === "Other") return null;
      const total = inCategory.reduce((sum, p) => sum + p.stars, 0);
      return total > 0 ? Math.round((project.stars / total) * 1000) / 10 : null;
    })(),
    engagement:
      project.forks && project.stars >= 100 && index.forksMedian > 0
        ? {
            forksPer100: Math.round(per100(project.forks, project.stars) * 10) / 10,
            forksMedian: Math.round(index.forksMedian * 10) / 10,
            issuesPer100: typeof project.issues === "number" ? Math.round(per100(project.issues, project.stars) * 10) / 10 : null,
            issuesMedian: Math.round(index.issuesMedian * 10) / 10,
          }
        : null,
  };
}
