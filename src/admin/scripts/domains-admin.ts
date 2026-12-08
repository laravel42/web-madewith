import { api, esc, post, toast } from "./admin";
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

type DomainRow = { slug: string; techName: string; group: string; pageUrl: string; projects: number; edited: boolean; updated: string };

/** The Technologies list, on the admin's shared data table (scripts/data-table.ts). */
export async function initDomainsTable(mount: HTMLElement, counts: Record<string, number>, groups: Record<string, string>, updated: Record<string, string> = {}) {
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
        visibleCategories,
      };
      await post(`domains/${slug}`, body, "Domain settings saved");
    });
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
