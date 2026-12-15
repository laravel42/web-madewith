// Every blog article and video page the site has ever published, with where to
// send a visitor if that page goes away: { "/blog/slug/": "/svelte/", ... }.
//
// Blog articles get deleted (weak or off-topic pieces) and video pages drop out
// when the relevance rules tighten or a video leaves YouTube. Without this, their
// URLs would 404 and lose whatever search traffic and links they had. The
// [...redirect] route renders a redirect page for each ledger entry the build no
// longer produces, and records the pages it does produce, so the ledger only
// grows. The nightly job commits it with the content.
import fs from "node:fs";

export const LEDGER_FILE = "src/config/published-content.json";

export function readLedger(root) {
  try {
    return new Map(Object.entries(JSON.parse(fs.readFileSync(new URL(LEDGER_FILE, root), "utf8"))));
  } catch {
    return new Map();
  }
}

// One entry per line, sorted, so a commit shows only what changed.
export function writeLedger(root, map) {
  const keys = [...map.keys()].sort();
  const body = keys.map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(map.get(k))}`).join(",\n");
  fs.writeFileSync(new URL(LEDGER_FILE, root), `{\n${body}\n}\n`);
}

const VIDEO_ID = /-([A-Za-z0-9_-]{11})\/$/;

/**
 * Redirects for ledger pages the current build does not produce.
 * `current` maps each live blog/video path to its fallback; a removed video whose
 * id is still live under another slug goes to that page instead of the fallback.
 */
export function removedContentRedirects(ledger, current) {
  const liveVideoById = new Map();
  for (const path of current.keys()) {
    const m = path.startsWith("/video/") && path.match(VIDEO_ID);
    if (m) liveVideoById.set(m[1], path);
  }
  const redirects = new Map();
  for (const [path, fallback] of ledger) {
    if (current.has(path)) continue;
    const m = path.startsWith("/video/") && path.match(VIDEO_ID);
    const to = (m && liveVideoById.get(m[1])) || fallback;
    if (to && to !== path) redirects.set(path, to);
  }
  // A fallback that was itself removed later (an old slug → an article since deleted → its
  // gallery) would make a redirect chain: send each straight to where the chain ends.
  for (const [path, to] of redirects) {
    let end = to;
    const seen = new Set([path]);
    while (redirects.has(end) && !seen.has(end)) { seen.add(end); end = redirects.get(end); }
    if (end !== to && end !== path) redirects.set(path, end);
  }
  return redirects;
}
