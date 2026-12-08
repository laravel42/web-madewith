// A data table like the shadcn admin kit's product list (components/ecommerce/
// product-list-1.tsx): underline tabs, a filter row (search, dropdown filters,
// "Manage table" for the visible columns), sortable headers on a tinted header
// row, a round "…" menu per row, 20-row pages, optional row selection with a
// bulk bar. Rows come from an array (sorted and filtered here) or from `load`
// (the server pages, sorts and filters).
import { esc } from "./dev-actions";
import { PAGE_SIZE, drawPager } from "./table-pager";
import { closeOtherMenus } from "./row-menu";
import { icon } from "../lib/icons";

export type Query = { q: string; tab: string; filters: Record<string, string>; sort: string; dir: "asc" | "desc"; page: number };
export type Column<T> = {
  key: string;
  label: string;
  render: (row: T) => string;
  /** Sort value for client-side rows; for server rows any truthy value marks the column sortable. */
  sort?: ((row: T) => string | number) | true;
  /** Hidden until switched on in "Manage table". */
  hidden?: boolean;
  /** Cannot be switched off (the name column). */
  fixed?: boolean;
  align?: "right";
  className?: string;
};
export type Filter<T> = { key: string; label: string; options: Array<[string, string]>; test?: (row: T, value: string) => boolean };
export type Tab<T> = { key: string; label: string; count?: number; test?: (row: T) => boolean };
export type Bulk = { label: (n: number) => string; danger?: boolean; tabs?: string[]; run: (keys: string[]) => void };

export type TableOptions<T> = {
  id: string;
  mount: HTMLElement;
  columns: Column<T>[];
  rowKey: (row: T) => string;
  search?: { placeholder: string; text?: (row: T) => string };
  filters?: Filter<T>[];
  tabs?: Tab<T>[];
  rows?: T[];
  load?: (q: Query) => Promise<{ rows: T[]; total: number }>;
  actions?: (row: T) => string[];
  bulk?: Bulk[];
  onRowClick?: (row: T) => void;
  empty?: (q: Query) => string;
  initial?: Partial<Query>;
  /** Called after each render (wire buttons in the new rows). */
  after?: (body: HTMLElement) => void;
  /** Text under the filter row (counts, a note). */
  note?: (q: Query, total: number) => string;
};

export function createTable<T>(o: TableOptions<T>) {
  const state: Query = { q: "", tab: o.tabs?.[0]?.key ?? "", filters: {}, sort: "", dir: "desc", page: 0, ...o.initial };
  const selected = new Set<string>();
  let hiddenCols = new Set(o.columns.filter((c) => c.hidden).map((c) => c.key));
  try {
    const saved = JSON.parse(localStorage.getItem(`mw-table-${o.id}`) || "null");
    if (Array.isArray(saved)) hiddenCols = new Set(saved);
  } catch { /* storage blocked */ }
  let current: T[] = [];
  let total = 0;
  let seq = 0;
  let timer = 0;

  o.mount.classList.add("dt");
  o.mount.innerHTML = `
    ${o.tabs ? `<nav class="dt-tabs" aria-label="Views">${o.tabs.map((t) => `<button type="button" data-tab="${esc(t.key)}">${esc(t.label)}${t.count !== undefined ? `<span>${t.count.toLocaleString("en-US")}</span>` : ""}</button>`).join("")}</nav>` : ""}
    <div class="dt-toolbar">
      <div class="dt-filters">
        ${o.search ? `<label class="dt-search">${icon("search", "size-4")}<span class="sr-only">${esc(o.search.placeholder)}</span><input type="search" placeholder="${esc(o.search.placeholder)}" value="${esc(state.q)}"></label>` : ""}
        ${(o.filters ?? []).map((f) => `<label class="dt-select"><span class="sr-only">${esc(f.label)}</span><select data-filter="${esc(f.key)}"><option value="">${esc(f.label)}</option>${f.options.map(([v, l]) => `<option value="${esc(v)}"${state.filters[f.key] === v ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>${icon("chevron-down", "size-4 opacity-50")}</label>`).join("")}
        <button type="button" class="dt-reset" hidden>Reset ${icon("x", "size-4")}</button>
      </div>
      <details class="dv-more dt-manage">
        <summary class="dt-manage-btn">${icon("list-filter", "size-4")}Manage table</summary>
        <div class="dv-menu" role="menu">
          <div class="dt-menu-label">Columns</div>
          ${o.columns.filter((c) => c.label && !c.fixed).map((c) => `<button type="button" role="menuitemcheckbox" data-col="${esc(c.key)}">${icon("check", "size-4 dt-tick")}${esc(c.label)}</button>`).join("")}
        </div>
      </details>
    </div>
    <p class="dt-note" hidden></p>
    <div class="dt-bulk" hidden><strong></strong>${(o.bulk ?? []).map((b, i) => `<button type="button" class="dt-bulk-btn${b.danger ? " dt-danger" : ""}" data-bulk="${i}"></button>`).join("")}<button type="button" class="dt-clear">Clear selection</button></div>
    <div class="dt-scroll"><table class="dt-table" data-pager="server"><thead></thead><tbody></tbody></table></div>
    <nav class="dv-pager dt-pager" aria-label="Pages" hidden></nav>`;

  const $ = <E extends Element>(sel: string) => o.mount.querySelector<E>(sel)!;
  const thead = $<HTMLElement>("thead");
  const tbody = $<HTMLElement>("tbody");
  const pager = $<HTMLElement>(".dt-pager");
  const bulkBar = $<HTMLElement>(".dt-bulk");
  const cols = () => o.columns.filter((c) => c.fixed || !hiddenCols.has(c.key));

  function header() {
    const all = current.length > 0 && current.every((r) => selected.has(o.rowKey(r)));
    thead.innerHTML = `<tr>${o.bulk ? `<th class="dt-check"><input type="checkbox" aria-label="Select all on this page"${all ? " checked" : ""}></th>` : ""}${cols().map((c) => {
      const label = esc(c.label);
      if (!c.sort) return `<th class="${c.align === "right" ? "text-right" : ""}">${label}</th>`;
      const on = state.sort === c.key;
      return `<th class="${c.align === "right" ? "text-right" : ""}" aria-sort="${on ? (state.dir === "asc" ? "ascending" : "descending") : "none"}"><button type="button" class="dt-sort${on ? " dt-sorted" : ""}" data-sort="${esc(c.key)}">${label}${icon("chevron-down", `size-3 transition-transform${on && state.dir === "asc" ? " rotate-180" : ""}`)}</button></th>`;
    }).join("")}${o.actions ? `<th class="dt-actions"><span class="sr-only">Actions</span></th>` : ""}</tr>`;
  }

  function body() {
    const span = cols().length + (o.bulk ? 1 : 0) + (o.actions ? 1 : 0);
    tbody.innerHTML = current.length
      ? current.map((r) => {
          const key = o.rowKey(r);
          const menu = o.actions?.(r);
          return `<tr data-key="${esc(key)}"${o.onRowClick ? ' tabindex="0"' : ""}>${o.bulk ? `<td class="dt-check"><input type="checkbox" aria-label="Select" data-select="${esc(key)}"${selected.has(key) ? " checked" : ""}></td>` : ""}${cols().map((c) => `<td class="${[c.align === "right" ? "text-right tabular-nums" : "", c.className ?? ""].join(" ").trim()}">${c.render(r)}</td>`).join("")}${menu ? `<td class="dt-actions"><details class="dv-more"><summary class="dt-row-menu" aria-label="Actions">${icon("ellipsis", "size-4")}</summary><div class="dv-menu">${menu.join("")}</div></details></td>` : ""}</tr>`;
        }).join("")
      : `<tr><td colspan="${span}" class="dt-empty">${o.empty?.(state) ?? "Nothing matches."}</td></tr>`;
    o.after?.(tbody);
  }

  function chrome() {
    o.mount.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === state.tab)));
    o.mount.querySelectorAll<HTMLButtonElement>("[data-col]").forEach((b) => b.setAttribute("aria-checked", String(!hiddenCols.has(b.dataset.col!))));
    const filtered = !!state.q || Object.values(state.filters).some(Boolean);
    $<HTMLButtonElement>(".dt-reset").hidden = !filtered;
    const note = $<HTMLElement>(".dt-note");
    const text = o.note?.(state, total) ?? "";
    note.hidden = !text;
    note.textContent = text;
    const visibleBulk = (o.bulk ?? []).map((b) => !b.tabs || b.tabs.includes(state.tab));
    bulkBar.hidden = selected.size === 0 || !visibleBulk.some(Boolean);
    bulkBar.querySelector("strong")!.textContent = `${selected.size.toLocaleString("en-US")} selected`;
    bulkBar.querySelectorAll<HTMLButtonElement>("[data-bulk]").forEach((b) => {
      const i = Number(b.dataset.bulk);
      b.hidden = !visibleBulk[i];
      b.textContent = o.bulk![i].label(selected.size);
    });
    drawPager(pager, state.page, total, (p) => { state.page = p; refresh(); o.mount.scrollIntoView({ block: "start" }); });
  }

  async function refresh() {
    const mine = ++seq;
    if (o.load) {
      tbody.style.opacity = "0.6";
      const r = await o.load({ ...state });
      if (mine !== seq) return;
      tbody.style.opacity = "";
      current = r.rows;
      total = r.total;
    } else {
      const needle = state.q.trim().toLowerCase();
      const tab = o.tabs?.find((t) => t.key === state.tab);
      let rows = (o.rows ?? []).filter((r) =>
        (!tab?.test || tab.test(r))
        && (!needle || (o.search?.text?.(r) ?? "").toLowerCase().includes(needle))
        && (o.filters ?? []).every((f) => !state.filters[f.key] || (f.test ? f.test(r, state.filters[f.key]) : String((r as Record<string, unknown>)[f.key] ?? "") === state.filters[f.key])));
      const col = o.columns.find((c) => c.key === state.sort);
      if (col && typeof col.sort === "function") {
        const get = col.sort;
        const dir = state.dir === "asc" ? 1 : -1;
        rows = [...rows].sort((a, b) => { const x = get(a), y = get(b); return (x < y ? -1 : x > y ? 1 : 0) * dir; });
      }
      total = rows.length;
      state.page = Math.min(state.page, Math.max(0, Math.ceil(total / PAGE_SIZE) - 1));
      current = rows.slice(state.page * PAGE_SIZE, (state.page + 1) * PAGE_SIZE);
    }
    header();
    body();
    chrome();
  }

  const fromFirst = () => { state.page = 0; refresh(); };
  o.mount.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const tab = t.closest<HTMLElement>("[data-tab]");
    if (tab) { state.tab = tab.dataset.tab!; selected.clear(); fromFirst(); return; }
    const sort = t.closest<HTMLElement>("[data-sort]");
    if (sort) {
      const k = sort.dataset.sort!;
      state.dir = state.sort === k && state.dir === "desc" ? "asc" : "desc";
      state.sort = k;
      fromFirst();
      return;
    }
    const col = t.closest<HTMLElement>("[data-col]");
    if (col) {
      const k = col.dataset.col!;
      hiddenCols.has(k) ? hiddenCols.delete(k) : hiddenCols.add(k);
      try { localStorage.setItem(`mw-table-${o.id}`, JSON.stringify([...hiddenCols])); } catch { /* storage blocked */ }
      refresh();
      return;
    }
    if (t.closest(".dt-reset")) {
      state.q = "";
      state.filters = {};
      const input = o.mount.querySelector<HTMLInputElement>(".dt-search input");
      if (input) input.value = "";
      o.mount.querySelectorAll<HTMLSelectElement>("[data-filter]").forEach((s) => { s.value = ""; });
      fromFirst();
      return;
    }
    const bulk = t.closest<HTMLElement>("[data-bulk]");
    if (bulk) { o.bulk![Number(bulk.dataset.bulk)].run([...selected]); return; }
    if (t.closest(".dt-clear")) { selected.clear(); refresh(); return; }
    if (o.onRowClick && !t.closest("a, button, input, details, summary, select")) {
      const tr = t.closest<HTMLTableRowElement>("tbody tr[data-key]");
      const row = tr && current.find((r) => o.rowKey(r) === tr.dataset.key);
      if (row) {
        tbody.querySelectorAll("tr[aria-selected]").forEach((x) => x.removeAttribute("aria-selected"));
        tr!.setAttribute("aria-selected", "true");
        o.onRowClick(row);
      }
    }
  });
  o.mount.addEventListener("keydown", (e) => {
    const tr = (e.target as HTMLElement).closest<HTMLTableRowElement>("tbody tr[data-key]");
    if (tr && e.key === "Enter" && e.target === tr) tr.click();
  });
  o.mount.addEventListener("change", (e) => {
    const t = e.target as HTMLInputElement | HTMLSelectElement;
    if (t.matches("[data-filter]")) { state.filters[t.dataset.filter!] = t.value; selected.clear(); fromFirst(); return; }
    if (t.matches("thead input[type=checkbox]")) {
      current.forEach((r) => ((t as HTMLInputElement).checked ? selected.add(o.rowKey(r)) : selected.delete(o.rowKey(r))));
      body();
      chrome();
      return;
    }
    if (t.matches("[data-select]")) {
      (t as HTMLInputElement).checked ? selected.add(t.dataset.select!) : selected.delete(t.dataset.select!);
      header();
      chrome();
    }
  });
  o.mount.querySelector<HTMLInputElement>(".dt-search input")?.addEventListener("input", (e) => {
    state.q = (e.target as HTMLInputElement).value;
    clearTimeout(timer);
    timer = window.setTimeout(fromFirst, o.load ? 250 : 120);
  });
  o.mount.addEventListener("toggle", closeOtherMenus, true);

  refresh();
  return {
    refresh,
    state,
    selected,
    /** Replace the client-side rows (after an action) and redraw. */
    setRows(rows: T[]) { o.rows = rows; refresh(); },
    setTabCount(key: string, count: number) {
      const span = o.mount.querySelector(`[data-tab="${CSS.escape(key)}"] span`);
      if (span) span.textContent = count.toLocaleString("en-US");
    },
  };
}

/** The "Updated" column: today as a time, this year as "8 Dec", older with the year; the full
 *  date and time on hover. Takes an ISO date or epoch milliseconds; empty shows a dash. */
export function updatedCell(value?: string | number | null): string {
  if (value === undefined || value === null || value === "") return `<span class="dt-muted">—</span>`;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return `<span class="dt-muted">—</span>`;
  const now = new Date();
  const text = d.toDateString() === now.toDateString()
    ? `Today ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`
    : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
  return `<span class="dt-muted" title="${esc(d.toLocaleString("en-GB", { dateStyle: "full", timeStyle: "short" }))}">${esc(text)}</span>`;
}

/** Sort value for an "Updated" cell: epoch milliseconds (0 when unknown). */
export const updatedSort = (value?: string | number | null): number => (value ? new Date(value).getTime() || 0 : 0);
