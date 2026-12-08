// Client helpers for the dev-only admin pages: call /admin/dev-api/<action>
// (src/admin/api/dev-actions.ts) and report the result.

export async function devCall(action: string, body?: unknown, method: "GET" | "POST" = "POST", query = "") {
  const res = await fetch(`/admin/dev-api/${action}/${query}`, {
    method,
    headers: { "x-admin-dev": "1", ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok || data.error) throw new Error(data.error || data.output || `HTTP ${res.status}`);
  return data;
}

export function toast(message: string) {
  const t = document.getElementById("admin-toast");
  if (!t) return;
  t.textContent = message;
  t.classList.remove("opacity-0", "pointer-events-none");
  t.classList.add("opacity-100");
  setTimeout(() => {
    t.classList.add("opacity-0", "pointer-events-none");
    t.classList.remove("opacity-100");
  }, 3500);
}

export const esc = (s: unknown) =>
  String(s ?? "").replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);

/** Wire every [data-action] button: POST its action with the data-* payload, show the output, reload on success. */
export function wireActionButtons(root: ParentNode = document) {
  root.querySelectorAll<HTMLButtonElement>("button[data-action]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const confirmText = btn.dataset.confirm;
      if (confirmText && !confirm(confirmText)) return;
      const out = document.getElementById(btn.dataset.output || "action-output");
      const label = btn.textContent;
      btn.disabled = true;
      btn.textContent = "Working…";
      try {
        const body: Record<string, unknown> = {};
        if (btn.dataset.slug) body.slug = btn.dataset.slug;
        if (btn.dataset.rulesOnly) body.rulesOnly = btn.dataset.rulesOnly === "1";
        if (btn.dataset.deploy) body.deploy = btn.dataset.deploy === "1";
        const r = await devCall(btn.dataset.action!, body);
        if (out) out.textContent = r.output || "Done.";
        toast(r.output?.split("\n").filter(Boolean).at(-1) || "Done");
        if (btn.dataset.reload !== "0") setTimeout(() => location.reload(), 1200);
      } catch (e) {
        if (out) out.textContent = String((e as Error).message);
        toast(`Failed: ${(e as Error).message.slice(0, 120)}`);
      } finally {
        btn.disabled = false;
        btn.textContent = label;
      }
    });
  });
}
