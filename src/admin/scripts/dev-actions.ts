// Browser side of the dev-only control panel: call /admin/dev-api/<action>
// (src/admin/api/dev-actions.mjs), wire action buttons, follow job logs.

export async function devCall(action: string, body?: unknown, method: "GET" | "POST" = "POST", query = "") {
  const res = await fetch(`/admin/dev-api/${action}/${query}`, {
    method,
    headers: { "x-admin-dev": "1", ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) {
    // The admin session ended (12 hours, or signed out elsewhere): sign in again.
    location.assign(`/admin/login/?next=${encodeURIComponent(location.pathname + location.search)}`);
    throw new Error("Signed out");
  }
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

const PAYLOAD_KEYS = ["slug", "repo", "video", "path", "to", "job", "param"] as const;

/**
 * Wire every button[data-action] under root. The payload comes from data-slug,
 * data-repo, data-video, data-path, data-to, data-job, data-param,
 * data-rules-only and data-deploy; data-confirm asks first; data-prompt asks
 * for a value that becomes `to` (or `param` with data-prompt-into="param").
 * After success the page reloads unless data-reload="0", or follows the job's
 * log when the action started one.
 */
export function wireActionButtons(root: ParentNode = document) {
  root.querySelectorAll<HTMLButtonElement>("button[data-action]").forEach((btn) => {
    if (btn.dataset.wired) return;
    btn.dataset.wired = "1";
    btn.addEventListener("click", async () => {
      const d = btn.dataset;
      if (d.confirm && !confirm(d.confirm)) return;
      const body: Record<string, unknown> = {};
      for (const k of PAYLOAD_KEYS) if (d[k]) body[k] = d[k];
      if (d.rulesOnly) body.rulesOnly = d.rulesOnly === "1";
      if (d.deploy) body.deploy = d.deploy === "1";
      if (d.paused) body.paused = d.paused === "1";
      if (d.prompt !== undefined) {
        const value = prompt(d.prompt, d.promptDefault || "");
        if (value === null) return;
        body[d.promptInto || "to"] = value.trim();
      }
      const out = document.getElementById(d.output || "action-output");
      const label = btn.textContent;
      btn.disabled = true;
      btn.textContent = "Working…";
      try {
        const r = await devCall(d.action!, body);
        if (out) out.textContent = r.output || "Done.";
        toast(String(r.output || "Done").split("\n").filter(Boolean).at(-1)!.slice(0, 160));
        if (r.unit) followJob(r.unit, r.label);
        else if (d.reload !== "0") setTimeout(() => location.reload(), 1200);
      } catch (e) {
        if (out) out.textContent = String((e as Error).message);
        toast(`Failed: ${(e as Error).message.slice(0, 140)}`);
      } finally {
        btn.disabled = false;
        btn.textContent = label;
      }
    });
  });
}

/** Stream a job's log into #job-log (polling), then refresh the job list. */
export async function followJob(unit: string, label = "") {
  const box = document.getElementById("job-log");
  const title = document.getElementById("job-log-title");
  if (!box) {
    location.href = `/admin/logs/jobs/?follow=${encodeURIComponent(unit)}`;
    return;
  }
  if (title) title.textContent = label || unit;
  box.textContent = "";
  let offset = 0;
  for (;;) {
    try {
      const r = await devCall("job-log", undefined, "GET", `?unit=${encodeURIComponent(unit)}&offset=${offset}`);
      if (r.text) {
        box.textContent += r.text;
        box.scrollTop = box.scrollHeight;
      }
      offset = r.offset;
      if (r.done) break;
    } catch (e) {
      box.textContent += `\n[${(e as Error).message}]`;
      break;
    }
    await new Promise((res) => setTimeout(res, 1500));
  }
  document.dispatchEvent(new CustomEvent("job-finished", { detail: unit }));
}
