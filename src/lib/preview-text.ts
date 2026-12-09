import type { Project } from "./catalog";
import { chosenName, fitTitle, leadDescription, leadTitle } from "./seo-text";
export { chosenName };

const NON_LATIN = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af\u0600-\u06ff\u0400-\u04ff\u0900-\u097f]/;
const NON_LATIN_RUN = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af\u0600-\u06ff\u0400-\u04ff\u0900-\u097f]+/g;
const NON_LATIN_PARENS = /\([^)]*[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af\u0600-\u06ff\u0400-\u04ff\u0900-\u097f][^)]*\)/g;
const NON_LATIN_BRACKETS = /\[[^\]]*[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af\u0600-\u06ff\u0400-\u04ff\u0900-\u097f][^\]]*\]/g;
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}\u{20E3}]/gu;
const SHORTCODE = /:[a-z0-9_+-]+:/gi;
/** Block elements, geometric shapes, dingbats — common YouTube description dividers. */
const DECORATIVE_SYMBOLS = /[\u2580-\u259F\u25A0-\u25FF]/g;
const ZERO_WIDTH = /[\u200B-\u200D\uFEFF]/g;

/** Remove emoji, :shortcodes:, decorative blocks, and extra whitespace. */
export function stripIcons(text: string): string {
  return text
    .replace(SHORTCODE, "")
    .replace(ZERO_WIDTH, "")
    .replace(DECORATIVE_SYMBOLS, "")
    .replace(EMOJI, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .trim();
}

/** Like stripIcons, but keeps newlines so callers can split paragraphs first. */
function stripIconsKeepBreaks(text: string): string {
  return text
    .replace(SHORTCODE, "")
    .replace(ZERO_WIDTH, "")
    .replace(DECORATIVE_SYMBOLS, "")
    .replace(EMOJI, "")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\s+([,.;:!?])/g, "$1")
    .trim();
}

/** Drop parenthetical/bracketed non-Latin fragments and inline non-Latin runs. */
export function stripNonLatinText(text: string): string {
  return text
    .replace(NON_LATIN_PARENS, "")
    .replace(NON_LATIN_BRACKETS, "")
    .replace(NON_LATIN_RUN, "")
    // Removing CJK words leaves their full-width punctuation behind
    // ("vue，，，！"). Map it to ASCII, then collapse the runs it leaves.
    .replace(/[，、]/g, ", ")
    .replace(/[。]/g, ". ")
    .replace(/[！]/g, "! ")
    .replace(/[？]/g, "? ")
    .replace(/[：]/g, ": ")
    .replace(/[；]/g, "; ")
    .replace(/[（）【】「」『』《》〈〉]/g, " ")
    .replace(/\(\s*\)/g, "")
    .replace(/\[\s*\]/g, "")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/([,;:])(?:\s*[,;:])+/g, "$1")
    .replace(/[,;:]\s*([.!?])/g, "$1")
    .replace(/([.!?])(?:\s*[,;:.!?])+/g, "$1")
    .replace(/^[\s,.;:!?-]+|[\s,;:-]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** At least three real words — "vue", "Vue.jsapp" or "vue.js 2.0demo" are stubs, not descriptions. */
function isSubstantial(text: string): boolean {
  return text.split(/\s+/).filter((w) => /[A-Za-z]{2,}/.test(w)).length >= 3;
}

function cleanCandidate(text: string): string {
  return stripNonLatinText(stripIcons(text));
}

export function isMostlyEnglish(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (NON_LATIN.test(trimmed)) return false;
  return /[A-Za-z]{3}/.test(trimmed);
}

/** Pick the first English candidate after stripping icons and non-Latin text. */
export function englishPreviewText(...candidates: string[]): string {
  for (const raw of candidates) {
    if (!raw) continue;
    const cleaned = cleanCandidate(raw);
    if (cleaned && isMostlyEnglish(cleaned)) return cleaned;
  }
  for (const raw of candidates) {
    if (!raw) continue;
    const cleaned = cleanCandidate(raw);
    if (cleaned && /[A-Za-z]{2,}/.test(cleaned)) return cleaned;
  }
  const last = candidates.filter(Boolean).at(-1) ?? "";
  return cleanCandidate(last) || stripIcons(last);
}

/** Alias for titles and labels shown in the UI. */
export const englishDisplayText = englishPreviewText;

export function projectDisplayName(project: Pick<Project, "name" | "slug" | "fullName">): string {
  const slugLabel = project.slug.replace(/-/g, " ");
  const repoName = project.fullName.split("/").pop() ?? "";
  return englishDisplayText(project.name, slugLabel, repoName);
}

export function projectPreviewExcerpt(project: Project): string {
  const stackHint = project.stack.length
    ? `Open-source project built with ${project.stack.slice(0, 4).join(", ")}.`
    : `Open-source project maintained by ${project.author}.`;
  // Use the description when it is still a real sentence once non-English text
  // is stripped. A stub like "vue" (what "vue，，，！" leaves) gets a factual
  // line built from the project's own data instead — long1 repeats the
  // stripped description and long2 is a template that opens with "It's".
  const desc = project.desc ? cleanCandidate(project.desc) : "";
  if (isMostlyEnglish(desc) && isSubstantial(desc)) return desc;
  const stack = [...new Map(project.stack.map((s) => [s.toLowerCase(), s])).values()];
  if (stack.length) {
    const kind = project.category ? `${project.category} project` : "project";
    return `Open-source ${kind} built with ${stack.slice(0, 4).join(", ")}.`;
  }
  return englishPreviewText(project.desc, project.long2, project.long1, stackHint);
}

const META_MIN = 70;
const META_MAX = 160;

/** Cut at a word boundary so the result (with "…") fits in `max` characters. */
export function clipWords(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.!?-]+$/, "")}…`;
}

/**
 * Meta description for a project page, sized to the 70–160 characters search
 * results show: the cleaned excerpt, then who built it and its stars. Long
 * excerpts are clipped at a word boundary; short ones get the category,
 * language and license appended.
 */
export function projectMetaDescription(project: Project, techName: string): string {
  const excerpt = projectPreviewExcerpt(project).replace(/[\s.!?…]+$/, "");
  // "Built with" only where the classifier found the tech in the project's own
  // dependencies or files: an integration (Svelte Commerce in WooCommerce) works
  // with it, and a list or guide (Docs) is a resource, not something built.
  const article = /^[aeiou]/i.test(techName) ? "An" : "A";
  const lead = project.category === "Docs"
    ? `${article} ${techName} resource`
    : project.relation === "built"
      ? `Built with ${techName}`
      : project.relation === "works"
        ? `Works with ${techName}`
        : `${article} ${techName} project`;
  const facts = `${lead} by ${project.author}, ${project.stars.toLocaleString("en-US")} GitHub stars.`;
  let text = `${clipWords(excerpt, META_MAX - facts.length - 2)}. ${facts}`.replace(/…\./, "…");
  if (text.length < META_MIN) {
    const license = /^[A-Za-z0-9][\w.+-]+$/.test(project.license ?? "") && project.license !== "NOASSERTION" ? `${project.license} license` : "";
    const extra = [project.category, project.langs?.[0]?.name, license]
      .filter(Boolean)
      .join(" · ");
    if (extra) text = `${text} ${extra}.`;
  }
  if (text.length < META_MIN) text = `${text} Browse similar ${techName} projects on MadeWithWhat.`;
  return clipWords(text, META_MAX);
}

/**
 * Page-title name for a project. Repos that share a name inside one gallery
 * (hilongjw/vue-video and wunci/vue-video) get their owner appended so each
 * page has a unique title.
 */
const sharedNames = new WeakMap<object, Set<string>>();
// What a project is, for its page title: its category as a noun.
const CATEGORY_NOUN: Record<string, string> = {
  Apps: "app", Libraries: "library", DevTools: "developer tool", "UI Kits": "UI kit", Templates: "starter template",
  Examples: "example project", "AI & ML": "AI project", APIs: "API project", Dashboards: "admin dashboard",
  "E-commerce": "e-commerce project", Authentication: "auth project", SaaS: "SaaS app", "Real-time": "real-time app",
  Blogs: "blog and CMS project", Mobile: "mobile app", Testing: "testing tool",
};

/**
 * A project page's title: its name and what it is, within 60 characters
 * ("bliptext: open-source app made with Svelte"), worded like the meta
 * description ("made with" only where the tech is in the project's own code).
 * Shorter forms take over when the name is long. SEO audit, 2026-12-08: titles
 * were the name and "Made with X" only, 25-45 characters that said nothing of the project.
 */
export function projectPageTitle(project: Pick<Project, "category" | "relation">, titleName: string, techName: string): string {
  const noun = CATEGORY_NOUN[project.category] ?? "project";
  const what = project.category === "Docs"
    ? `${techName} resource`
    : project.relation === "built" ? `${noun} made with ${techName}`
      : project.relation === "works" ? `${noun} for ${techName}`
        : `${techName} ${noun}`;
  return fitTitle([`${titleName}: open-source ${what}`, `${titleName}: ${what}`, `${titleName} — Made with ${techName}`, `${titleName} — ${techName}`, titleName]);
}

export function projectTitleName(project: Project, galleryProjects: Project[]): string {
  let shared = sharedNames.get(galleryProjects);
  if (!shared) {
    const seen = new Set<string>();
    shared = new Set<string>();
    for (const p of galleryProjects) {
      const key = projectDisplayName(p).toLowerCase();
      if (seen.has(key)) shared.add(key);
      seen.add(key);
    }
    sharedNames.set(galleryProjects, shared);
  }
  const name = projectDisplayName(project);
  return shared.has(name.toLowerCase()) ? `${name} by ${project.author}` : name;
}

export function projectDisplayLong(project: Project, field: "long1" | "long2"): string {
  const excerpt = projectPreviewExcerpt(project);
  if (field === "long1") {
    return englishDisplayText(project.long1, project.desc, excerpt);
  }
  return englishDisplayText(project.long2, project.long1, project.desc, excerpt);
}

export function videoDisplayTitle(title: string, description = "", stack = ""): string {
  const stackHint = stack ? `${stack} tutorial` : "Video tutorial";
  return englishDisplayText(title, description, stackHint);
}

export function videoDisplayDescription(description: string, title = ""): string {
  return englishDisplayText(description, title);
}

/**
 * Split a YouTube description into cleaned display paragraphs.
 * Blank lines become paragraph breaks; single newlines within a block collapse to spaces.
 */
export function videoDescriptionParagraphs(description: string, title = ""): string[] {
  const source = (description || "").trim() || (title || "").trim();
  if (!source) return [];

  const blocks = stripIconsKeepBreaks(source).split(/\n(?:\s*\n)+/);
  const paragraphs: string[] = [];
  for (const block of blocks) {
    const cleaned = stripNonLatinText(block.replace(/\n+/g, " "));
    if (cleaned && /[A-Za-z0-9]/.test(cleaned)) paragraphs.push(cleaned);
  }
  if (paragraphs.length) return paragraphs;

  const fallback = videoDisplayDescription(description, title);
  return fallback ? [fallback] : [];
}

export function truncatePreviewText(text: string, max = 120): string {
  const cleaned = englishDisplayText(text);
  if (cleaned.length <= max) return cleaned;
  return `${cleaned.slice(0, max).trim()}…`;
}


/** A project page's title tag and meta description: the editor's, else the generated ones; a
 *  chosen name (chosenName) replaces a shorter form of it at their start (leadTitle, leadDescription). */
export function projectHead(project: Project, titleName: string, techName: string) {
  const name = chosenName(project);
  return {
    title: leadTitle(project.seoTitle?.trim() || projectPageTitle(project, titleName, techName), name),
    description: leadDescription(project.seoDescription?.trim() || projectMetaDescription(project, techName), name),
  };
}
