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

/** Page numbers to link from a pager: first, last, and a window around the current page. */
export function pagerNumbers(current: number, count: number): number[] {
  return [...new Set([1, current - 2, current - 1, current, current + 1, current + 2, count])]
    .filter((n) => n >= 1 && n <= count)
    .sort((a, b) => a - b);
}
