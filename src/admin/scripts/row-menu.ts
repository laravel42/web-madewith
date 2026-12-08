// The "More actions" menu on a list row: a <details> with links and buttons.
import { esc } from "./dev-actions";
import { icon } from "../lib/icons";

export function moreMenu(name: string, items: string[]): string {
  return `<details class="dv-more"><summary class="dv-button dv-sm dv-icon-btn" aria-label="More actions for ${esc(name)}">`
    + icon("ellipsis")
    + `</summary><div class="dv-menu">${items.join("")}</div></details>`;
}

/** Use as a capturing "toggle" listener: opening one menu closes the others. */
export function closeOtherMenus(e: Event) {
  const opened = e.target as HTMLDetailsElement;
  if (!opened.matches?.("details.dv-more") || !opened.open) return;
  document.querySelectorAll<HTMLDetailsElement>("details.dv-more[open]").forEach((d) => { if (d !== opened) d.open = false; });
}

// Clicking outside an open menu, or pressing Escape, closes it.
document.addEventListener("click", (e) => {
  if ((e.target as HTMLElement).closest("details.dv-more")) return;
  document.querySelectorAll<HTMLDetailsElement>("details.dv-more[open]").forEach((d) => { d.open = false; });
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  document.querySelectorAll<HTMLDetailsElement>("details.dv-more[open]").forEach((d) => { d.open = false; d.querySelector("summary")?.focus(); });
});
