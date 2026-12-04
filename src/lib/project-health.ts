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
  /** The most similar projects in the gallery (topics, stack, description); may be empty. */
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

// ---------------------------------------------------------------- alternatives
//
// "Popular alternatives" are the projects most like this one, not the top of
// its category (a broad category like DevTools put axios next to Next.js).
// Likeness is IDF-weighted overlap of GitHub topics + stack, with description
// words at half weight; terms in over 20% of a gallery (its own name, "react",
// language names) carry no signal and are dropped. At least one shared topic,
// two shared terms, and a similarity of 0.10 are required, so a project with
// no real look-alike shows no card rather than a random one.

const GENERIC = new Set(
  ("the and for with that this from your into over using based build built make made simple easy fast open " +
   "source open-source free best more most very full what when will have about just like only also than then " +
   "them they their which other there here these those such some any many each every both onto upon well good " +
   "great new modern powerful lightweight tiny small minimal awesome project projects tool tools app apps " +
   "application applications library libraries framework frameworks code written support supports features " +
   "feature platform javascript typescript python php ruby golang go rust java kotlin html css node nodejs " +
   "node.js js ts hacktoberfest").split(" "),
);
const MIN_SIMILARITY = 0.1;

interface SimilarityIndex {
  topics: Map<string, Set<string>>;
  words: Map<string, Set<string>>;
  idf: Map<string, number>;
  byTopic: Map<string, Project[]>;
}
const simCache = new WeakMap<CatalogData, SimilarityIndex>();

const term = (s: string) => s.trim().toLowerCase().replace(/[\s_]+/g, "-");
function topicTerms(p: Project): Set<string> {
  const out = new Set<string>();
  for (const x of [...(p.topics ?? []), ...(p.stack ?? [])]) {
    const t = term(x);
    if (t && !GENERIC.has(t)) out.add(t);
  }
  return out;
}
function wordTerms(p: Project, topics: Set<string>): Set<string> {
  const out = new Set<string>();
  for (const m of (p.desc || "").toLowerCase().matchAll(/[a-z][a-z0-9.+#-]{3,}/g)) {
    const w = m[0].replace(/^[.-]+|[.-]+$/g, "");
    if (w && !GENERIC.has(w) && !topics.has(w)) out.add(w);
  }
  return out;
}

function similarityIndex(data: CatalogData): SimilarityIndex {
  const cached = simCache.get(data);
  if (cached) return cached;
  const topics = new Map<string, Set<string>>();
  const words = new Map<string, Set<string>>();
  const df = new Map<string, number>();
  for (const p of data.projects) {
    const key = p.fullName.toLowerCase();
    const t = topicTerms(p);
    const w = wordTerms(p, t);
    topics.set(key, t);
    words.set(key, w);
    for (const x of t) df.set(x, (df.get(x) ?? 0) + 1);
    for (const x of w) df.set(x, (df.get(x) ?? 0) + 1);
  }
  const n = data.projects.length;
  const idf = new Map<string, number>();
  for (const [x, c] of df) if (c <= n * 0.2) idf.set(x, Math.log(n / c));
  // Gallery-wide terms are dropped from every set (idf has no entry for them).
  for (const set of [...topics.values(), ...words.values()]) for (const x of set) if (!idf.has(x)) set.delete(x);
  const byTopic = new Map<string, Project[]>();
  for (const p of data.projects) {
    for (const x of topics.get(p.fullName.toLowerCase())!) {
      const list = byTopic.get(x);
      if (list) list.push(p);
      else byTopic.set(x, [p]);
    }
  }
  const index = { topics, words, idf, byTopic };
  simCache.set(data, index);
  return index;
}

function alternativesOf(project: Project, data: CatalogData, limit = 3): Project[] {
  const { topics, words, idf, byTopic } = similarityIndex(data);
  const key = project.fullName.toLowerCase();
  const a = topics.get(key);
  if (!a?.size) return [];
  const aAll = new Set([...a, ...(words.get(key) ?? [])]);
  // Alternatives should be in the same league: at least 0.5% of its stars.
  const minStars = Math.max(100, project.stars * 0.005);
  const seen = new Set<string>([key]);
  const scored: { p: Project; score: number }[] = [];
  for (const x of a) {
    for (const q of byTopic.get(x) ?? []) {
      const qKey = q.fullName.toLowerCase();
      if (seen.has(qKey)) continue;
      seen.add(qKey);
      if (q.stars < minStars) continue;
      const b = topics.get(qKey)!;
      const bAll = new Set([...b, ...(words.get(qKey) ?? [])]);
      // Description-only terms count half.
      const weight = (t: string) => (idf.get(t) ?? 0) * (a.has(t) || b.has(t) ? 1 : 0.5);
      let shared = 0, sharedCount = 0, union = 0;
      for (const t of aAll) { union += weight(t); if (bAll.has(t)) { shared += weight(t); sharedCount++; } }
      for (const t of bAll) if (!aAll.has(t)) union += weight(t);
      if (sharedCount < 2 || union === 0) continue;
      let sim = shared / union;
      if (q.category === project.category) sim *= 1.15;
      if (sim < MIN_SIMILARITY) continue;
      scored.push({ p: q, score: sim * (1 + Math.log10(q.stars) / 4) });
    }
  }
  return scored.sort((x, y) => y.score - x.score).slice(0, limit).map((s) => s.p);
}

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
    // null only while no star count 30+ days old exists (history started
    // 2026-12-03); zero growth is a real value, not missing data.
    growth:
      typeof delta === "number" && project.stars - delta > 0
        ? { delta, percent: Math.round((delta / (project.stars - delta)) * 1000) / 10 }
        : null,
    releases: versions.length ? { count: versions.length, latest: versions[0] } : null,
    community: community.forks || community.issues || community.watchers ? community : null,
    license: licenseOf(project.license),
    alternatives: alternativesOf(project, data),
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
