// SEO data for the admin's SEO page, from DataForSEO (https://docs.dataforseo.com/v3/).
//
// Paid calls happen only when the editor presses "Refresh data" (refreshSeo); the
// page itself reads the last snapshot (readSeo), so opening it costs nothing. Each
// refresh is about $0.25: domain overview, monthly history, the top 1,000 ranked
// keywords and 20 competitors, all for Google US in English. Snapshots are kept in
// workers/logs/seo/ (gitignored): latest.json plus one file per refresh.
//
// Credentials: DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD (the API password from the
// dashboard's API Access tab) in the repo .env, sent as HTTP basic auth.
import fs from "node:fs";
import { join } from "node:path";
import pg from "pg";

const API = "https://api.dataforseo.com/v3";
export const SEO_TARGET = "madewithwhat.net";
const LOCATION = 2840; // United States
const LANGUAGE = "en";
const KEYWORDS = 1000;

const dir = (root) => join(root, "workers", "logs", "seo");

function credentials(root) {
  const values = {};
  const path = join(root, ".env");
  if (fs.existsSync(path)) {
    for (const line of fs.readFileSync(path, "utf8").split("\n")) {
      const m = line.match(/^\s*(DATAFORSEO_LOGIN|DATAFORSEO_PASSWORD)\s*=\s*(.*?)\s*$/);
      if (m) values[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
    }
  }
  const login = process.env.DATAFORSEO_LOGIN || values.DATAFORSEO_LOGIN;
  const password = process.env.DATAFORSEO_PASSWORD || values.DATAFORSEO_PASSWORD;
  if (!login || !password) throw new Error("DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD are missing from .env");
  return "Basic " + Buffer.from(`${login}:${password}`).toString("base64");
}

/** One API call; returns { result, cost }. */
async function call(auth, path, task) {
  const res = await fetch(`${API}/${path}`, {
    method: task ? "POST" : "GET",
    headers: { Authorization: auth, "content-type": "application/json" },
    body: task ? JSON.stringify([task]) : undefined,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.status_code !== 20000) throw new Error(`DataForSEO ${path}: ${body.status_message || res.status}`);
  const t = body.tasks?.[0];
  if (!t || t.status_code !== 20000) throw new Error(`DataForSEO ${path}: ${t?.status_message || "no task"}`);
  return { result: t.result?.[0] ?? {}, cost: Number(t.cost) || 0 };
}

const organic = (metrics) => {
  const o = metrics?.organic ?? {};
  const band = (...keys) => keys.reduce((n, k) => n + (o[k] || 0), 0);
  return {
    keywords: o.count || 0,
    traffic: Math.round(o.etv || 0),
    value: Math.round(o.estimated_paid_traffic_cost || 0),
    top3: band("pos_1", "pos_2_3"),
    top10: band("pos_4_10"),
    page2: band("pos_11_20"),
    deeper: band("pos_21_30", "pos_31_40", "pos_41_50", "pos_51_60", "pos_61_70", "pos_71_80", "pos_81_90", "pos_91_100"),
    isNew: o.is_new || 0, up: o.is_up || 0, down: o.is_down || 0, lost: o.is_lost || 0,
  };
};

/** The last snapshot, or null before the first refresh. */
export function readSeo(root) {
  try {
    return JSON.parse(fs.readFileSync(join(dir(root), "latest.json"), "utf8"));
  } catch {
    return null;
  }
}

/** Account balance only (free). */
export async function seoBalance(root) {
  const { result } = await call(credentials(root), "appendix/user_data");
  return Number(result.money?.balance) || 0;
}

/** Fetch everything the SEO page shows, save it, and return it (about $0.25). */
export async function refreshSeo(root) {
  const auth = credentials(root);
  const base = { target: SEO_TARGET, location_code: LOCATION, language_code: LANGUAGE };
  const [overview, history, ranked, rivals] = await Promise.all([
    call(auth, "dataforseo_labs/google/domain_rank_overview/live", base),
    call(auth, "dataforseo_labs/google/historical_rank_overview/live", base),
    call(auth, "dataforseo_labs/google/ranked_keywords/live", { ...base, limit: KEYWORDS, order_by: ["ranked_serp_element.serp_item.etv,desc"] }),
    call(auth, "dataforseo_labs/google/competitors_domain/live", { ...base, limit: 20, exclude_top_domains: true }),
  ]);
  const balance = await seoBalance(root).catch(() => null);

  const snapshot = {
    fetchedAt: new Date().toISOString(),
    target: SEO_TARGET,
    market: "Google US, English",
    cost: Math.round((overview.cost + history.cost + ranked.cost + rivals.cost) * 10000) / 10000,
    balance,
    overview: organic(overview.result.items?.[0]?.metrics),
    history: (history.result.items || [])
      .map((it) => ({ month: `${it.year}-${String(it.month).padStart(2, "0")}`, ...organic(it.metrics) }))
      .sort((a, b) => a.month.localeCompare(b.month)),
    totalRanked: ranked.result.total_count || 0,
    keywords: (ranked.result.items || []).map((it) => {
      const k = it.keyword_data ?? {};
      const s = it.ranked_serp_element?.serp_item ?? {};
      const ch = s.rank_changes ?? {};
      const url = s.url || "";
      return {
        keyword: k.keyword || "",
        volume: k.keyword_info?.search_volume ?? 0,
        intent: k.search_intent_info?.main_intent || "",
        position: s.rank_group ?? null,
        previous: ch.previous_rank_absolute ?? null,
        change: ch.is_new ? "new" : ch.is_up ? "up" : ch.is_down ? "down" : "",
        traffic: Math.round((s.etv || 0) * 10) / 10,
        url,
        path: url.replace(/^https?:\/\/[^/]+/, "") || "/",
      };
    }),
    competitors: (rivals.result.items || []).filter((it) => it.domain !== SEO_TARGET).map((it) => ({
      domain: it.domain,
      shared: it.intersections || 0,
      avgPosition: Math.round((it.avg_position || 0) * 10) / 10,
      keywords: it.full_domain_metrics?.organic?.count || 0,
      traffic: Math.round(it.full_domain_metrics?.organic?.etv || 0),
    })),
  };

  fs.mkdirSync(dir(root), { recursive: true });
  const text = JSON.stringify(snapshot);
  fs.writeFileSync(join(dir(root), `${snapshot.fetchedAt.slice(0, 19).replace(/:/g, "-")}.json`), text);
  fs.writeFileSync(join(dir(root), "latest.json"), text);
  return snapshot;
}

// ── Article ideas: searches about a gallery's technology the site could answer ──
// One keyword_suggestions call per gallery (about $0.04 for 200 ideas): long-tail
// searches containing the technology's name, by US monthly volume. Saved in the
// seo_keyword_ideas table in Neon Postgres (server/migrations/0005_seo_keyword_ideas.sql),
// one row per gallery and search; finding a gallery again replaces its rows.

// Searches a MadeWithWhat article can serve (comparisons, lists, starters, built-with),
// as opposed to docs, versions, installs and brand look-ups.
const FITS = /\b(vs|versus|alternatives?|templates?|starters?|boilerplates?|examples?|projects?|open[- ]source|best|showcase|websites?|sites|built with|made with|apps?|admin|dashboards?|e-?commerce|cms|blogs?|ui|components?|librar(y|ies)|kits?|themes?|clones?|saas|portfolio|landing)\b/;
const OFF_TOPIC = /\b(docs?|documentation|versions?|install(ation)?|logo|icons?|npm|github|releases?|download|update|error|tutorial|course|jobs?|salary|interview|certification)\b/;

// One small pool for the admin (DATABASE_URL, Neon's pooled connection). verify-full:
// keep checking Neon's certificate (server/src/pg-url.ts).
let pool = null;
function db(root) {
  if (!pool) {
    const url = envValue(root, "DATABASE_URL");
    if (!url) throw new Error("DATABASE_URL is missing from .env");
    pool = new pg.Pool({ connectionString: url.replace(/([?&]sslmode=)(require|prefer|verify-ca)\b/, "$1verify-full"), max: 3 });
  }
  return pool;
}

/** Replace a gallery's saved ideas in one transaction. */
export async function saveIdeas(root, slug, ideas, fetchedAt = new Date().toISOString()) {
  const client = await db(root).connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM seo_keyword_ideas WHERE gallery = $1", [slug]);
    if (ideas.length) {
      await client.query(
        `INSERT INTO seo_keyword_ideas (gallery, keyword, volume, difficulty, intent, fits, fetched_at)
         SELECT $1, k, v, d, i, f, $7 FROM unnest($2::text[], $3::int[], $4::int[], $5::text[], $6::bool[]) AS t(k, v, d, i, f)
         ON CONFLICT (gallery, keyword) DO NOTHING`,
        [slug, ideas.map((x) => x.keyword), ideas.map((x) => x.volume), ideas.map((x) => x.difficulty), ideas.map((x) => x.intent), ideas.map((x) => x.fits), fetchedAt],
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function findIdeas(root, slug, techName) {
  const { result, cost } = await call(credentials(root), "dataforseo_labs/google/keyword_suggestions/live", {
    keyword: techName.toLowerCase(), location_code: LOCATION, language_code: LANGUAGE, limit: 200,
    include_seed_keyword: false, order_by: ["keyword_info.search_volume,desc"], filters: ["keyword_info.search_volume", ">", 30],
  });
  const ideas = (result.items || []).map((it) => {
    const keyword = it.keyword || "";
    const intent = it.search_intent_info?.main_intent || "";
    return {
      keyword,
      volume: it.keyword_info?.search_volume ?? 0,
      difficulty: it.keyword_properties?.keyword_difficulty ?? null,
      intent,
      fits: FITS.test(keyword) && !OFF_TOPIC.test(keyword) && intent !== "navigational",
    };
  });
  const saved = { slug, techName, fetchedAt: new Date().toISOString(), cost: Number(cost.toFixed(4)), ideas };
  await saveIdeas(root, slug, ideas, saved.fetchedAt);
  return saved;
}

/** Every gallery's saved ideas: [{ slug, techName, fetchedAt, ideas }]. */
export async function readIdeas(root) {
  const { rows } = await db(root).query(
    "SELECT gallery, keyword, volume, difficulty, intent, fits, fetched_at FROM seo_keyword_ideas ORDER BY gallery, volume DESC");
  const tech = new Map(JSON.parse(fs.readFileSync(join(root, "src", "config", "domain-catalog.json"), "utf8")).map((d) => [d.slug, d.techName || d.slug]));
  const byGallery = new Map();
  for (const r of rows) {
    const g = byGallery.get(r.gallery) ?? { slug: r.gallery, techName: tech.get(r.gallery) ?? r.gallery, fetchedAt: r.fetched_at.toISOString(), ideas: [] };
    g.ideas.push({ keyword: r.keyword, volume: r.volume, difficulty: r.difficulty, intent: r.intent, fits: r.fits });
    byGallery.set(r.gallery, g);
  }
  return [...byGallery.values()];
}

// ── Real search visits, from PostHog (free) ──
// Distinct sessions whose page view came from a search engine, by month and engine,
// plus the last 30 days. Read with a personal API key (POSTHOG_PERSONAL_API_KEY,
// query:read) from the PostHog US cloud; cached in workers/logs/seo/visits.json and
// refreshed at most once an hour when the SEO page opens.
const POSTHOG = "https://us.posthog.com/api/projects/@current/query/";
const ENGINES = "(^|\\\\.)(google\\\\.|bing\\\\.com|duckduckgo\\\\.com|yahoo\\\\.|yandex\\\\.|baidu\\\\.com|ecosia\\\\.org|search\\\\.brave\\\\.com|startpage\\\\.com|qwant\\\\.com)";
const ENGINE_NAME = `multiIf(properties.$referring_domain ILIKE '%google%', 'Google', properties.$referring_domain ILIKE '%bing%', 'Bing',
  properties.$referring_domain ILIKE '%duckduckgo%', 'DuckDuckGo', properties.$referring_domain ILIKE '%yahoo%', 'Yahoo', 'Other')`;

function envValue(root, key) {
  if (process.env[key]) return process.env[key];
  const path = join(root, ".env");
  if (!fs.existsSync(path)) return "";
  const m = fs.readFileSync(path, "utf8").match(new RegExp(`^\\s*${key}\\s*=\\s*(.*?)\\s*$`, "m"));
  return m ? m[1].replace(/^(['"])(.*)\1$/, "$2") : "";
}

async function hogql(root, query) {
  const key = envValue(root, "POSTHOG_PERSONAL_API_KEY");
  if (!key) throw new Error("POSTHOG_PERSONAL_API_KEY is missing from .env");
  const res = await fetch(POSTHOG, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ query: { kind: "HogQLQuery", query } }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`PostHog ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()).results || [];
}

export function readVisits(root) {
  try {
    return JSON.parse(fs.readFileSync(join(dir(root), "visits.json"), "utf8"));
  } catch {
    return null;
  }
}

/** Search visits by month (last 7 months) and in the last 30 days; cached for an hour. */
export async function searchVisits(root, maxAgeMs = 60 * 60 * 1000) {
  const cached = readVisits(root);
  if (cached && Date.now() - Date.parse(cached.fetchedAt) < maxAgeMs) return cached;
  const where = `event = '$pageview' AND match(properties.$referring_domain, '${ENGINES}')`;
  const [byMonth, last30] = await Promise.all([
    hogql(root, `SELECT toStartOfMonth(timestamp) AS m, ${ENGINE_NAME} AS engine, count(DISTINCT properties.$session_id)
      FROM events WHERE ${where} AND timestamp >= toStartOfMonth(now() - INTERVAL 6 MONTH) GROUP BY m, engine ORDER BY m`),
    hogql(root, `SELECT ${ENGINE_NAME} AS engine, count(DISTINCT properties.$session_id)
      FROM events WHERE ${where} AND timestamp >= now() - INTERVAL 30 DAY GROUP BY engine`),
  ]);
  const months = new Map();
  for (const [m, engine, n] of byMonth) {
    const key = String(m).slice(0, 7);
    const row = months.get(key) ?? { month: key, total: 0, engines: {} };
    row.engines[engine] = Number(n);
    row.total += Number(n);
    months.set(key, row);
  }
  const engines30 = Object.fromEntries(last30.map(([e, n]) => [e, Number(n)]));
  const visits = {
    fetchedAt: new Date().toISOString(),
    months: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)),
    last30: Object.values(engines30).reduce((a, b) => a + b, 0),
    engines30,
  };
  fs.mkdirSync(dir(root), { recursive: true });
  fs.writeFileSync(join(dir(root), "visits.json"), JSON.stringify(visits));
  return visits;
}

// ── SEO score (the editor's "SEO score" card, for articles, projects and videos) ──
// The countable facts are measured here (words, where the main phrase appears, title and
// description lengths, links, headings, tables); a Gemini model on the Neon AI Gateway
// reads the article with those facts and the site's skill digests
// (src/config/content-skills.json) and grades what needs judgement: search intent,
// answer-first structure, sourcing, depth. About $0.015 a score in Neon AI credits. The
// last score per page is kept in workers/logs/seo/scores/ (an article by its slug,
// a project or video as <kind>-<id>).
export const SCORE_MODEL = "gemini-3-8-flash";
// Bumped when what is graded changes, so older scores count as outdated:
// 2 = real title tags and meta descriptions (2026-12-08 template fixes).
export const SCORE_RULES = 2;

const words = (s) => (s.match(/[\p{L}\p{N}][\p{L}\p{N}'.-]*/gu) || []);
const has = (text, phrase) => !!phrase && text.toLowerCase().includes(phrase.toLowerCase());

export function articleFacts({ title = "", description = "", keyphrase = "", body = "" }) {
  const text = body.replace(/```[\s\S]*?```/g, " ");
  const first100 = words(text.replace(/^#+ .*$/gm, " ")).slice(0, 100).join(" ");
  const h2 = [...text.matchAll(/^##\s+(.+)$/gm)].map((m) => m[1]);
  const links = [...text.matchAll(/\]\((\S+?)\)/g)].map((m) => m[1]);
  const internal = links.filter((u) => u.startsWith("/") || /^https?:\/\/(www\.)?madewithwhat\.net/.test(u));
  const count = keyphrase ? (text.toLowerCase().match(new RegExp(keyphrase.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []).length : 0;
  return {
    words: words(text).length,
    keyphrase,
    keyphraseCount: count,
    keyphraseInTitle: has(title, keyphrase),
    keyphraseInDescription: has(description, keyphrase),
    keyphraseInFirst100Words: has(first100, keyphrase),
    keyphraseInH2: h2.some((h) => has(h, keyphrase)),
    titleLength: title.length,
    descriptionLength: description.length,
    h1: (text.match(/^#\s+/gm) || []).length,
    h2: h2.length,
    h3: (text.match(/^###\s+/gm) || []).length,
    tables: (text.match(/^\|.*\|\s*$\n^\|[\s:|-]+\|\s*$/gm) || []).length,
    internalLinks: internal.length,
    externalLinks: links.length - internal.length,
    sourcesSection: /^##\s+sources\b/im.test(text),
  };
}

function skillRubric(root) {
  try {
    const config = JSON.parse(fs.readFileSync(join(root, "src", "config", "content-skills.json"), "utf8"));
    return config.skills.filter((s) => s.enabled && s.generators.includes("articles") && s.digest)
      .map((s) => `${s.name}:\n${s.digest}`).join("\n\n");
  } catch {
    return "";
  }
}

// What each kind of page is, for the grader. Projects and videos follow the formats their
// writers produce (workers/projects/discovery_worker.py, workers/videos/summaries.py).
const KINDS = {
  article: {
    what: "a blog article. The page shows the title as its H1, so the body starts at H2 and has no H1 of its own; never ask for one",
    guide: `Titles about 50-60 characters, descriptions 140-160, the main phrase in the title, description, first 100 words and an
H2; descriptive internal links to the site's galleries and projects; tables for comparisons; specific, sourced claims with a
Sources section; a direct answer under each heading.`,
  },
  project: {
    what: "a project page: one open-source project in a technology gallery. The title is the page's title tag; the description is the summary shown on cards and as the meta description; the main text is the About section as the page shows it (about 450 words; its headings sit under the page's own H1, the project name, and H2, so ### is correct there)",
    guide: `The main phrase is the project's name: people search for it to learn what the project is. The summary should be 140-300
characters, start with the name and say what the project is and what it is built with. The About text should explain what it
does, for whom, its concrete features, stack, license and status, with specifics a searcher wants and no filler or invented
facts. The page template already links the gallery and similar projects, so links in the text are optional.`,
  },
  video: {
    what: "a video page: a developer video with an Overview and a Summary tab. The title is the page's title tag; the description is the SEO description (the Overview and the meta description); the main text is the Summary tab (a Markdown key-concepts document)",
    guide: `Infer the main phrase from the title: what someone would search to find this topic. The SEO description should be 140-160
characters and say what the viewer learns. The Summary should be 250-600 words, scannable (## headings, short lists), cover the
key concepts and terms people search for, and stay faithful to the video.`,
  },
};

/** opts (for comparisons): { model, endpoint: an OpenAI-compatible /v1 URL, token, save: false }. */
export async function scoreContent(root, kind, key, input, opts = {}) {
  const k = KINDS[kind];
  if (!k) throw new Error(`unknown kind ${kind}`);
  const model = opts.model ?? SCORE_MODEL;
  const gateway = envValue(root, "NEON_AI_GATEWAY_BASE_URL");
  const endpoint = opts.endpoint ?? (gateway ? `${gateway.replace(/\/$/, "")}/v1` : "");
  const token = opts.token ?? envValue(root, "NEON_AI_GATEWAY_TOKEN");
  if (!endpoint || !token) throw new Error("NEON_AI_GATEWAY_BASE_URL / NEON_AI_GATEWAY_TOKEN are missing from .env (neon env pull)");
  const facts = articleFacts(input);
  const prompt = `You are an SEO editor for MadeWithWhat (madewithwhat.net), a directory of open-source projects grouped by
the technology they are built with, with a developer blog. Score this page, ${k.what}, for how well it can rank on Google and
be cited by AI answers for its main search phrase, from 0 to 100.${input.context ? `\nAbout this page: ${input.context}` : ""}

Measured facts (trust these numbers; do not recount): ${JSON.stringify(facts)}

The site's SEO rules (from its skills):
${skillRubric(root)}

Guidance for this kind of page: ${k.guide}
Judge search-intent match, depth and originality from the text itself.
Give 6 to 10 checks, the most important first, each with a status ("good", "warn" or "bad") and one sentence that names the
concrete fix when it is not good. Then up to 5 suggestions, most valuable first. Be strict: 90+ only for an article that is
already excellent.

Main search phrase: ${facts.keyphrase || "(not set: infer it from the title)"}
Title: ${input.title}
Description: ${input.description}

Main text (Markdown):
${String(input.body).slice(0, 60000)}`;
  const schema = {
    type: "object",
    properties: {
      score: { type: "integer" },
      summary: { type: "string" },
      checks: { type: "array", items: { type: "object", properties: { name: { type: "string" }, status: { type: "string", enum: ["good", "warn", "bad"] }, detail: { type: "string" } }, required: ["name", "status", "detail"], additionalProperties: false } },
      suggestions: { type: "array", items: { type: "string" } },
    },
    required: ["score", "summary", "checks", "suggestions"],
    additionalProperties: false,
  };
  const started = Date.now();
  const res = await fetch(`${endpoint}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }], response_format: { type: "json_schema", json_schema: { name: "seo_score", strict: true, schema } } }),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${opts.endpoint ? "model server" : "Neon AI Gateway"} ${res.status}: ${JSON.stringify(data).slice(0, 200)}`);
  const out = JSON.parse(data.choices?.[0]?.message?.content || "{}");
  const result = {
    key, kind, model, rules: SCORE_RULES, scoredAt: new Date().toISOString(), seconds: Math.round((Date.now() - started) / 100) / 10,
    score: Math.max(0, Math.min(100, Math.round(Number(out.score) || 0))),
    summary: String(out.summary || ""), checks: Array.isArray(out.checks) ? out.checks.slice(0, 12) : [],
    suggestions: Array.isArray(out.suggestions) ? out.suggestions.slice(0, 5) : [], facts,
    // What the editor compares to mark a score outdated (its own field lengths, before the title tag).
    contentKey: input.contentKey ?? `${input.title.length}:${input.description.length}:${String(input.body).length}`,
    tokens: data.usage ? { in: data.usage.prompt_tokens, out: data.usage.completion_tokens } : null,
  };
  if (opts.save !== false) {
    fs.mkdirSync(join(dir(root), "scores"), { recursive: true });
    fs.writeFileSync(join(dir(root), "scores", `${scoreFile(key)}.json`), JSON.stringify(result));
  }
  return result;
}

/** The title tag a project or video page sends (src/pages/[domain]/project/[slug].astro,
 *  src/pages/video/[slug].astro; fitTitle in src/lib/seo-text.ts, 60 characters). */
export function pageTitleTag(kind, name, tech) {
  if (kind === "video") return `${name} — ${tech} video`;
  return [`${name} — Made with ${tech}`, `${name} — ${tech}`, name].find((t) => t.length <= 60) ?? name;
}

// Articles keep their slug as the file name; projects and videos are "<kind>-<id>".
export const scoreKey = (kind, id) => (kind === "article" ? id : `${kind}-${id}`);
const scoreFile = (key) => key.toLowerCase().replace(/[^a-z0-9-]+/g, "-");

export function readScore(root, key) {
  try {
    return JSON.parse(fs.readFileSync(join(dir(root), "scores", `${scoreFile(key)}.json`), "utf8"));
  } catch {
    return null;
  }
}

// ── Scores for list pages (Projects and Articles tables) ──
// Every saved score's number, by file name, re-reading only files changed since the last
// look (the bulk job keeps adding them).
let scoreCache = { files: new Map() };
export function scoreIndex(root) {
  const d = join(dir(root), "scores");
  let names;
  try { names = fs.readdirSync(d).filter((f) => f.endsWith(".json")); } catch { return new Map(); }
  const files = new Map();
  for (const f of names) {
    const mtime = fs.statSync(join(d, f)).mtimeMs;
    const cached = scoreCache.files.get(f);
    if (cached && cached.mtime === mtime) { files.set(f, cached); continue; }
    try { files.set(f, { mtime, score: JSON.parse(fs.readFileSync(join(d, f), "utf8")).score }); } catch { /* being written */ }
  }
  scoreCache = { files };
  return new Map([...files].map(([f, v]) => [f.slice(0, -5), v.score]));
}
export const scoreOf = (index, kind, id) => index.get(scoreFile(scoreKey(kind, id))) ?? null;
