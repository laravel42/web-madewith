// 20-row pages for every table in the admin.
//
// autoPageTables() pages each <table> under <main>, including tables a script
// adds later. A pager watches its <tbody>: when a filter hides rows (the
// `hidden` attribute) it goes back to page 1; when a script redraws the rows it
// keeps the page if the row count is unchanged (a periodic refresh), else goes
// back to page 1. Rows off the current page get the class dv-paged-out, never
// `hidden`, so filters and paging do not fight. A table with data-pager="off"
// (or "server", paged by its page's own code) is left alone.

export const PAGE_SIZE = 20;

/** Draw Prev/Next controls into `nav` for `total` rows; `onPage` gets the new page (0-based). */
export function drawPager(nav: HTMLElement, page: number, total: number, onPage: (page: number) => void) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  nav.hidden = total <= PAGE_SIZE;
  if (nav.hidden) { nav.innerHTML = ""; return; }
  const from = page * PAGE_SIZE + 1;
  const to = Math.min(total, from + PAGE_SIZE - 1);
  const n = (v: number) => v.toLocaleString("en-US");
  nav.innerHTML = `
    <span class="dv-pager-range">${n(from)}–${n(to)} of ${n(total)}</span>
    <button type="button" data-go="first" aria-label="First page" ${page === 0 ? "disabled" : ""}>«</button>
    <button type="button" data-go="prev" ${page === 0 ? "disabled" : ""}>‹ Prev</button>
    <span class="dv-pager-page">Page ${n(page + 1)} of ${n(pages)}</span>
    <button type="button" data-go="next" ${page >= pages - 1 ? "disabled" : ""}>Next ›</button>
    <button type="button" data-go="last" aria-label="Last page" ${page >= pages - 1 ? "disabled" : ""}>»</button>`;
  nav.onclick = (e) => {
    const go = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-go]")?.dataset.go;
    if (!go) return;
    const next = go === "first" ? 0 : go === "prev" ? page - 1 : go === "next" ? page + 1 : pages - 1;
    onPage(Math.max(0, Math.min(pages - 1, next)));
  };
}

/** A pager <nav> placed after the table (or after its scrolling wrapper). */
export function pagerNav(table: HTMLElement, label = "Table pages"): HTMLElement {
  const nav = document.createElement("nav");
  nav.className = "dv-pager";
  nav.setAttribute("aria-label", label);
  nav.hidden = true;
  const anchor = table.closest(".overflow-x-auto, .mw-scroll") ?? table;
  anchor.after(nav);
  return nav;
}

export function pageTable(table: HTMLTableElement) {
  if (table.dataset.paged || table.dataset.pager === "off" || table.dataset.pager === "server") return;
  const tbody = table.tBodies[0];
  if (!tbody) return;
  table.dataset.paged = "1";
  const nav = pagerNav(table);
  const scroller = table.closest<HTMLElement>(".overflow-x-auto, .mw-scroll");
  let page = 0;
  let lastCount = -1;
  let queued = false;

  const show = () => {
    const visible = Array.from(tbody.rows).filter((r) => !r.hidden);
    const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
    page = Math.min(page, pages - 1);
    const start = page * PAGE_SIZE;
    const onPage = new Set(visible.slice(start, start + PAGE_SIZE));
    for (const r of Array.from(tbody.rows)) r.classList.toggle("dv-paged-out", !r.hidden && !onPage.has(r));
    drawPager(nav, page, visible.length, (p) => {
      page = p;
      show();
      if (scroller) scroller.scrollTop = 0;
      if (table.getBoundingClientRect().top < 80) table.scrollIntoView({ block: "start" });
    });
  };
  const schedule = (reset: boolean) => {
    if (reset) page = 0;
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; show(); });
  };
  new MutationObserver((records) => {
    let filtered = false, redrawn = false;
    for (const r of records) {
      if (r.type === "attributes") filtered = true;
      else if (r.target === tbody) redrawn = true;
    }
    if (!filtered && !redrawn) return;
    const count = tbody.rows.length;
    schedule(filtered || count !== lastCount);
    lastCount = count;
  }).observe(tbody, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  lastCount = tbody.rows.length;
  show();
}

/** Page every table under <main>, now and whenever a script adds one. */
export function autoPageTables() {
  const main = document.querySelector("main");
  if (!main) return;
  main.querySelectorAll("table").forEach((t) => pageTable(t));
  new MutationObserver((records) => {
    for (const r of records) for (const node of Array.from(r.addedNodes)) {
      if (!(node instanceof HTMLElement)) continue;
      if (node instanceof HTMLTableElement) pageTable(node);
      else node.querySelectorAll?.("table").forEach((t) => pageTable(t));
    }
  }).observe(main, { childList: true, subtree: true });
}
