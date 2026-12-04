/**
 * Title and meta-description length limits. Search results cut titles around
 * 60 characters and descriptions around 160, so a page states its point first
 * and drops ornament (brand suffix, year) before anything gets truncated.
 */

export const TITLE_MAX = 60;
export const DESCRIPTION_MAX = 160;

/** The first candidate that fits, else the shortest one clipped at a word. */
export function fitTitle(candidates: string[], max = TITLE_MAX): string {
  const list = candidates.map((c) => c.trim()).filter(Boolean);
  const fit = list.find((c) => c.length <= max);
  if (fit) return fit;
  const shortest = list.reduce((a, b) => (b.length < a.length ? b : a), list[0] ?? "");
  return clipAtWord(shortest, max);
}

/**
 * Safety net for titles built elsewhere: drop a trailing " — Made with X"
 * brand suffix, then a "(2026)" year, then clip at a word.
 */
export function shortenTitle(title: string, max = TITLE_MAX): string {
  if (title.length <= max) return title;
  const noBrand = title.replace(/\s+—\s+Made with [^—]+$/, "");
  const noYear = noBrand.replace(/\s*\(\d{4}\)/, "");
  return fitTitle([noBrand, noYear], max);
}

/**
 * Shorten a description to `max` at the best boundary: the last full sentence
 * if it keeps at least `min` characters, else the last clause, else the last
 * word, never ending on a connector ("...and a.").
 */
export function fitDescription(text: string, max = DESCRIPTION_MAX, min = 70): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const clipped = clean.slice(0, max);
  const sentenceEnd = Math.max(clipped.lastIndexOf(". "), clipped.lastIndexOf("! "), clipped.lastIndexOf("? "));
  if (sentenceEnd + 1 >= min) return clipped.slice(0, sentenceEnd + 1);
  if (/[.!?]$/.test(clipped) && clipped.length >= min) return clipped;
  const clause = Math.max(clipped.lastIndexOf(", "), clipped.lastIndexOf("; "), clipped.lastIndexOf(": "), clipped.lastIndexOf(" — "));
  const base = clause >= min ? clipped.slice(0, clause) : clipped.slice(0, clipped.lastIndexOf(" "));
  return `${dropDanglingWords(base).replace(/[\s,;:—-]+$/, "")}.`;
}

const DANGLING = new Set(["a", "an", "the", "and", "or", "of", "to", "for", "with", "in", "on", "by", "from", "as", "&"]);

function dropDanglingWords(text: string): string {
  const words = text.split(" ");
  while (words.length > 1 && DANGLING.has(words[words.length - 1].toLowerCase())) words.pop();
  return words.join(" ");
}

function clipAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return dropDanglingWords(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:—-]+$/, "");
}
