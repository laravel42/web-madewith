// Facts in a gallery footer's tables come from the catalog, not from the text.
//
// The footers (src/data/config/<slug>.json, footerMd) are written by a model and saved once, so
// a ranking table there freezes a category and a star count that the catalog later changes:
// freeCodeCamp was "Docs" in React's table and "Apps" on its card and page. At build time every
// table row that links to a project page gets its Category and stars cells from that project's
// record, so the table, the cards, the project page and the JSON-LD say the same thing.

export interface FactSource {
  category?: string;
  stars?: number;
}

const PROJECT_LINK = /\]\((\/[a-z0-9-]+\/project\/[^/)\s]+\/)\)/i;

function cells(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|");
}

function row(parts: string[]): string {
  return `|${parts.join("|")}|`;
}

/** Rewrites the Category and stars columns of Markdown tables whose rows link to a project page.
 * `lookup` gets the project page path (`/react/project/freecodecamp/`). Rows without a link, or
 * with a link the catalog does not know, stay as written. */
export function syncFactTables(md: string, lookup: (path: string) => FactSource | undefined): { md: string; changed: number } {
  const lines = md.split("\n");
  let changed = 0;
  for (let i = 0; i + 1 < lines.length; i++) {
    if (!lines[i].trim().startsWith("|") || !/^\s*\|?\s*:?-{3,}/.test(lines[i + 1])) continue;
    const header = cells(lines[i]).map((h) => h.trim().toLowerCase());
    const catCol = header.findIndex((h) => h === "category");
    const starCol = header.findIndex((h) => /\bstars\b/.test(h));
    if (catCol < 0 && starCol < 0) continue;
    for (let j = i + 2; j < lines.length && lines[j].trim().startsWith("|"); j++) {
      const parts = cells(lines[j]);
      const link = lines[j].match(PROJECT_LINK);
      const p = link ? lookup(link[1]) : undefined;
      if (!p) continue;
      const before = row(parts);
      if (catCol >= 0 && catCol < parts.length && p.category) parts[catCol] = ` ${p.category} `;
      if (starCol >= 0 && starCol < parts.length && typeof p.stars === "number") parts[starCol] = ` ${p.stars.toLocaleString("en-US")} `;
      const after = row(parts);
      if (after !== before) {
        lines[j] = after;
        changed++;
      }
    }
  }
  return { md: lines.join("\n"), changed };
}
