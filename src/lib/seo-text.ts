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

// ── The page's keyphrase first (project pages) ──────────────────────────────
// Search engines and the SEO grader look for the exact name at the start of the title tag and
// meta description and in the opening words. When the text opens with a shorter form of the
// name ("shadcn/ui" where the project is named "shadcn-ui/ui"), the template swaps in the exact
// name. Only a fuller name replaces a shorter form: a bare repo slug ("framework", "query")
// never replaces the brand the text uses ("Laravel", "TanStack Query"), and nothing is prefixed.
const alnum = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The words at the start of `text` that are a shorter form of `name` ("shadcn/ui" for "shadcn-ui/ui"), or "". */
export function leadingAlias(text: string, name: string): string {
  const target = alnum(name);
  const words = text.trimStart().split(/\s+/).slice(0, 6);
  // The opening words already spell the full name ("Laravel IDE Helper" for laravel-ide-helper): leave them.
  const leads = words.map((_, i) => alnum(words.slice(0, i + 1).join(" ")));
  if (leads.includes(target)) return "";
  for (let n = Math.min(3, words.length); n >= 1; n--) {
    const lead = words.slice(0, n).join(" ").replace(/[:,;.!?—–]+$/, "");
    const key = alnum(lead);
    if (key.length >= 4 && key.length < target.length && key.length * 2 >= target.length && target.includes(key)) return lead;
  }
  return "";
}

/** `text` with a shorter form of `name` at its start replaced by the exact name; otherwise as it is. */
export function leadWithName(text: string, name: string): string {
  const t = text.trim();
  if (!name || !t || t.toLowerCase().startsWith(name.toLowerCase())) return t;
  const alias = leadingAlias(t, name);
  return alias ? t.replace(new RegExp(`^${escapeRe(alias)}`), name) : t;
}

/** A title tag led by the exact name where the text opens with a shorter form of it, fitting TITLE_MAX. */
export function leadTitle(title: string, name: string, max = TITLE_MAX): string {
  return shortenTitle(leadWithName(title, name), max);
}

/** A meta description led by the exact name where it opens with a shorter form of it, fitting DESCRIPTION_MAX. */
export function leadDescription(text: string, name: string, max = DESCRIPTION_MAX): string {
  return fitDescription(leadWithName(text, name), max);
}

/** The project's name when it was chosen on purpose (in the admin editor), not the repo slug
 *  GitHub gives: "shadcn-ui/ui" for shadcn-ui/ui, "" for laravel-gitscrum. The page leads with it. */
export function chosenName(project: { name?: string; fullName: string }): string {
  const name = (project.name || "").trim();
  return name && name.toLowerCase() !== (project.fullName.split("/").pop() || "").toLowerCase() ? name : "";
}
