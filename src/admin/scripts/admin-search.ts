// The admin's Ctrl K search: one box for projects, videos, articles, jobs and
// pages (GET /admin/dev-api/search). Arrow keys move, Enter opens.
import { devCall, esc } from "./dev-actions";

const dialog = document.getElementById("admin-search") as HTMLDialogElement | null;
const input = document.getElementById("admin-search-q") as HTMLInputElement | null;
const list = document.getElementById("admin-search-results");

if (dialog && input && list) {
  let selected = 0;
  let timer = 0;
  let seq = 0;

  const options = () => Array.from(list.querySelectorAll<HTMLLIElement>("li[role=option]"));
  const select = (i: number) => {
    const opts = options();
    if (!opts.length) return;
    selected = (i + opts.length) % opts.length;
    opts.forEach((o, n) => o.setAttribute("aria-selected", String(n === selected)));
    opts[selected].scrollIntoView({ block: "nearest" });
    input.setAttribute("aria-activedescendant", opts[selected].id);
  };

  async function run() {
    const mine = ++seq;
    try {
      const { results } = await devCall("search", undefined, "GET", `?q=${encodeURIComponent(input!.value)}`);
      if (mine !== seq) return;
      list!.innerHTML = results.length
        ? results.map((r: { kind: string; title: string; sub?: string; href: string }, i: number) =>
            `<li role="option" id="search-opt-${i}" aria-selected="false"><a href="${esc(r.href)}"><span class="mw-kind">${esc(r.kind)}</span><span>${esc(r.title)}</span>${r.sub ? `<span class="mw-sub">${esc(r.sub)}</span>` : ""}</a></li>`).join("")
        : `<li class="mw-empty">Nothing matches “${esc(input!.value)}”.</li>`;
      select(0);
    } catch (e) {
      list!.innerHTML = `<li class="mw-empty">Search failed: ${esc((e as Error).message)}</li>`;
    }
  }

  const open = () => {
    if (dialog.open) return;
    dialog.showModal();
    input.select();
    run();
  };
  document.querySelectorAll("[data-open-search]").forEach((b) => b.addEventListener("click", open));
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); open(); }
    else if (e.key === "/" && !dialog.open && !(e.target as HTMLElement).closest("input, textarea, select, [contenteditable]")) { e.preventDefault(); open(); }
  });
  input.addEventListener("input", () => { clearTimeout(timer); timer = window.setTimeout(run, 120); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); select(selected + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); select(selected - 1); }
    else if (e.key === "Enter") {
      e.preventDefault();
      const a = options()[selected]?.querySelector("a");
      if (a) location.href = a.href;
    }
  });
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
}
