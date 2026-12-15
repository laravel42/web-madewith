// The "More actions" menu on a list row: a <details> with links and buttons.
import { esc } from "./dev-actions";
import { icon } from "../lib/icons";

export function moreMenu(name: string, items: string[]): string {
  return `<details class="dv-more"><summary class="dv-button dv-sm dv-icon-btn" aria-label="More actions for ${esc(name)}">`
    + icon("ellipsis")
    + `</summary><div class="dv-menu">${items.join("")}</div></details>`;
}

// The table sits in .dt-scroll (overflow-x: auto, which also clips vertically). A menu
// that is position:absolute is cut off there, so an open row menu is pinned to the
// viewport, under the button, or above it when the window has no room below.
function clipped(el: HTMLElement): boolean {
  for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
    const s = getComputedStyle(node);
    if (s.overflowX !== "visible" || s.overflowY !== "visible") return true;
  }
  return false;
}

function clearMenu(details: HTMLDetailsElement) {
  const menu = details.querySelector<HTMLElement>(":scope > .dv-menu");
  if (!menu) return;
  menu.style.position = "";
  menu.style.left = "";
  menu.style.right = "";
  menu.style.top = "";
  menu.style.bottom = "";
}

function placeMenu(details: HTMLDetailsElement) {
  const menu = details.querySelector<HTMLElement>(":scope > .dv-menu");
  const summary = details.querySelector("summary");
  if (!menu || !summary || !clipped(details)) { if (menu) clearMenu(details); return; }
  menu.style.position = "fixed";
  menu.style.right = "auto";
  menu.style.bottom = "auto";
  const trigger = summary.getBoundingClientRect();
  const gap = 4;
  const width = menu.offsetWidth;
  const height = menu.offsetHeight;
  const left = Math.max(8, Math.min(trigger.right - width, window.innerWidth - width - 8));
  const roomBelow = window.innerHeight - trigger.bottom - gap;
  const top = roomBelow >= height || roomBelow >= trigger.top ? trigger.bottom + gap : Math.max(8, trigger.top - gap - height);
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
}

/** Use as a capturing "toggle" listener: opening one menu closes the others. */
export function closeOtherMenus(e: Event) {
  const opened = e.target as HTMLDetailsElement;
  if (!opened.matches?.("details.dv-more")) return;
  if (!opened.open) { clearMenu(opened); return; }
  document.querySelectorAll<HTMLDetailsElement>("details.dv-more[open]").forEach((d) => { if (d !== opened) d.open = false; });
  placeMenu(opened);
}

window.addEventListener("resize", () => {
  document.querySelectorAll<HTMLDetailsElement>("details.dv-more[open]").forEach(placeMenu);
});
document.addEventListener("scroll", () => {
  document.querySelectorAll<HTMLDetailsElement>("details.dv-more[open]").forEach(placeMenu);
}, true);

// Clicking outside an open menu, or pressing Escape, closes it.
document.addEventListener("click", (e) => {
  if ((e.target as HTMLElement).closest("details.dv-more")) return;
  document.querySelectorAll<HTMLDetailsElement>("details.dv-more[open]").forEach((d) => { d.open = false; });
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  document.querySelectorAll<HTMLDetailsElement>("details.dv-more[open]").forEach((d) => { d.open = false; d.querySelector("summary")?.focus(); });
});
