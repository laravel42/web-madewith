/**
 * A project's About text as the project page renders it: headings move two
 * levels down (the page owns h1/h2), and the generic section names become
 * specific to the project instead of repeating the same words on every page
 * (SEO audit, 2026-12-04). Shared by ProjectDetail and the admin editor preview.
 */
import { leadWithName } from "./seo-text.ts";

/** The first paragraph (not a heading or list), swapping a shorter form of a chosen name at its start for
 *  the exact name ("shadcn/ui" → "shadcn-ui/ui") when the opening 100 words never give it (leadWithName). */
function introWithName(md: string, name: string): string {
  if (!name) return md;
  const prose = md.replace(/^#+ .*$/gm, " ").split(/\s+/).filter(Boolean).slice(0, 100).join(" ").toLowerCase();
  if (prose.includes(name.toLowerCase())) return md;
  return md.replace(/^(?!\s*(?:#|[-*+] |\d+\. |>|\||```))(\S.*)$/m, (line) => leadWithName(line, name));
}

export function prepareAboutMarkdown(md: string, name: string, leadName = ""): string {
  const sections: Record<string, string> = {
    introduction: `What ${name} is`,
    "key features": `${name} key features`,
    "ecosystem and community": `${name} ecosystem and community`,
    "use cases": `What people build with ${name}`,
    conclusion: `${name} in short`,
  };
  return introWithName(md || "", leadName).replace(/^(#{1,4})[ \t]+(.+?)[ \t]*#*[ \t]*$/gm, (_m, hashes: string, text: string) => {
    const level = Math.min(6, hashes.length + 2);
    const named = hashes.length === 1 ? sections[text.trim().toLowerCase()] : undefined;
    return `${"#".repeat(level)} ${named ?? text}`;
  });
}
