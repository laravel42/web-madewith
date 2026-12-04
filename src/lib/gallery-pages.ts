/**
 * Gallery pagination. A gallery page used to inline every project card — /react/
 * was ~22 MB of HTML, past the 15 MB Google reads and slow for every visitor.
 *
 * Now:
 *  - /<tech>/            the first GALLERY_PAGE_SIZE cards, plus links to the rest;
 *  - /<tech>/page/N/     static pages of GALLERY_PAGE_SIZE cards (crawlable, no JS);
 *  - /<tech>/cards/      every card as one noindex fragment, fetched by the gallery's
 *                        search/sort/filter engine the first time it needs them.
 */
export const GALLERY_PAGE_SIZE = 48;

export function galleryPageCount(total: number): number {
  return Math.max(1, Math.ceil(total / GALLERY_PAGE_SIZE));
}

export function galleryPageHref(themeSlug: string, page: number): string {
  return page <= 1 ? `/${themeSlug}/` : `/${themeSlug}/page/${page}/`;
}

/**
 * Page numbers the static pager links to. Crawlers follow these links, so they
 * decide how deep a listing page sits: with only first/last and ±2 around the
 * current page, page 10 of 17 was 5 clicks from the gallery home. Now:
 *  - up to 24 pages: every page (all one click from the home);
 *  - more: ~10 evenly spaced landmarks plus every page in the current block,
 *    so any page is at most two clicks from the home.
 */
export function pagerNumbers(current: number, count: number): number[] {
  if (count <= 24) return Array.from({ length: count }, (_, i) => i + 1);
  const step = Math.ceil(count / 10);
  const set = new Set<number>([1, count, current - 2, current - 1, current, current + 1, current + 2]);
  for (let n = step; n < count; n += step) set.add(n);
  const blockStart = Math.max(1, Math.floor(current / step) * step);
  for (let n = blockStart; n <= Math.min(count, blockStart + step); n++) set.add(n);
  return [...set].filter((n) => n >= 1 && n <= count).sort((a, b) => a - b);
}
