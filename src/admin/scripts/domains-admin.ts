import { api, esc, post, toast } from "./admin";
import { devCall } from "./dev-actions";
import { seoRing } from "./seo-ring";
import { mountMarkdownEditor } from "./markdown-editor";
import { renderArticle } from "../../lib/markdown";
import { createTable, updatedCell, updatedSort } from "./data-table";
import { icon } from "../lib/icons";

const ALL_CATEGORIES = [
  "E-commerce", "Mobile", "AI & ML", "Authentication", "SaaS", "Real-time",
  "Dashboards", "Testing", "APIs", "Templates", "Docs", "Blogs", "UI Kits", "DevTools",
];

const GROUP_LABELS: Record<string, string> = {
  frameworks: "Frameworks",
  frontend: "Frontend",
  backend: "Backend",
  "cms-crm": "CMS / CRM",
  cms: "CMS / CRM",
  "crm-erp": "CMS / CRM",
  commerce: "Commerce",
  "ai-llm": "AI / LLM",
};

function groupLabel(group: unknown, slug: string, fallback: Record<string, string>): string {
  const key = String(group || fallback[slug] || "");
  return GROUP_LABELS[key] || key || "—";
}

type DomainRow = { slug: string; techName: string; group: string; pageUrl: string; projects: number; edited: boolean; updated: string; seo: number | null };

/** The Technologies list, on the admin's shared data table (scripts/data-table.ts). */
export async function initDomainsTable(mount: HTMLElement, counts: Record<string, number>, groups: Record<string, string>, updated: Record<string, string> = {}, seo: Record<string, number | null> = {}) {
  mount.innerHTML = `<p class="dt-note">Loading…</p>`;
  let rows: DomainRow[];
  try {
    const { domains } = (await api("domains")) as { domains: Array<Record<string, unknown>> };
    rows = domains.map((d) => {
      const slug = String(d.slug);
      return {
        slug, techName: String(d.techName ?? slug), group: groupLabel(d.group, slug, groups), pageUrl: String(d.pageUrl ?? ""),
        projects: Math.max(Number(d.published ?? 0), counts[slug] ?? 0), edited: !!d.hasOverrides,
        // The later of the gallery data's change and the page settings' last edit.
        updated: [updated[slug] || "", String(d.settingsUpdatedAt || "")].sort().at(-1) || "",
        seo: seo[slug] ?? null,
      };
    });
  } catch (e) {
    mount.innerHTML = `<p class="dt-note text-destructive">${esc((e as Error).message)}</p>`;
    return;
  }
  const edited = rows.filter((r) => r.edited).length;
  const href = (r: DomainRow) => `/admin/domains/${encodeURIComponent(r.slug)}/`;
  createTable<DomainRow>({
    id: "technologies",
    mount,
    rowKey: (r) => r.slug,
    rows,
    tabs: [
      { key: "all", label: "All technologies", count: rows.length },
      { key: "edited", label: "Edited", count: edited, test: (r) => r.edited },
      { key: "default", label: "Default", count: rows.length - edited, test: (r) => !r.edited },
    ],
    initial: { sort: "projects" },
    search: { placeholder: "Search technologies", text: (r) => `${r.techName} ${r.slug}` },
    filters: [{ key: "group", label: "Category", options: [...new Set(rows.map((r) => r.group))].sort().map((g) => [g, g]) }],
    columns: [
      { key: "techName", label: "Technology", fixed: true, sort: (r) => r.techName.toLowerCase(), render: (r) => `<div class="dt-name"><span class="dt-thumb flex items-center justify-center text-sm font-semibold">${esc(r.techName.charAt(0).toUpperCase())}</span><div class="min-w-0"><a class="dt-title" href="${href(r)}">${esc(r.techName)}</a><span class="dt-sub">/${esc(r.slug)}</span></div></div>` },
      { key: "group", label: "Category", sort: (r) => r.group, render: (r) => `<span class="dt-badge">${esc(r.group)}</span>` },
      { key: "pageUrl", label: "Page URL", render: (r) => `<a class="dt-muted hover:text-foreground hover:underline" href="${esc(r.pageUrl)}" target="_blank" rel="noopener">${esc(r.pageUrl.replace(/^https?:\/\//, ""))}</a>` },
      { key: "seo", label: "SEO", sort: (r) => r.seo ?? -1, render: (r) => seoRing(r.seo) },
      { key: "projects", label: "Projects", align: "right", sort: (r) => r.projects, render: (r) => r.projects.toLocaleString("en-US") },
      { key: "updated", label: "Updated", sort: (r) => updatedSort(r.updated), render: (r) => updatedCell(r.updated) },
      { key: "status", label: "Status", sort: (r) => (r.edited ? 1 : 0), render: (r) => (r.edited ? `<span class="dv-pill dv-pill-ok">Edited</span>` : `<span class="dv-pill dv-pill-info">Default</span>`) },
    ],
    actions: (r) => [
      `<a href="${href(r)}">${icon("pencil")}Edit technology</a>`,
      `<a href="${esc(r.pageUrl)}" target="_blank" rel="noopener">${icon("external-link")}Open gallery page</a>`,
    ],
    onRowClick: (r) => { location.href = href(r); },
    note: (q, total) => `${total.toLocaleString("en-US")} technolog${total === 1 ? "y" : "ies"}${q.q || q.filters.group ? " match" : ""}.`,
    empty: () => "No technologies match these filters.",
  });
}

function field(id: string) {
  return (document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement)?.value ?? "";
}

export async function initDomainEditPage(slug: string) {
  const root = document.getElementById("domain-editor");
  if (!root) return;

  try {
    const data = (await api(`domains/${slug}`)) as {
      slug: string;
      baseline: Record<string, unknown>;
      merged: Record<string, unknown>;
      categoryCounts: Record<string, number>;
      entries: Array<{ githubId: number; name: string; author: string; stars: number; category: string; hidden: boolean; featured: boolean; manual: boolean }>;
    };

    const techName = String(data.merged.techName || data.slug);
    for (const id of ["page-title", "crumb-tail"]) { const el = document.getElementById(id); if (el) el.textContent = techName; }
    document.title = `${techName} — MadeWithWhat Admin`;
    const desc = document.getElementById("page-description");
    if (desc) desc.textContent = `/${data.slug}/ · hero copy, meta tags, visible categories and which projects the gallery shows.`;

    const m = data.merged;
    (document.getElementById("f-eyebrow") as HTMLInputElement).value = String(m.eyebrow ?? "");
    (document.getElementById("f-heroTitle") as HTMLInputElement).value = String(m.heroTitle ?? "");
    (document.getElementById("f-heroHeadline") as HTMLInputElement).value = String(m.heroHeadline ?? "");
    (document.getElementById("f-tagline") as HTMLTextAreaElement).value = String(m.tagline ?? "");
    (document.getElementById("f-group") as HTMLSelectElement).value = String(m.group ?? "frameworks");
    (document.getElementById("f-pageUrl") as HTMLInputElement).value = String(m.pageUrl ?? "");
    (document.getElementById("f-seoTitle") as HTMLInputElement).value = String(m.seoTitle ?? "");
    (document.getElementById("f-seoDescription") as HTMLTextAreaElement).value = String(m.seoDescription ?? "");
    // The same Markdown editor as a project's About text; the preview renders like the gallery page.
    const footer = document.getElementById("f-footerMd") as HTMLTextAreaElement;
    footer.value = String(m.footerMd ?? "");
    // {total} in the preview: the count the gallery page states (this editor's own list can be empty).
    let shown = Number(data.entries.filter((e) => !e.hidden).length).toLocaleString("en-US");
    mountMarkdownEditor(footer, (md) => renderArticle(md.replaceAll("{total}", shown)));
    fetch(`/${slug}/`).then((r) => r.text()).then((html) => {
      const total = pageMarkdown(html).total;
      if (total) { shown = total.toLocaleString("en-US"); footer.dispatchEvent(new Event("input", { bubbles: true })); }
    }).catch(() => { /* keep the editor's count */ });

    const vis = m.visibleCategories as string[] | null | undefined;
    const autoMode = vis === null || vis === undefined;
    (document.getElementById("cat-mode-auto") as HTMLInputElement).checked = autoMode;
    (document.getElementById("cat-mode-custom") as HTMLInputElement).checked = !autoMode;
    $("#category-checks").innerHTML = ALL_CATEGORIES.map((label) => {
      const count = data.categoryCounts[label] || 0;
      const checked = !autoMode && Array.isArray(vis) && vis.includes(label);
      // Disabled (0-project) options are dimmed so they read as unavailable; enabled
      // options keep an AA-clearing pair (gray-700 on white 10.30:1 / gray-300 on gray-800 9.96:1).
      return `<label class="kf-check items-center text-sm ${count ? "" : "opacity-50"}">
        <input type="checkbox" class="cat-check kf-checkbox" data-cat="${esc(label)}" ${checked ? "checked" : ""} ${!count ? 'disabled' : ""} />
        <span>${esc(label)} <span class="text-muted-foreground">(${count})</span></span>
      </label>`;
    }).join("");

    renderProjects(data.entries, slug);

    $("#save-domain")?.addEventListener("click", async () => {
      const custom = (document.getElementById("cat-mode-custom") as HTMLInputElement).checked;
      const visibleCategories = custom
        ? [...document.querySelectorAll<HTMLInputElement>(".cat-check:checked")].map((el) => el.dataset.cat!)
        : null;
      const body = {
        eyebrow: field("f-eyebrow"),
        heroTitle: field("f-heroTitle"),
        heroHeadline: field("f-heroHeadline") || null,
        tagline: field("f-tagline"),
        group: (document.getElementById("f-group") as HTMLSelectElement).value,
        pageUrl: field("f-pageUrl"),
        seoTitle: field("f-seoTitle"),
        seoDescription: field("f-seoDescription"),
        footerMd: field("f-footerMd"),
        visibleCategories,
      };
      await post(`domains/${slug}`, body, "Domain settings saved");
    });

    initSeoCard(slug, techName, data.entries.filter((e) => !e.hidden).length);
  } catch (e) {
    root.innerHTML = `<p class="text-destructive text-sm">${esc((e as Error).message)}</p>`;
  }
}

// Hidden rows are de-emphasised with a muted row background instead of `opacity-50`,
// which used to drag the grey cell text down to ~2:1. On these surfaces the row text
// still clears AA: gray-500 on gray-50 = 4.63:1, gray-400 on gray-900 = 6.82:1.
const HIDDEN_ROW_CLASSES = "opacity-60";

function renderProjects(
  entries: Array<{ githubId: number; name: string; author: string; stars: number; category: string; hidden: boolean; featured: boolean; manual: boolean }>,
  slug: string,
) {
  $("#project-rows").innerHTML = entries.length
    ? entries
        .map(
          (en) =>
            `<tr class="${en.hidden ? HIDDEN_ROW_CLASSES : ""}">
              <td><span class="dt-strong text-foreground">${esc(en.name)}</span> ${en.manual ? '<span class="dt-badge ml-1">manual</span>' : ""}</td>
              <td>${esc(en.author)}</td>
              <td class="text-right tabular-nums">${en.stars?.toLocaleString?.("en-US") ?? en.stars}</td>
              <td><span class="dt-badge">${esc(en.category)}</span></td>
              <td>
                <label class="kf-check items-center">
                  <input type="checkbox" role="switch" class="kf-switch proj-vis" data-gid="${en.githubId}" data-featured="${en.featured ? 1 : 0}" ${en.hidden ? "" : "checked"} aria-label="Show ${esc(en.name)} in the gallery" />
                  <span class="text-muted-foreground text-xs">${en.hidden ? "Hidden" : "Visible"}</span>
                </label>
              </td>
            </tr>`,
        )
        .join("")
    : `<tr><td colspan="5" class="dv-empty">No projects (scrape first).</td></tr>`;

  document.querySelectorAll<HTMLInputElement>(".proj-vis").forEach((el) => {
    el.addEventListener("change", async () => {
      const gid = el.dataset.gid!;
      const featured = el.dataset.featured === "1";
      const hidden = !el.checked;
      await post(`entries/${slug}/${gid}`, { hidden, featured }, hidden ? "Project hidden" : "Project visible");
      const row = el.closest("tr");
      for (const cls of HIDDEN_ROW_CLASSES.split(" ")) row?.classList.toggle(cls, hidden);
      const label = el.parentElement?.querySelector("span");
      if (label) label.textContent = hidden ? "Hidden" : "Visible";
    });
  });
}

function $(s: string) {
  return document.querySelector(s) as HTMLElement;
}

// ── SEO score card (the technology editor) ──
// Grades the gallery page with the same scorer as the content editor (seo-score, kind
// "technology"): the title tag and meta description as typed here (or as rendered), and the
// page's visible text as Markdown. "Fix SEO with AI" rewrites the title tag, meta description
// and hero copy from that score, fills the fields and saves; Undo saves the previous copy back.
type SeoCheck = { name: string; status: "good" | "warn" | "bad"; detail: string };
type SeoScore = { score: number; summary: string; checks: SeoCheck[]; suggestions: string[]; scoredAt: string; contentKey?: string };
const COPY_FIELDS = ["seoTitle", "seoDescription", "eyebrow", "heroTitle", "tagline", "footerMd"] as const;

/** The rendered gallery page's main text as simple Markdown, in page order: headings, paragraphs,
 *  short texts (filters, counts) and one line per project card (name, category, stars, description). */
function pageMarkdown(html: string): { title: string; description: string; body: string; total: number } {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const main = doc.querySelector("main") ?? doc.body;
  main.querySelectorAll("script, style, nav, footer, svg, noscript, template, [data-role=seo-footer]").forEach((n) => n.remove());
  const squash = (t: string) => t.replace(/\s+/g, " ").trim();
  const inline = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
    if (!(node instanceof Element)) return "";
    const text = [...node.childNodes].map(inline).join(" ");
    const href = node.tagName === "A" ? node.getAttribute("href") || "" : "";
    return href.startsWith("/") && squash(text) ? `[${squash(text)}](${href})` : text;
  };
  const lines: string[] = [];
  const walk = (el: Element) => {
    if (el.matches("a.card, [data-role=card]")) {
      // The longest text inside the card is its description; the data attributes carry the rest.
      const leaves = [...el.querySelectorAll("*")].filter((x) => !x.children.length).map((x) => squash(x.textContent || ""));
      const desc = leaves.sort((x, y) => y.length - x.length)[0] || el.getAttribute("data-desc") || "";
      const stars = Number(el.getAttribute("data-stars") || 0).toLocaleString("en-US");
      lines.push(`- [${el.getAttribute("data-name") || squash(el.textContent || "").slice(0, 40)}](${el.getAttribute("href")}) (${el.getAttribute("data-category") || ""}, ${stars} stars): ${desc}`);
      return;
    }
    const level = /^H([1-4])$/.exec(el.tagName)?.[1];
    if (level || el.matches("p, li, dt, dd, summary, figcaption, button, label")) {
      const text = squash(inline(el));
      if (text) lines.push(level ? `${"#".repeat(Number(level))} ${text}` : el.tagName === "LI" ? `- ${text}` : text);
      return;
    }
    if (!el.children.length) { const text = squash(el.textContent || ""); if (text) lines.push(text); return; }
    // Text sitting directly in a container (e.g. "Ranked by GitHub stars") counts too.
    const own = squash([...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join(" "));
    if (own) lines.push(own);
    for (const child of el.children) walk(child);
  };
  walk(main);
  // The largest "N projects" the page states (an empty-state "0 projects" can come first).
  const total = Math.max(0, ...[...squash(main.textContent || "").matchAll(/([\d,]+)\s+projects/gi)].map((m) => Number(m[1].replace(/,/g, ""))));
  return {
    title: doc.querySelector("title")?.textContent?.trim() ?? "",
    description: doc.querySelector('meta[name="description"]')?.getAttribute("content")?.trim() ?? "",
    body: lines.join("\n\n").slice(0, 24000),
    total,
  };
}

/** The page's lines with the hero as typed in the editor: the first H1 becomes the typed title,
 *  the line before it the eyebrow and the line after it the subcopy. */
function withTypedHero(body: string, hero: { eyebrow: string; heroTitle: string; tagline: string }): string {
  const lines = body.split("\n\n");
  const h1 = lines.findIndex((l) => l.startsWith("# "));
  if (h1 < 0) return [hero.eyebrow, hero.heroTitle && `# ${hero.heroTitle}`, hero.tagline, body].filter(Boolean).join("\n\n");
  if (hero.heroTitle) lines[h1] = `# ${hero.heroTitle}`;
  if (hero.eyebrow && h1 > 0 && lines[h1 - 1].length <= 80 && !lines[h1 - 1].startsWith("#")) lines[h1 - 1] = hero.eyebrow;
  if (hero.tagline && lines[h1 + 1] && !lines[h1 + 1].startsWith("#") && !lines[h1 + 1].startsWith("- ")) lines[h1 + 1] = hero.tagline;
  return lines.join("\n\n");
}

function initSeoCard(slug: string, techName: string, total: number) {
  // The project count the page shows (read when scoring); the editor's own list can be empty.
  const box = document.getElementById("seo-result")!;
  const run = document.getElementById("seo-run") as HTMLButtonElement;
  const fixBtn = document.getElementById("seo-fix") as HTMLButtonElement;
  const note = document.getElementById("seo-fix-note")!;
  const el = (k: string) => document.getElementById(`f-${k}`) as HTMLInputElement | HTMLTextAreaElement;
  const copy = () => Object.fromEntries(COPY_FIELDS.map((k) => [k, el(k).value])) as Record<(typeof COPY_FIELDS)[number], string>;
  // Outdated when the copy this editor owns changed since the score (the project cards move daily).
  const currentKey = () => { const c = copy(); return `${c.seoTitle.length + c.eyebrow.length + c.heroTitle.length}:${c.seoDescription.length + c.tagline.length}:${c.footerMd.length}`; };
  let last: SeoScore | null = null;

  function render(r: SeoScore | null) {
    if (!r) { box.innerHTML = `<p class="dv-muted-sm" style="margin:0;">Not scored yet.</p>`; return; }
    const tone = r.score >= 80 ? "var(--success, #22c55e)" : r.score >= 60 ? "var(--warning, #f59e0b)" : "var(--destructive)";
    const mark = { good: ["circle-check", "dv-seo-good"], warn: ["circle-alert", "dv-seo-warn"], bad: ["circle-x", "dv-seo-bad"] } as const;
    const stale = r.contentKey !== currentKey();
    box.innerHTML = `
      <div class="flex items-center gap-4">
        <div class="dv-seo-ring" style="--p:${r.score};--c:${tone}" role="img" aria-label="SEO score ${r.score} out of 100"><span>${r.score}</span></div>
        <div class="min-w-0 flex-1"><p class="m-0 text-sm">${esc(r.summary)}</p>
          <p class="dv-muted-sm" style="margin:4px 0 0;">${esc(new Date(r.scoredAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }))}${stale ? ' · <span class="dv-pill dv-pill-warn">outdated</span>' : ""}</p></div>
      </div>
      <ul class="dv-seo-checks">${r.checks.map((c) => `<li><span class="${mark[c.status]?.[1] ?? ""}">${icon(mark[c.status]?.[0] ?? "circle-alert")}</span><div><strong>${esc(c.name)}</strong><span>${esc(c.detail)}</span></div></li>`).join("")}</ul>
      ${r.suggestions.length ? `<div class="dv-label" style="margin-top:12px;">Suggestions</div><ul class="dv-panel-list">${r.suggestions.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}`;
    fixBtn.disabled = false;
    fixBtn.title = "Rewrite the title tag, meta description, hero copy and footer text with Claude Opus 5.5 (through Cursor), from this score, and save";
  }
  for (const k of COPY_FIELDS) el(k).addEventListener("input", () => { if (last) render(last); });

  devCall("seo-score", undefined, "GET", `?type=technology&id=${encodeURIComponent(slug)}`)
    .then((r: { score: SeoScore | null }) => { last = r.score; render(last); }).catch(() => render(null));

  run.addEventListener("click", async () => {
    run.disabled = true;
    run.textContent = "Scoring…";
    try {
      const page = pageMarkdown(await (await fetch(`/${slug}/`)).text());
      const c = copy();
      if (page.total) total = page.total;
      last = await devCall("seo-score", {
        type: "technology", id: slug, titleIsTag: true, contentKey: currentKey(),
        title: c.seoTitle.trim() || page.title, description: c.seoDescription.trim() || page.description,
        // The page's own text, with the hero and the footer text as typed here (the footer sits last on the page).
        body: [withTypedHero(page.body, { eyebrow: c.eyebrow.trim(), heroTitle: c.heroTitle.trim(), tagline: c.tagline.trim().replaceAll("{total}", total.toLocaleString("en-US")) }),
          c.footerMd.trim().replaceAll("{total}", total.toLocaleString("en-US"))].filter(Boolean).join("\n\n"),
      });
      render(last);
    } catch (err) {
      toast(`Could not score: ${(err as Error).message}`);
    } finally {
      run.disabled = false;
      run.textContent = "Score this page";
    }
  });

  const save = () => (document.getElementById("save-domain") as HTMLButtonElement).click();
  fixBtn.addEventListener("click", async () => {
    const before = copy();
    fixBtn.disabled = true;
    fixBtn.textContent = "Rewriting…";
    note.innerHTML = "";
    try {
      // The page's own facts for the footer text: its category filters and top project cards.
      const page = pageMarkdown(await (await fetch(`/${slug}/`)).text());
      if (page.total) total = page.total;
      const catalog = page.body.split("\n\n").filter((l) => l.startsWith("- [")).slice(0, 15).join("\n");
      const r = await devCall("seo-fix", { type: "technology", id: slug, total, catalog, ...before });
      const next = { seoTitle: r.title, seoDescription: r.metaDescription, eyebrow: r.eyebrow, heroTitle: r.heroTitle, tagline: r.tagline, footerMd: r.footerMd };
      for (const k of COPY_FIELDS) if (next[k]) { el(k).value = next[k]; el(k).dispatchEvent(new Event("input", { bubbles: true })); }
      save();
      note.innerHTML = `<p class="dv-muted-sm" style="margin:10px 0 0;">Rewritten by ${esc(r.model)} in ${r.seconds}s and saved. Score again to see the new grade.</p>`
        + (r.warnings.length ? `<ul class="dv-panel-list" style="margin-top:6px;">${r.warnings.map((w: string) => `<li class="dv-seo-warn">${esc(w)}</li>`).join("")}</ul>` : "")
        + `<button class="dv-button dv-sm" id="seo-fix-undo" type="button" style="margin-top:8px;">Undo</button>`;
      document.getElementById("seo-fix-undo")!.addEventListener("click", () => {
        for (const k of COPY_FIELDS) { el(k).value = before[k]; el(k).dispatchEvent(new Event("input", { bubbles: true })); }
        save();
        note.innerHTML = `<p class="dv-muted-sm" style="margin:10px 0 0;">The previous copy is back and saved.</p>`;
      });
    } catch (err) {
      toast(`Could not fix: ${(err as Error).message}`);
    } finally {
      fixBtn.textContent = "Fix SEO with AI";
      fixBtn.disabled = !last;
    }
  });
}
