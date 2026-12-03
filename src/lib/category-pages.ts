import { CATEGORY_DEFS } from "../config/categories";
import { getCatalog, type CatalogData, type Project } from "./catalog";

/**
 * Landing page per technology × category: /<tech>/<category>/ (e.g.
 * /laravel/dashboards/). These are the pages that match what people search —
 * "open-source Laravel admin dashboard" — where the gallery's `?tag=` filters
 * are client-side and canonicalise back to the gallery.
 */

/** Below this many projects a category page would be thin; link to the filter instead. */
export const MIN_CATEGORY_PAGE = 3;
/** Projects listed on a category page (the rest are one click away in the gallery). */
export const CATEGORY_PAGE_LIMIT = 60;

const DEF_BY_LABEL = new Map(CATEGORY_DEFS.map((c) => [c.label, c]));

/** "AI & ML" → "ai-ml", "UI Kits" → "ui-kits", "E-commerce" → "e-commerce". */
export function categorySlug(label: string): string {
  return label.toLowerCase().replace(/&/g, " ").replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

export function categoryNoun(label: string): string {
  return DEF_BY_LABEL.get(label)?.noun ?? `${label.toLowerCase()} projects`;
}

export interface CategoryPage {
  label: string;
  slug: string;
  count: number;
}

const pagesCache = new WeakMap<CatalogData, CategoryPage[]>();

/** The category pages a gallery has: pickable categories with enough projects, largest first. */
export function categoryPages(data: CatalogData): CategoryPage[] {
  const cached = pagesCache.get(data);
  if (cached) return cached;
  const counts = new Map<string, number>();
  for (const p of data.projects) counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
  const pages = CATEGORY_DEFS.filter((c) => !c.hidden)
    .map((c) => ({ label: c.label, slug: categorySlug(c.label), count: counts.get(c.label) ?? 0 }))
    .filter((c) => c.count >= MIN_CATEGORY_PAGE)
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  pagesCache.set(data, pages);
  return pages;
}

/** Link for a category inside a gallery: its landing page when it has one, else the gallery filter. */
export function categoryHref(themeSlug: string, label: string): string {
  const page = categoryPages(getCatalog(themeSlug)).find((c) => c.label === label);
  return page ? `/${themeSlug}/${page.slug}/` : `/${themeSlug}/?tag=${encodeURIComponent(label)}`;
}

/** A gallery's projects in one category, most-starred first. */
export function projectsInCategory(data: CatalogData, label: string): Project[] {
  return data.projects.filter((p) => p.category === label).sort((a, b) => b.stars - a.stars);
}
