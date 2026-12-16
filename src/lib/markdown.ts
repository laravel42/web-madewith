import { marked } from "marked";

/**
 * Raw HTML in the Markdown is dropped, keeping its text content.
 *
 * Every caller of renderArticle renders model-written text (project READMEs,
 * video summaries and transcripts), and `set:html` puts the result straight
 * into the page. One generated README contained a stray `</div>`, which closed
 * the detail page's README column early and threw the whole sidebar out of the
 * grid. Tags are separate tokens from the text they wrap, so stripping them
 * loses no words.
 */
marked.use({
  renderer: {
    html: () => "",
  },
  // Same reasoning for link targets: only web, mail, relative and in-page
  // links survive, so a generated `javascript:` URL can't reach the page.
  walkTokens(token) {
    if ((token.type === "link" || token.type === "image") && !/^(https?:|mailto:|\/|#)/i.test(token.href.trim())) {
      token.href = "#";
    }
  },
});

const CALLOUTS: Record<string, string> = {
  NOTE: "Note",
  TIP: "Tip",
  IMPORTANT: "Important",
  WARNING: "Warning",
  CAUTION: "Caution",
};

/**
 * Python dunder names (`__init__`, `__name__`) written without backticks are
 * read by Markdown as bold markers: "**__init__**" rendered as a bold "init".
 * Outside fenced and inline code, wrap them in backticks first.
 */
export function protectDunders(md: string): string {
  return md
    .split(/(```[\s\S]*?```|`[^`\n]*`)/g)
    .map((part, i) => (i % 2 ? part : part.replace(/(?<![\w`\\])(__[A-Za-z][A-Za-z0-9_]*?__)(?![\w`])/g, "`$1`")))
    .join("");
}

/** Render an article's Markdown to HTML, upgrading GitHub-style callouts. */
/**
 * Links out of model-written text carry rel="nofollow ugc": the model chose them from a README or
 * homepage, nobody vouched for them, and a followed link would pass the page's standing to them.
 * Links within madewithwhat.net stay followed.
 */
export function nofollowExternal(html: string): string {
  return html.replace(/<a href="(https?:\/\/[^"]+)"/gi, (all, href: string) =>
    /^https?:\/\/(www\.)?madewithwhat\.net(\/|$)/i.test(href) ? all : `<a href="${href}" rel="nofollow ugc"`);
}

export function renderArticle(md: string): string {
  if (!md?.trim()) return "";
  const html = nofollowExternal(marked.parse(protectDunders(md), { async: false, gfm: true, breaks: false }) as string);
  return html.replace(
    /<blockquote>\s*<p>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(?:<br\s*\/?>)?\s*/gi,
    (_m, type: string) => {
      const key = type.toUpperCase();
      return `<blockquote class="callout callout-${key.toLowerCase()}"><p class="callout-title">${CALLOUTS[key] ?? key}</p><p>`;
    },
  );
}
