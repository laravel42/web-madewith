import { blogCardCoverHtml } from "./blog-card-cover";

/** One card of the /blog/ grid. Used by the server render (so the first page
 *  is in the HTML and nothing shifts when the script takes over) and by the
 *  client filter/pager, so both produce identical markup. */
export type BlogIndexCardItem = {
  href: string;
  title: string;
  excerpt: string;
  category: string;
  primaryTechnology: string;
  tech: { accentCover: string; accentInk: string; accentOnLight: string };
  avatarStyle: string;
  authorInitial: string;
  author: string;
  date: string;
  dateLabel: string;
  readMin: number | string;
};

export function blogIndexCardHtml(item: BlogIndexCardItem, index = 0): string {
  const cover = blogCardCoverHtml(item, { variant: (index % 3) as 0 | 1 | 2 });
  return `<article class="blog-index-card">
        <a href="${item.href}">
          ${cover}
          <div class="blog-index-card-body">
            <div class="blog-index-card-stack" style="color:${item.tech.accentOnLight}">${item.primaryTechnology}</div>
            <p class="blog-index-card-excerpt">${item.excerpt}</p>
            <div class="blog-index-card-meta">
              <span style="${item.avatarStyle}">${item.authorInitial}</span>${item.author} · <time datetime="${item.date}">${item.dateLabel}</time> · ${item.readMin} min
            </div>
          </div>
        </a>
      </article>`;
}
