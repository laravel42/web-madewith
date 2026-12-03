/** Public project submission validation. */
import { DOMAIN_SLUGS } from "./domains";
import { CATEGORIES } from "./categories";
import type { SubmitInput } from "./dynamo";

const GITHUB_NAME = /^[\w.-]+$/;

/**
 * Accept the GitHub URL shapes people actually paste — `www.`, `http://`, no
 * scheme, `.git`, `/tree/main/...`, `?tab=readme`, `#readme` — and reduce them
 * to the canonical `https://github.com/owner/repo`. Returns null otherwise.
 */
export function normalizeGithubRepoUrl(input: string): string | null {
  let raw = input.trim();
  if (!raw) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  if (host !== "github.com" && host !== "www.github.com") return null;
  const [owner, repoRaw] = url.pathname.split("/").filter(Boolean);
  const repo = repoRaw?.replace(/\.git$/i, "");
  if (!owner || !repo || !GITHUB_NAME.test(owner) || !GITHUB_NAME.test(repo)) return null;
  return `https://github.com/${owner}/${repo}`;
}
const cap = (s: unknown, n: number) => (typeof s === "string" ? s.trim().slice(0, n) : "");

export function validateSubmission(body: any): { ok: true; value: Omit<SubmitInput, "created_at"> } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "invalid body" };
  const slug = cap(body.slug, 40).toLowerCase();
  if (!DOMAIN_SLUGS.includes(slug)) return { ok: false, error: "unknown domain" };

  const repo_url = normalizeGithubRepoUrl(cap(body.repo_url, 200));
  if (!repo_url) return { ok: false, error: "Enter a GitHub repository link, like https://github.com/owner/repo" };

  const name = cap(body.name, 100);
  if (!name) return { ok: false, error: "name is required" };

  const category = body.category ? cap(body.category, 40) : null;
  if (category && !CATEGORIES.includes(category)) return { ok: false, error: "unknown category" };

  const demo_url = body.demo_url ? cap(body.demo_url, 200) : null;
  if (demo_url && !/^https?:\/\//i.test(demo_url)) return { ok: false, error: "demo_url must be http(s)" };

  return { ok: true, value: { slug, repo_url, name, description: cap(body.description, 400) || null, category, demo_url } };
}
