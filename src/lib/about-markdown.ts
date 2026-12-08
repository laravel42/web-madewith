/**
 * A project's About text as the project page renders it: headings move two
 * levels down (the page owns h1/h2), and the generic section names become
 * specific to the project instead of repeating the same words on every page
 * (SEO audit, 2026-12-04). Shared by ProjectDetail and the admin editor preview.
 */
export function prepareAboutMarkdown(md: string, name: string): string {
  const sections: Record<string, string> = {
    introduction: `What ${name} is`,
    "key features": `${name} key features`,
    "ecosystem and community": `${name} ecosystem and community`,
    "use cases": `What people build with ${name}`,
    conclusion: `${name} in short`,
  };
  return (md || "").replace(/^(#{1,4})[ \t]+(.+?)[ \t]*#*[ \t]*$/gm, (_m, hashes: string, text: string) => {
    const level = Math.min(6, hashes.length + 2);
    const named = hashes.length === 1 ? sections[text.trim().toLowerCase()] : undefined;
    return `${"#".repeat(level)} ${named ?? text}`;
  });
}
