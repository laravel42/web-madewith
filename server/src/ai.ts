/**
 * LLM second opinion for low-confidence classifications. The rule engine
 * (shared/classify.mjs) handles clear cases; repos below LOW_CONFIDENCE get a
 * one-label answer from a small model over a Chat Completions API:
 *
 *   1. the Neon AI Gateway, when NEON_AI_GATEWAY_BASE_URL + NEON_AI_GATEWAY_TOKEN
 *      are set (written to .env by `neon deploy`; model NEON_AI_GATEWAY_MODEL,
 *      default claude-haiku-4-5);
 *   2. OpenAI, when OPENAI_API_KEY is set (also the fallback if the gateway fails,
 *      e.g. before the Neon account has AI Gateway credits).
 *
 * Results are cached in Redis by repo id. Entirely optional: with neither
 * configured, or when every call fails, the rule engine's answer stands.
 */
import { CATEGORIES, CATEGORY_BLURBS, LOW_CONFIDENCE, classifyDetailed, type Category } from "./classify";
// @ts-expect-error: a plain .mjs module shared with the admin (the admin's Logs page)
import { traceLlm } from "../../src/admin/api/llm-trace.mjs";
import type { Project } from "./scrape";
import type { Kv } from "./types";

const ENDPOINT = "https://api.openai.com/v1/chat/completions";
const DEFAULT_MODEL = "gpt-4o-mini";
const CACHE_TTL = 60 * 60 * 24 * 30;

/** Prompt is generated from categories.json so it always matches the taxonomy. */
const SYSTEM = `You classify GitHub repositories into exactly one catalog category.

Categories:
${CATEGORIES.map((c) => `- ${c}: ${CATEGORY_BLURBS.get(c) ?? ""}`).join("\n")}

Reply with the category name only — nothing else.`;

export interface AiOpts {
  /** OpenAI key (fallback provider). */
  apiKey?: string;
  model?: string;
}

interface Provider { name: string; endpoint: string; apiKey: string; model: string }

/** The providers to try, in order: Neon AI Gateway, then OpenAI. */
export function aiProviders(opts: AiOpts = {}): Provider[] {
  const list: Provider[] = [];
  const base = (process.env.NEON_AI_GATEWAY_BASE_URL || "").replace(/\/+$/, "");
  const token = process.env.NEON_AI_GATEWAY_TOKEN;
  if (base && token) {
    // The gateway's unified, OpenAI Chat Completions-compatible dialect (/v1).
    list.push({ name: "Neon AI Gateway", endpoint: `${base}/v1/chat/completions`, apiKey: token, model: process.env.NEON_AI_GATEWAY_MODEL || "claude-haiku-4-5" });
  }
  if (opts.apiKey) list.push({ name: "OpenAI", endpoint: ENDPOINT, apiKey: opts.apiKey, model: opts.model || DEFAULT_MODEL });
  return list;
}

/** Whether any model provider is configured. */
export const aiConfigured = (opts: AiOpts = {}) => aiProviders(opts).length > 0;

/** Extract a valid category from a model reply, or null. */
export function parseCategory(reply: unknown): Category | null {
  if (typeof reply !== "string") return null;
  const text = reply.trim().toLowerCase();
  for (const c of CATEGORIES) if (text === c.toLowerCase()) return c;
  for (const c of CATEGORIES) if (text.includes(c.toLowerCase())) return c;
  return null;
}

async function askProvider(provider: Provider, project: Project): Promise<string | null> {
  const messages = [
    { role: "system", content: SYSTEM },
    {
      role: "user",
      content: `Repository: ${project.fullName}\nDescription: ${project.desc || "(none)"}\nTopics: ${project.topics.join(", ") || "(none)"}`,
    },
  ];
  const t0 = Date.now();
  const trace = { source: "api-server", caller: `classify ${project.fullName}`, provider: provider.name, endpoint: provider.endpoint, model: provider.model, prompt: messages, params: { max_tokens: 16, temperature: 0 } };
  try {
    const res = await fetch(provider.endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ model: provider.model, max_tokens: 16, temperature: 0, messages }),
    });
    if (!res.ok) {
      const body = (await res.text().catch(() => "")).slice(0, 200);
      throw new Error(`${provider.name} ${res.status}${body ? `: ${body}` : ""}`);
    }
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }>; usage?: unknown };
    const reply = data.choices?.[0]?.message?.content ?? null;
    traceLlm({ ...trace, response: reply ?? "", usage: data.usage, ms: Date.now() - t0 });
    return reply;
  } catch (e) {
    traceLlm({ ...trace, ms: Date.now() - t0, error: (e as Error).message });
    throw e;
  }
}

/** Ask each provider in turn; the first answer wins. Throws the last error when all fail. */
export async function askModel(project: Project, opts: AiOpts = {}): Promise<{ reply: string | null; provider: string }> {
  let last: Error = new Error("no AI provider configured");
  for (const provider of aiProviders(opts)) {
    try {
      return { reply: await askProvider(provider, project), provider: provider.name };
    } catch (e) {
      last = e as Error;
    }
  }
  throw last;
}

/**
 * Re-classify low-confidence projects in place. Mutates `projects`.
 * Returns how many were re-labeled by the model.
 */
export async function refineCategories(kv: Kv, projects: Project[], opts: AiOpts): Promise<number> {
  if (!aiConfigured(opts)) return 0;
  let changed = 0;

  for (const p of projects) {
    const ruled = classifyDetailed({ name: p.name, description: p.desc, topics: p.topics });
    if (ruled.confidence >= LOW_CONFIDENCE) continue;

    const cacheKey = `aicat:v2:${p.githubId}`;
    try {
      const cached = await kv.get(cacheKey);
      if (cached && (CATEGORIES as readonly string[]).includes(cached)) {
        if (p.category !== cached) { p.category = cached as Category; changed++; }
        continue;
      }

      const category = parseCategory((await askModel(p, opts)).reply);
      if (!category) continue; // contract violated — keep the rule-based answer
      await kv.put(cacheKey, category, { ttlSeconds: CACHE_TTL }).catch(() => {});
      if (p.category !== category) { p.category = category; changed++; }
    } catch (e) {
      // AI is best-effort — never fail a scrape over it.
      console.log(`ai classify failed for ${p.fullName}: ${(e as Error).message}`);
    }
  }
  return changed;
}
