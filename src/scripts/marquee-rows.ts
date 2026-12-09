import { expandForMarquee, marqueeDuration } from "../lib/marquee-rows";

const MOBILE_QUERY = "(max-width: 560px)";
const RESUME_MS = 1800;

export { expandForMarquee, marqueeDuration };

type RowState = {
  row: HTMLElement;
  destroy: () => void;
};
function loopWidth(row: HTMLElement) {
  const track = row.querySelector(".grid-slideshow__track");
  return track ? track.scrollWidth / 2 : 0;
}

// The track holds the cards twice, so scrollLeft and scrollLeft ± half show the same thing. A row
// rests between half/2 and 1.5·half, with room to swipe either way; it is moved back into that
// band only while nothing scrolls it (moving it mid-fling would stop the fling dead).
function recentred(left: number, half: number) {
  if (half <= 0) return left;
  if (left < half * 0.5) return left + half;
  if (left >= half * 1.5) return left - half;
  return left;
}

type Row = HTMLElement & { __marquee?: Controller };
type Controller = { setScroll: (left: number) => void; isOwn: () => boolean; busy: () => boolean };

/**
 * Touch: the browser scrolls the row itself (touch-action allows pan-x), with momentum and
 * rubber-banding, and the script only pauses autoplay and recentres when the row is still.
 * Mouse (a narrow desktop window): drag to scroll, a click after a drag does not open the card.
 */
function bindDrag(row: Row, mobile: MediaQueryList) {
  let lastSet = -1;
  let touching = false;
  let settleTimer = 0;
  let dragging = false;
  let moved = false;
  let startX = 0;
  let startScroll = 0;
  let pointerId: number | null = null;

  const setScroll = (left: number) => {
    row.scrollLeft = left;
    lastSet = row.scrollLeft;
  };
  // A scroll event the script caused (autoplay, recentring): the position is still the one it set.
  const isOwn = () => lastSet >= 0 && Math.abs(row.scrollLeft - lastSet) < 1.5;
  const interact = () => row.dispatchEvent(new CustomEvent("marquee-interact"));

  const settle = () => {
    window.clearTimeout(settleTimer);
    settleTimer = window.setTimeout(() => {
      if (touching || dragging) return;
      const half = loopWidth(row);
      const next = recentred(row.scrollLeft, half);
      if (next !== row.scrollLeft) setScroll(next);
    }, 140);
  };

  const onTouchStart = () => { touching = true; interact(); };
  const onTouchEnd = () => { touching = false; interact(); settle(); };

  const onDown = (e: PointerEvent) => {
    if (!mobile.matches) return;
    if (e.pointerType !== "mouse") { interact(); return; } // touch and pen scroll natively
    if (e.button > 0) return;
    dragging = true;
    moved = false;
    startX = e.clientX;
    startScroll = row.scrollLeft;
    pointerId = e.pointerId;
    interact();
  };

  const onMove = (e: PointerEvent) => {
    if (!dragging || e.pointerId !== pointerId) return;
    const dx = e.clientX - startX;
    if (!moved && Math.abs(dx) < 5) return;
    if (!moved) {
      moved = true;
      row.classList.add("is-dragging");
      row.setPointerCapture(e.pointerId);
    }
    setScroll(startScroll - dx);
    e.preventDefault();
    interact();
  };

  const endDrag = (e: PointerEvent) => {
    if (!dragging || e.pointerId !== pointerId) return;
    dragging = false;
    pointerId = null;
    row.classList.remove("is-dragging");
    try { row.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    interact();
    settle();
  };

  const onClick = (e: MouseEvent) => {
    if (!moved) return;
    e.preventDefault();
    e.stopPropagation();
    moved = false;
  };

  const onScroll = () => {
    if (isOwn()) return;
    interact();
    settle();
  };

  row.addEventListener("touchstart", onTouchStart, { passive: true });
  row.addEventListener("touchend", onTouchEnd, { passive: true });
  row.addEventListener("touchcancel", onTouchEnd, { passive: true });
  row.addEventListener("pointerdown", onDown);
  row.addEventListener("pointermove", onMove);
  row.addEventListener("pointerup", endDrag);
  row.addEventListener("pointercancel", endDrag);
  row.addEventListener("click", onClick, true);
  row.addEventListener("scroll", onScroll, { passive: true });

  row.__marquee = { setScroll, isOwn, busy: () => touching || dragging };

  return () => {
    window.clearTimeout(settleTimer);
    row.removeEventListener("touchstart", onTouchStart);
    row.removeEventListener("touchend", onTouchEnd);
    row.removeEventListener("touchcancel", onTouchEnd);
    row.removeEventListener("pointerdown", onDown);
    row.removeEventListener("pointermove", onMove);
    row.removeEventListener("pointerup", endDrag);
    row.removeEventListener("pointercancel", endDrag);
    row.removeEventListener("click", onClick, true);
    row.removeEventListener("scroll", onScroll);
    delete row.__marquee;
  };
}

function bindAutoplay(row: Row, mobile: MediaQueryList, reduceMotion: boolean) {
  const control = row.__marquee;
  const setScroll = control?.setScroll ?? ((left: number) => { row.scrollLeft = left; });
  // Start in the middle band (the same cards as position 0), so the first swipe can go either way.
  const centre = () => {
    const half = loopWidth(row);
    if (half > 0 && row.scrollLeft < half * 0.5) setScroll(row.scrollLeft + half);
  };
  if (reduceMotion) {
    if (mobile.matches) requestAnimationFrame(centre);
    return () => {};
  }

  const reverse = row.dataset.reverse === "true";
  let paused = false;
  let visible = true;
  let resumeTimer = 0;
  let last = performance.now();
  let raf = 0;
  let pos = -1; // sub-pixel position: scrollLeft rounds, so small steps are kept here

  const pause = () => {
    paused = true;
    pos = -1;
    window.clearTimeout(resumeTimer);
    resumeTimer = window.setTimeout(() => {
      paused = false;
      last = performance.now();
    }, RESUME_MS);
  };

  const onFocusIn = () => pause();
  row.addEventListener("marquee-interact", pause);
  row.addEventListener("focusin", onFocusIn);

  const io = new IntersectionObserver(
    ([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      if (visible) last = performance.now();
    },
    { rootMargin: "40px 0px", threshold: 0.05 },
  );

  const tick = (now: number) => {
    raf = requestAnimationFrame(tick);
    if (!mobile.matches || !visible || paused || control?.busy()) {
      last = now;
      return;
    }
    const half = loopWidth(row);
    if (half <= 0) {
      last = now;
      return;
    }
    const duration =
      parseFloat(getComputedStyle(row).getPropertyValue("--marquee-duration")) || 28;
    const speed = half / (duration * 1000);
    const dt = Math.min(64, now - last);
    last = now;
    if (pos < 0 || Math.abs(pos - row.scrollLeft) > 2) pos = row.scrollLeft;
    pos = recentred(pos + (reverse ? -1 : 1) * speed * dt, half);
    setScroll(pos);
  };

  const sync = () => {
    if (mobile.matches) {
      io.observe(row);
      centre();
      if (!raf) {
        last = performance.now();
        raf = requestAnimationFrame(tick);
      }
    } else {
      io.unobserve(row);
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    }
  };

  sync();
  mobile.addEventListener("change", sync);

  return () => {
    row.removeEventListener("marquee-interact", pause);
    row.removeEventListener("focusin", onFocusIn);
    window.clearTimeout(resumeTimer);
    mobile.removeEventListener("change", sync);
    io.disconnect();
    if (raf) cancelAnimationFrame(raf);
  };
}

/** Bind drag + autoplay on existing `[data-marquee-row]` nodes under `root`. */
export function bindAllMarqueeRows(root: ParentNode = document): () => void {
  const mobile = window.matchMedia(MOBILE_QUERY);
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const states: RowState[] = [];

  for (const row of root.querySelectorAll<HTMLElement>("[data-marquee-row]")) {
    if (row.dataset.marqueeBound === "true") continue;
    row.dataset.marqueeBound = "true";
    const unDrag = bindDrag(row, mobile);
    const unPlay = bindAutoplay(row, mobile, reduceMotion);
    states.push({
      row,
      destroy: () => {
        unDrag();
        unPlay();
        delete row.dataset.marqueeBound;
      },
    });
  }

  return () => {
    for (const s of states) s.destroy();
  };
}

function wrapItem(node: Node): HTMLElement {
  const item = document.createElement("div");
  item.className = "grid-slideshow__item";
  item.appendChild(node);
  return item;
}

function buildSet(nodes: HTMLElement[], decorative: boolean): HTMLElement {
  const set = document.createElement("div");
  set.className = "grid-slideshow__set";
  if (decorative) {
    set.setAttribute("aria-hidden", "true");
    for (const node of nodes) {
      const clone = node.cloneNode(true) as HTMLElement;
      for (const link of clone.querySelectorAll("a")) link.tabIndex = -1;
      if (clone instanceof HTMLAnchorElement) clone.tabIndex = -1;
      set.appendChild(wrapItem(clone));
    }
  } else {
    for (const node of nodes) set.appendChild(wrapItem(node));
  }
  return set;
}

/**
 * Render a 2-row drag/autoplay marquee into `host` from source elements.
 * Source nodes are cloned — originals stay put for catalog filtering.
 */
export function renderTwoRowMarquee(host: HTMLElement, sources: HTMLElement[]): () => void {
  host.replaceChildren();
  host.classList.add("grid-slideshow");

  if (sources.length === 0) {
    host.classList.remove("is-active");
    return () => {};
  }

  const rowA = expandForMarquee(sources.filter((_, i) => i % 2 === 0));
  const rowB = expandForMarquee(sources.filter((_, i) => i % 2 === 1));
  const rows = [rowA, rowB].filter((row) => row.length > 0);

  for (const [rowIndex, rowSources] of rows.entries()) {
    const row = document.createElement("div");
    row.className = "grid-slideshow__row" + (rowIndex === 1 ? " grid-slideshow__row--reverse" : "");
    row.dataset.marqueeRow = "";
    if (rowIndex === 1) row.dataset.reverse = "true";
    row.style.setProperty("--marquee-duration", marqueeDuration(rowSources.length));

    const track = document.createElement("div");
    track.className = "grid-slideshow__track";

    const templates = rowSources.map((el) => el.cloneNode(true) as HTMLElement);
    track.appendChild(buildSet(templates, false));
    track.appendChild(buildSet(templates, true));
    row.appendChild(track);
    host.appendChild(row);
  }

  host.classList.add("is-active");
  return bindAllMarqueeRows(host);
}

/**
 * Keep a card grid + marquee host in sync for mobile viewports.
 * Source nodes are cloned — originals stay put for filtering/pagination.
 */
export function syncCatalogMarquee(
  grid: HTMLElement,
  host: HTMLElement,
  cards: HTMLElement[],
  previousDestroy?: () => void,
): () => void {
  previousDestroy?.();

  const mobile = window.matchMedia(MOBILE_QUERY);
  if (!mobile.matches) {
    host.classList.remove("is-active");
    host.replaceChildren();
    grid.classList.remove("is-marquee-source");
    return () => {};
  }

  const visible = cards.filter((c) => !c.hidden);
  if (visible.length === 0) {
    host.classList.remove("is-active");
    host.replaceChildren();
    grid.classList.remove("is-marquee-source");
    return () => {};
  }

  grid.classList.add("is-marquee-source");
  return renderTwoRowMarquee(host, visible);
}

/** Alias for non-catalog grids (blog, video, strips). */
export const syncGridMarquee = syncCatalogMarquee;
