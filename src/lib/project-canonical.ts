import { DOMAINS } from "../config/domains";
import { getCatalog, type Project } from "./catalog";
import { multiGalleryRepos } from "./repo-galleries.mjs";

let index: ReturnType<typeof multiGalleryRepos> | null = null;

function repoIndex() {
  index ??= multiGalleryRepos(
    DOMAINS.map((d) => ({ slug: d.slug, techName: d.techName, projects: getCatalog(d.slug).projects })),
  );
  return index;
}

/** The gallery whose copy of this project page is canonical (its own gallery for single-listed repos). */
export function primaryGallerySlug(project: Project, themeSlug: string): string {
  return repoIndex().get((project.fullName || "").toLowerCase())?.primary ?? themeSlug;
}

/** Path of the canonical project page, e.g. /nuxt/project/foo/. */
export function canonicalProjectPath(project: Project, themeSlug: string): string {
  const gallery = primaryGallerySlug(project, themeSlug);
  if (gallery === themeSlug) return `/${themeSlug}/project/${project.slug}/`;
  // Slugs can differ between galleries (collision suffixes), so look it up.
  const key = (project.fullName || "").toLowerCase();
  const twin = getCatalog(gallery).projects.find((p) => (p.fullName || "").toLowerCase() === key);
  return `/${gallery}/project/${(twin ?? project).slug}/`;
}

/** Other galleries listing the same repo, with that gallery's page for it. */
export function otherListings(project: Project, themeSlug: string): { slug: string; techName: string; href: string }[] {
  const key = (project.fullName || "").toLowerCase();
  const entry = repoIndex().get(key);
  if (!entry) return [];
  return entry.galleries
    .filter((slug) => slug !== themeSlug)
    .map((slug) => {
      const twin = getCatalog(slug).projects.find((p) => (p.fullName || "").toLowerCase() === key);
      const techName = DOMAINS.find((d) => d.slug === slug)?.techName ?? slug;
      return { slug, techName, href: `/${slug}/project/${(twin ?? project).slug}/` };
    })
    .sort((a, b) => a.techName.localeCompare(b.techName));
}
