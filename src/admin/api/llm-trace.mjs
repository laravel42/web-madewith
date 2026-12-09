// Every LLM call the admin, the jobs and the API server make, with its full prompt and reply:
// one JSON line per call in workers/logs/llm/<YYYY-MM-DD>.jsonl (UTC day), read by the admin's
// Logs page. Python workers write the same lines through workers/utils/llm_trace.py.
//
// A line: { id, at, source, caller, provider, endpoint, model, prompt, response, ms, ok, error,
//           usage, params }. prompt is the text or the chat messages as sent; endpoint is the
// host only, and no API key or header is ever written.
import fs from "node:fs";
import { basename, join } from "node:path";
import { randomUUID } from "node:crypto";

const REPO = new URL("../../..", import.meta.url).pathname.replace(/\/$/, "");
export const LLM_LOG_DIR = join(REPO, "workers", "logs", "llm");

/** Who made the call: the job script's name, or "admin" for the dev server. */
function source() {
  const script = process.argv[1] ? basename(process.argv[1]) : "";
  return /astro|vite/.test(process.argv.join(" ")) || !script ? "admin" : script;
}

const host = (url) => { try { return new URL(url).host; } catch { return url || ""; } };

/** Append one call to today's log. Never throws: tracing must not break the call it records. */
export function traceLlm(entry) {
  try {
    fs.mkdirSync(LLM_LOG_DIR, { recursive: true });
    const at = new Date();
    const line = JSON.stringify({
      id: randomUUID(), at: at.toISOString(), source: entry.source || source(), caller: entry.caller || "",
      provider: entry.provider || "", endpoint: host(entry.endpoint || ""), model: entry.model || "",
      prompt: entry.prompt ?? "", response: entry.response ?? "", ms: entry.ms ?? null,
      ok: !entry.error, error: entry.error ? String(entry.error).slice(0, 2000) : null,
      usage: entry.usage ?? null, params: entry.params ?? null,
    }) + "\n";
    // One write per line: O_APPEND keeps lines from parallel workers whole.
    fs.appendFileSync(join(LLM_LOG_DIR, `${at.toISOString().slice(0, 10)}.jsonl`), line);
  } catch { /* the log is best effort */ }
}

/** Run `fn` (returning { response, usage? } or a string) and trace it, success or failure. */
export async function traced(info, fn) {
  const t0 = Date.now();
  try {
    const out = await fn();
    const response = typeof out === "string" ? out : out?.response;
    traceLlm({ ...info, response, usage: typeof out === "object" ? out?.usage : undefined, ms: Date.now() - t0 });
    return out;
  } catch (err) {
    traceLlm({ ...info, ms: Date.now() - t0, error: err?.message || String(err) });
    throw err;
  }
}

// ── reading (the admin's Logs page) ─────────────────────────────────────────
export function llmLogDays() {
  if (!fs.existsSync(LLM_LOG_DIR)) return [];
  return fs.readdirSync(LLM_LOG_DIR).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).map((f) => f.slice(0, 10)).sort().reverse();
}

function readDay(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return [];
  const file = join(LLM_LOG_DIR, `${day}.jsonl`);
  if (!fs.existsSync(file)) return [];
  const out = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line) continue;
    try { out.push(JSON.parse(line)); } catch { /* a line cut by a crash */ }
  }
  return out.reverse();
}

const promptText = (p) => (typeof p === "string" ? p : JSON.stringify(p));
const preview = (e) => {
  const p = typeof e.prompt === "string" ? e.prompt : Array.isArray(e.prompt) ? e.prompt.map((m) => (typeof m?.content === "string" ? m.content : JSON.stringify(m?.content ?? m))).join("\n") : JSON.stringify(e.prompt);
  return p.replace(/\s+/g, " ").slice(0, 220);
};

/** One day's calls, newest first, without the full text (prompt and reply previews and sizes). */
export function listLlmLog({ day, q = "", source = "", status = "", offset = 0, limit = 50 }) {
  const needle = q.toLowerCase();
  let rows = readDay(day);
  if (source) rows = rows.filter((e) => e.source === source);
  if (status) rows = rows.filter((e) => (status === "ok" ? e.ok : !e.ok));
  if (needle) rows = rows.filter((e) => `${e.caller} ${e.model} ${e.provider} ${promptText(e.prompt)} ${e.response}`.toLowerCase().includes(needle));
  const sources = [...new Set(readDay(day).map((e) => e.source))].sort();
  return {
    total: rows.length, sources,
    rows: rows.slice(offset, offset + limit).map((e) => ({
      id: e.id, at: e.at, source: e.source, caller: e.caller, provider: e.provider, model: e.model, ms: e.ms, ok: e.ok,
      error: e.error, usage: e.usage, preview: preview(e), promptChars: promptText(e.prompt).length, responseChars: String(e.response ?? "").length,
    })),
  };
}

/** One call in full. */
export function readLlmCall(day, id) {
  return readDay(day).find((e) => e.id === id) ?? null;
}
