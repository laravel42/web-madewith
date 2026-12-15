// Which gallery a repository "belongs" to when it is listed in several.
//
// 5k+ repos appear in more than one gallery (a Nuxt app is also a Vue app), and
// each copy of the project page used to claim to be the original. The primary
// gallery becomes the canonical URL for every copy and the only one in the
// sitemap. Plain ESM so astro.config.mjs (sitemap) and the site (canonical
// links) share one rule.

// Google's own choice of canonical copy, where Search Console shows it clearly
// (workers/utils/canonical-overrides.mjs writes it): fullName → gallery slug. Following it
// keeps Google from ignoring our canonical and splitting signals between copies.
import OVERRIDES from "../config/canonical-gallery.json" with { type: "json" };

/** @param {string} s */
const norm = (s) => (s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");

/**
 * Name variants a repo would use for a technology: "next", "nextjs", "next.js".
 * @param {{ slug: string, techName: string }} tech
 */
function techTokens(tech) {
  const out = new Set([norm(tech.slug), norm(tech.techName)]);
  for (const word of tech.techName.toLowerCase().split(/[^a-z0-9.]+/)) {
    if (word.length >= 3) out.add(norm(word));
  }
  out.add(norm(tech.slug.replace(/-/g, "")) + "js");
  out.delete("");
  return out;
}

/**
 * How strongly a project names this technology itself: topics beat its own
 * name/description, which beat nothing.
 * @param {{ topics?: string[], name?: string, desc?: string, fullName?: string }} project
 * @param {Set<string>} tokens
 */
function affinity(project, tokens) {
  const topics = (project.topics || []).map(norm);
  if (topics.some((t) => tokens.has(t))) return 3;
  const words = new Set(
    `${project.name || ""} ${project.fullName || ""} ${project.desc || ""}`
      .toLowerCase()
      .split(/[^a-z0-9.]+/)
      .map(norm),
  );
  for (const t of tokens) if (words.has(t)) return 2;
  return 0;
}

/**
 * Where in its topics a project names this technology: the earlier, the more central
 * ("react, vue" lists React first). Infinity when it does not name it there.
 * @param {{ topics?: string[] }} project
 * @param {Set<string>} tokens
 */
function topicRank(project, tokens) {
  const i = (project.topics || []).map(norm).findIndex((t) => tokens.has(t));
  return i < 0 ? Infinity : i;
}

// TypeScript and JavaScript count as one family: whether a gallery's projects lean TS or JS
// says nothing about where a TypeScript project belongs (Storybook went to Angular that way).
/** @param {string} lang */
const family = (lang) => (lang === "TypeScript" || lang === "JavaScript" ? "JS" : lang);

/**
 * @typedef {{ slug: string, techName: string, projects: Array<{ slug: string, fullName: string, topics?: string[], name?: string, desc?: string, langs?: Array<{ name: string }> }> }} Gallery
 * @typedef {{ primary: string, galleries: string[] }} RepoGalleries
 */

/**
 * fullName (lowercased) → primary gallery slug + every gallery listing it.
 * Only repos listed in two or more galleries are included.
 * @param {Gallery[]} galleries
 * @param {{ overrides?: Record<string, string> }} [options] Google's choices (default: src/config/canonical-gallery.json)
 * @returns {Map<string, RepoGalleries>}
 */
export function multiGalleryRepos(galleries, { overrides = OVERRIDES } = {}) {
  /** @type {Map<string, Array<{ gallery: Gallery, project: Gallery["projects"][number] }>>} */
  const byRepo = new Map();
  for (const gallery of galleries) {
    for (const project of gallery.projects) {
      const key = (project.fullName || "").toLowerCase();
      if (!key) continue;
      const list = byRepo.get(key);
      if (list) list.push({ gallery, project });
      else byRepo.set(key, [{ gallery, project }]);
    }
  }
  const tokens = new Map(galleries.map((g) => [g.slug, techTokens(g)]));
  // Each gallery's most common primary language (Laravel → PHP, Next → TypeScript).
  const mainLang = new Map(
    galleries.map((g) => {
      /** @type {Map<string, number>} */
      const counts = new Map();
      for (const p of g.projects) {
        const lang = family(p.langs?.[0]?.name ?? "");
        if (lang) counts.set(lang, (counts.get(lang) ?? 0) + 1);
      }
      return [g.slug, [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ""];
    }),
  );
  /** @param {{ gallery: Gallery, project: Gallery["projects"][number] }} l */
  const langMatch = (l) => (l.project.langs?.[0]?.name && family(l.project.langs[0].name) === mainLang.get(l.gallery.slug) ? 1 : 0);
  /** @type {Map<string, RepoGalleries>} */
  const out = new Map();
  for (const [key, listings] of byRepo) {
    if (listings.length < 2) continue;
    const ranked = [...listings].sort(
      (a, b) =>
        // What the repo is written in beats which stacks it mentions: Coolify is
        // a PHP app tagged "nextjs" because it deploys Next.js sites.
        langMatch(b) - langMatch(a) ||
        affinity(b.project, /** @type {Set<string>} */ (tokens.get(b.gallery.slug))) -
          affinity(a.project, /** @type {Set<string>} */ (tokens.get(a.gallery.slug))) ||
        // Both named in its topics: the one it lists first.
        topicRank(a.project, /** @type {Set<string>} */ (tokens.get(a.gallery.slug))) -
          topicRank(b.project, /** @type {Set<string>} */ (tokens.get(b.gallery.slug))) ||
        // Size breaks the tie. When the repo names these stacks, the more
        // specific one (smaller gallery) wins: Nuxt over Vue. When it names
        // none, the more common one does: Laravel over Symfony.
        (affinity(a.project, /** @type {Set<string>} */ (tokens.get(a.gallery.slug))) > 0
          ? a.gallery.projects.length - b.gallery.projects.length
          : b.gallery.projects.length - a.gallery.projects.length) ||
        a.gallery.slug.localeCompare(b.gallery.slug),
    );
    const chosen = /** @type {Record<string, string>} */ (overrides)[key];
    const primary = chosen && listings.some((l) => l.gallery.slug === chosen) ? chosen : ranked[0].gallery.slug;
    out.set(key, { primary, galleries: listings.map((l) => l.gallery.slug) });
  }
  return out;
}
