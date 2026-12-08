// Markdown editor for the dev control panel: Edit, Preview and Split modes over
// a plain textarea (the form still submits the textarea), a toolbar, and
// Ctrl/Cmd+B, I, K shortcuts. The preview uses the site's own renderer for that
// kind of content, so it matches the published page.

type Mode = "edit" | "preview" | "split";
const MODE_KEY = "mw-admin-md-mode";

interface Tool { label: string; title: string; run: (t: HTMLTextAreaElement) => void }

function replaceSelection(t: HTMLTextAreaElement, make: (selected: string) => { text: string; select?: [number, number] }) {
  const { selectionStart: start, selectionEnd: end, value } = t;
  const { text, select } = make(value.slice(start, end));
  t.focus();
  t.setRangeText(text, start, end, "end");
  if (select) t.setSelectionRange(start + select[0], start + select[1]);
  t.dispatchEvent(new Event("input", { bubbles: true }));
}

const wrap = (before: string, after = before, placeholder = "text") => (t: HTMLTextAreaElement) =>
  replaceSelection(t, (sel) => {
    const inner = sel || placeholder;
    return { text: `${before}${inner}${after}`, select: [before.length, before.length + inner.length] };
  });

/** Prefix every selected line (or the current one). */
const prefixLines = (prefix: (i: number) => string) => (t: HTMLTextAreaElement) => {
  const { value } = t;
  const lineStart = value.lastIndexOf("\n", t.selectionStart - 1) + 1;
  const nl = value.indexOf("\n", t.selectionEnd);
  const lineEnd = nl === -1 ? value.length : nl;
  t.setSelectionRange(lineStart, lineEnd);
  replaceSelection(t, (sel) => ({ text: sel.split("\n").map((l, i) => prefix(i) + l.replace(/^(#{1,6} |[-*] |\d+\. |> )/, "")).join("\n") }));
};

const insertBlock = (block: string) => (t: HTMLTextAreaElement) =>
  replaceSelection(t, (sel) => {
    const before = t.selectionStart > 0 && !t.value.slice(0, t.selectionStart).endsWith("\n\n") ? "\n\n" : "";
    return { text: `${before}${block.replace("$SEL", sel || "")}\n` };
  });

const TOOLS: Tool[] = [
  { label: "H2", title: "Section heading", run: prefixLines(() => "## ") },
  { label: "H3", title: "Sub-heading", run: prefixLines(() => "### ") },
  { label: "B", title: "Bold (Ctrl+B)", run: wrap("**") },
  { label: "I", title: "Italic (Ctrl+I)", run: wrap("*") },
  { label: "Link", title: "Link (Ctrl+K)", run: (t) => replaceSelection(t, (sel) => {
    const label = sel || "link text";
    return { text: `[${label}](https://)`, select: [label.length + 3, label.length + 11] };
  }) },
  { label: "`code`", title: "Inline code", run: wrap("`", "`", "code") },
  { label: "{ }", title: "Code block", run: insertBlock("```\n$SEL\n```") },
  { label: "• List", title: "Bullet list", run: prefixLines(() => "- ") },
  { label: "1. List", title: "Numbered list", run: prefixLines((i) => `${i + 1}. `) },
  { label: "❝", title: "Quote", run: prefixLines(() => "> ") },
  { label: "Tip", title: "Tip callout", run: insertBlock("> [!TIP]\n> $SEL") },
  { label: "Table", title: "Table", run: insertBlock("| Column | Column |\n| --- | --- |\n| Cell | Cell |") },
];

export function mountMarkdownEditor(textarea: HTMLTextAreaElement, render: (md: string) => string) {
  const shell = document.createElement("div");
  shell.className = "dv-mde";
  shell.innerHTML = `
    <div class="dv-mde-bar">
      <div class="dv-mde-tools">${TOOLS.map((t, i) => `<button type="button" data-tool="${i}" title="${t.title}">${t.label}</button>`).join("")}</div>
      <div class="dv-mde-modes" role="tablist">
        <button type="button" data-mode="edit" role="tab">Edit</button>
        <button type="button" data-mode="preview" role="tab">Preview</button>
        <button type="button" data-mode="split" role="tab">Split</button>
      </div>
    </div>
    <div class="dv-mde-panes"><div class="dv-mde-edit"></div><div class="dv-mde-preview dv-preview"></div></div>
    <div class="dv-mde-status"></div>`;
  textarea.replaceWith(shell);
  shell.querySelector(".dv-mde-edit")!.append(textarea);
  const preview = shell.querySelector<HTMLElement>(".dv-mde-preview")!;
  const status = shell.querySelector<HTMLElement>(".dv-mde-status")!;

  let mode: Mode = "edit";
  try { mode = (localStorage.getItem(MODE_KEY) as Mode) || "edit"; } catch { /* storage blocked */ }

  const refresh = () => {
    const md = textarea.value;
    const words = md.split(/\s+/).filter(Boolean).length;
    status.textContent = `${words.toLocaleString()} words · ${md.length.toLocaleString()} characters`;
    if (mode === "edit") return;
    try {
      preview.innerHTML = render(md) || `<p class="dv-muted">Nothing to preview.</p>`;
    } catch (e) {
      preview.textContent = `Preview failed: ${(e as Error).message}`;
    }
  };
  const setMode = (m: Mode) => {
    mode = m;
    shell.dataset.mode = m;
    shell.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.mode === m)));
    try { localStorage.setItem(MODE_KEY, m); } catch { /* storage blocked */ }
    refresh();
  };

  let timer = 0;
  textarea.addEventListener("input", () => { clearTimeout(timer); timer = window.setTimeout(refresh, 150); });
  shell.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode as Mode)));
  shell.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((b) => b.addEventListener("click", () => {
    if (mode === "preview") setMode("edit");
    TOOLS[Number(b.dataset.tool)].run(textarea);
  }));
  textarea.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    const tool = k === "b" ? TOOLS[2] : k === "i" ? TOOLS[3] : k === "k" ? TOOLS[4] : null;
    if (tool) { e.preventDefault(); tool.run(textarea); }
  });
  // In split mode, keep the preview roughly level with the text being edited.
  textarea.addEventListener("scroll", () => {
    if (mode !== "split") return;
    const ratio = textarea.scrollTop / Math.max(1, textarea.scrollHeight - textarea.clientHeight);
    preview.scrollTop = ratio * (preview.scrollHeight - preview.clientHeight);
  });
  setMode(mode);
}
