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
import { prepareAboutMarkdown } from "../../lib/about-markdown.ts";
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
        // When DataForSEO last saw this ranking ("2026-12-01 10:00:00 +00:00" → ISO).
        updated: String(it.ranked_serp_element?.last_updated_time || k.keyword_info?.last_updated_time || "")
          .replace(" ", "T").replace(/ \+00:00$/, "Z"),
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

export function envValue(root, key) {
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

/**
 * Where scores come from: Google's own Gemini API when GEMINI_API_KEY is in .env (half
 * Neon's price, and a Google AI Pro plan adds $10 of API credit a month), else Gemini on
 * the Neon AI Gateway. SCORE_PROVIDER=neon or =google picks one explicitly. Same model.
 */
export function scoreProvider(root) {
  const choice = envValue(root, "SCORE_PROVIDER");
  const googleKey = envValue(root, "GEMINI_API_KEY");
  const gateway = envValue(root, "NEON_AI_GATEWAY_BASE_URL"), neonToken = envValue(root, "NEON_AI_GATEWAY_TOKEN");
  const google = googleKey ? { name: "google", label: "Google Gemini API", model: "gemini-3.8-flash", endpoint: "https://generativelanguage.googleapis.com/v1beta/openai", token: googleKey, priceIn: 0.75, priceOut: 3.75 } : null;
  const neon = gateway && neonToken ? { name: "neon", label: "Neon AI Gateway", model: SCORE_MODEL, endpoint: `${gateway.replace(/\/$/, "")}/v1`, token: neonToken, priceIn: 1.5, priceOut: 7.5 } : null;
  if (choice === "neon") return neon;
  if (choice === "google") return google;
  return google ?? neon;
}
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
  technology: {
    what: "a technology gallery page: the ranked list of open-source projects made with one technology. The title is the page's title tag; the description is its meta description; the main text is the page's visible text (hero eyebrow, H1 title and subcopy, category filters, project cards, and any sections under them), converted to Markdown",
    guide: `People search for examples of what is built with the technology: "<tech> projects", "open source <tech> apps", "made with
<tech>", "<tech> examples". The title (50-60 characters) and meta description (140-160) should promise that list and say what
makes it useful (how many projects, ranked by GitHub stars, updated daily). The hero H1 and subcopy carry the main phrase and
answer the intent at once. Most of the page is project cards: judge whether the copy around them (hero, intro, category names)
gives search engines and AI answers enough context, and suggest copy for those fields only; never ask to rewrite the cards.`,
  },
};

/** opts (for comparisons): { model, endpoint: an OpenAI-compatible /v1 URL, token, save: false }. */
/** One prompt through Cursor's agent CLI (cursor-agent, on the Cursor plan it is signed in with),
 *  answered as one JSON object for `schema`. It runs in an empty, trusted folder so the agent
 *  reads no project files (that would add tokens and time); the prompt carries everything. */
async function cursorJson(root, prompt, schema, model, timeoutMs = 300_000) {
  const { execFile } = await import("node:child_process");
  const cwd = join(dir(root), "cursor-grader");
  fs.mkdirSync(cwd, { recursive: true });
  const ask = `${prompt}\n\nDo not use any tool or read any file. Reply with only one JSON object, no prose and no code fence, matching this JSON schema: ${JSON.stringify(schema)}`;
  const args = ["-p", ask, "--model", model, "--output-format", "json", "--trust"];
  const stdout = await new Promise((resolve, reject) => execFile("cursor-agent", args, { cwd, maxBuffer: 50e6, timeout: timeoutMs },
    (err, so, se) => (err ? reject(new Error(`cursor-agent ${err.code ?? ""}: ${String(se || so || err.message).slice(0, 200)}`)) : resolve(so))));
  const outer = JSON.parse(stdout.slice(stdout.indexOf("{")));
  if (outer.is_error) throw new Error(`cursor-agent: ${String(outer.result).slice(0, 200)}`);
  const text = String(outer.result || "");
  return {
    out: JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)),
    usage: outer.usage ? { prompt_tokens: outer.usage.inputTokens || 0, completion_tokens: outer.usage.outputTokens || 0 } : null,
  };
}

/** One prompt through the Claude Code CLI (claude -p, on the Claude plan it is signed in with),
 *  with no tools and no MCP servers, from an empty folder; answered as one JSON object. */
async function claudeJson(root, prompt, schema, model, timeoutMs = 600_000) {
  const { execFile } = await import("node:child_process");
  const cwd = join(dir(root), "claude-writer");
  fs.mkdirSync(cwd, { recursive: true });
  const ask = `${prompt}\n\nReply with only one JSON object, no prose and no code fence, matching this JSON schema: ${JSON.stringify(schema)}`;
  const args = ["-p", ask, "--model", model, "--output-format", "json", "--tools", "", "--strict-mcp-config", "--no-session-persistence"];
  // Two tries: a reply cut short or without JSON is asked again once.
  for (let attempt = 1; ; attempt++) {
    try {
      const stdout = await new Promise((resolve, reject) => {
        const child = execFile("claude", args, { cwd, maxBuffer: 50e6, timeout: timeoutMs },
          (err, so, se) => (err ? reject(new Error(`claude ${err.code ?? ""}: ${String(se || so || err.message).slice(0, 200)}`)) : resolve(so)));
        child.stdin?.end(); // no input: otherwise the CLI waits for stdin before it starts
      });
      const outer = JSON.parse(stdout.slice(stdout.indexOf("{")));
      if (outer.is_error) throw new Error(`claude: ${String(outer.result).slice(0, 200)}`);
      const text = String(outer.result || "");
      return { out: JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) };
    } catch (err) {
      if (attempt >= 2 || / 143:|SIGTERM/.test(err.message)) throw err; // a stopped job is not retried
    }
  }
}

/** The SEO fix's writer: with { claude: model } the Claude Code CLI (the bulk fix scripts);
 *  otherwise Fable 5.2 through the Claude CLI, then a Cursor model (SEO_FIX_CURSOR_MODEL, default GPT-6.2 Sol Low, a
 *  different family from the Gemini grader), or LM Studio (SEO_FIX_MODEL, gpt-oss-20b) when it is
 *  "off" or Cursor fails. Returns the parsed JSON and the model that wrote it. */
async function fixJson(root, prompt, schema, { maxTokens = 6000, temperature = 0.3, timeoutMs = 300_000, writer } = {}) {
  if (writer?.claude) return { out: (await claudeJson(root, prompt, schema, writer.claude, Math.max(timeoutMs, 600_000))).out, model: `claude/${writer.claude}` };
  // The editors' button: Fable 5.2 through the Claude CLI (SEO_FIX_CLAUDE_MODEL; "off" skips it),
  // then a Cursor model, then LM Studio.
  const claudeModel = envValue(root, "SEO_FIX_CLAUDE_MODEL") || "claude-fable-5-2";
  if (!writer && claudeModel !== "off") {
    try {
      return { out: (await claudeJson(root, prompt, schema, claudeModel, Math.max(timeoutMs, 600_000))).out, model: `claude/${claudeModel}` };
    } catch (err) {
      console.warn(`[seo-fix] Claude CLI failed, using Cursor: ${err.message}`);
    }
  }
  const cursorModel = envValue(root, "SEO_FIX_CURSOR_MODEL") || "gpt-6.2-sol-low";
  if (cursorModel !== "off") {
    try {
      return { out: (await cursorJson(root, prompt, schema, cursorModel, timeoutMs)).out, model: `cursor/${cursorModel}` };
    } catch (err) {
      console.warn(`[seo-fix] Cursor failed, using LM Studio: ${err.message}`);
    }
  }
  const endpoint = (envValue(root, "LLM_BASE_URL") || "http://localhost:1234/v1").replace(/\/$/, "");
  const model = envValue(root, "SEO_FIX_MODEL") || "openai/gpt-oss-20b";
  const res = await fetch(`${endpoint}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${envValue(root, "LLM_API_KEY") || "lm-studio"}`, "content-type": "application/json" },
    body: JSON.stringify({
      model, temperature, max_tokens: maxTokens, messages: [{ role: "user", content: prompt }],
      response_format: { type: "json_schema", json_schema: { name: "fix", strict: true, schema } },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`LM Studio ${res.status}: ${JSON.stringify(data).slice(0, 200)}`);
  return { out: JSON.parse(data.choices?.[0]?.message?.content || "{}"), model };
}

export async function scoreContent(root, kind, key, input, opts = {}) {
  const k = KINDS[kind];
  if (!k) throw new Error(`unknown kind ${kind}`);
  const provider = opts.endpoint || opts.cli || opts.cursor ? null : scoreProvider(root);
  if (!opts.endpoint && !opts.cli && !opts.cursor && !provider) throw new Error("No scorer: set GEMINI_API_KEY, or NEON_AI_GATEWAY_BASE_URL / NEON_AI_GATEWAY_TOKEN, in .env");
  const model = opts.cursor ? `cursor/${opts.cursor}` : opts.cli ?? opts.model ?? provider.model;
  const endpoint = opts.endpoint ?? provider?.endpoint;
  const token = opts.token ?? provider?.token;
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
  let data, out;
  if (opts.cursor) {
    const r = await cursorJson(root, prompt, schema, opts.cursor, opts.timeoutMs ?? 300_000);
    out = r.out;
    data = { usage: r.usage };
  } else if (opts.cli) {
    // Claude Code headless (opts.cli = model, e.g. claude-fable-5-2), on the Claude plan the
    // CLI is signed in with. With opts.skills it first loads the site's SEO skills
    // (.claude/skills, the Skills page) with its Skill tool and grades against them in full.
    const { execFile } = await import("node:child_process");
    const skills = opts.skills ? JSON.parse(fs.readFileSync(join(root, "src", "config", "content-skills.json"), "utf8")).skills
      .filter((x) => x.enabled && fs.existsSync(join(root, ".claude", "skills", x.name, "SKILL.md"))).map((x) => x.name) : [];
    const ask = `${prompt}${skills.length ? `\n\nBefore grading, load these SEO skills with the Skill tool and grade against them in full: ${skills.join(", ")}.` : ""}
\nDo not edit any file. Reply with only one JSON object, no prose and no code fence, matching this JSON schema: ${JSON.stringify(schema)}`;
    const args = ["-p", ask, "--model", opts.cli, "--output-format", "json", "--allowedTools", skills.length ? "Skill" : "Read"];
    const stdout = await new Promise((resolve, reject) => execFile("claude", args, { cwd: root, maxBuffer: 50e6, timeout: opts.timeoutMs ?? 600_000 },
      (err, so, se) => (err ? reject(new Error(`claude ${err.code ?? ""}: ${String(se || err.message).slice(0, 200)}`)) : resolve(so))));
    const outer = JSON.parse(stdout);
    const text = String(outer.result || "");
    out = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
    data = { usage: outer.usage ? { prompt_tokens: (outer.usage.input_tokens || 0) + (outer.usage.cache_read_input_tokens || 0), completion_tokens: outer.usage.output_tokens || 0 } : null };
  } else {
    const res = await fetch(`${endpoint}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }], response_format: { type: "json_schema", json_schema: { name: "seo_score", strict: true, schema } } }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000),
    });
    data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${opts.endpoint ? "model server" : provider.label} ${res.status}: ${JSON.stringify(data).slice(0, 200)}`);
    out = JSON.parse(data.choices?.[0]?.message?.content || "{}");
  }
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

// ── Apply a score's fixes to a project page (the SEO card's "Fix with gpt-oss") ──
// gpt-oss-20b in LM Studio (chosen 2026-12-08: fast, reliable, no invented facts in the
// test) rewrites the summary and About text from the page's facts, its current text and
// the saved score's checks. The result only fills the editor; the editor saves it. The
// grader stays a different model (Gemini, or Fable), so the writer never grades itself.
const FIX_SECTIONS = ["# Introduction", "# Key Features", "# Ecosystem and Community", "# Use Cases"];

function projectRecord(root, repo) {
  const catalog = JSON.parse(fs.readFileSync(join(root, "src", "config", "domain-catalog.json"), "utf8"));
  for (const d of catalog) {
    const file = join(root, "src", "data", `${d.slug}.json`);
    if (!fs.existsSync(file)) continue;
    const p = (JSON.parse(fs.readFileSync(file, "utf8")).projects ?? []).find((x) => (x.fullName || "").toLowerCase() === repo.toLowerCase());
    if (p) return { p, tech: d.techName || d.slug };
  }
  return null;
}

/** Numbers and license names in `out` found in none of the sources (star counts may be
 *  reformatted or rounded: "55,983" or "over 55,000" for 55983 are not invented). */
function inventedFacts(out, source, known) {
  const src = source.toLowerCase().replace(/(\d),(\d)/g, "$1$2");
  const nums = [...new Set((out.match(/\b\d[\d.,]*\d\b/g) || []).map((n) => n.replace(/,/g, "")))]
    .filter((n) => !src.includes(n) && !known.some((k) => k > 0 && Math.abs(Number(n) - k) / k <= 0.1));
  const licenses = ["MIT", "Apache", "GPL", "AGPL", "LGPL", "BSD", "MPL", "Unlicense"]
    .filter((l) => new RegExp(`\\b${l}\\b`).test(out) && !new RegExp(`\\b${l}\\b`, "i").test(source));
  return [...nums, ...licenses];
}

export async function fixProject(root, repo, current, score, opts = {}) {
  const rec = projectRecord(root, repo);
  if (!rec) throw new Error(`no project ${repo} in the galleries`);
  const { p, tech } = rec;
  const facts = {
    name: current.name || p.name, repository: p.fullName, author: p.author, stars: p.stars, license: p.license,
    languages: (p.langs || []).map((l) => l.name), topics: p.topics || [], homepage: p.demo || null,
    category: current.category || p.category, gallery: tech, stack: p.stack || [], lastUpdated: p.updated,
    // The month these facts are from: the one date the text may give its numbers.
    asOf: new Date().toLocaleDateString("en-US", { month: "long", year: "numeric" }),
  };
  const name = facts.name;
  // How the page shows each About section (src/lib/about-markdown.ts renames the headings), and
  // what belongs under it, so a section answers the heading the reader actually sees.
  const shown = prepareAboutMarkdown(FIX_SECTIONS.join("\n\n"), name).split("\n\n").map((h) => h.replace(/^#+\s*/, ""));
  const SECTION_JOB = [
    `a direct answer in the first two sentences: what ${name} is, who it is for and what it is built with; then how it works`,
    "the main capabilities as a list, each with one sentence on what it does for the user",
    "who maintains it, the license, how people contribute, related projects and integrations named in the current text or facts",
    `concrete things people make or run with ${name} (apps, sites, tools, workflows), not types of users`,
  ];
  const keep = score.checks.filter((c) => c.status === "good");
  const fix = score.checks.filter((c) => c.status !== "good");
  const prompt = `You are editing one project page on MadeWithWhat (madewithwhat.net), a directory of open-source projects
grouped by the technology they are built with. An SEO review graded the page ${score.score}/100. Your job is to raise that
score: fix what the review flags WITHOUT losing anything it already rates as good. Edit the current text; do not start over.

## Project facts (the only facts you may add)
${JSON.stringify(facts, null, 1)}
- "${tech}" is the technology this gallery lists ${name} under; "stack" is what it is built with. "languages" are the file
  types in the repository (CSS, HTML, Shell, Dockerfile, HCL and the like are often only build or config files): do not call
  the project "built with" a language unless it is also in "stack" or is clearly the main language.
- Numbers: only those in the facts. Star counts change daily: write "more than N GitHub stars as of ${facts.asOf}" with N
  rounded down (e.g. 459,312 → "more than 450,000"). "${facts.asOf}" is the only date you may write; never another date
  or a relative one ("5 days ago").

## Current page
Title tag: ${current.seoTitle || "(none yet: the site generates one)"}
Meta description: ${current.seoDescription || "(none yet: the site uses the summary)"}
Summary (shown on cards): ${current.desc}
About text (Markdown):
${current.descriptionMd}

## What the review says
${score.summary}
Keep (rated good; your version must still pass these):
${keep.map((c) => `- ${c.name}: ${c.detail}`).join("\n") || "- (none)"}
Fix:
${fix.map((c) => `- [${c.status}] ${c.name}: ${c.detail}`).join("\n") || "- (none)"}
Suggestions, most valuable first:
${score.suggestions.map((x) => `- ${x}`).join("\n") || "- (none)"}
Apply a fix or suggestion only when the current text or the facts give you what it needs (no invented tables, numbers,
projects, features or comparisons); skip the rest. A table is fine only when every cell comes from the text or the facts.

## What to return
- title: the title tag, 50-60 characters (count them): the project name first, then what it is, and ${tech} when it fits
  (e.g. "react-redux: Official React Bindings for Redux"). No site name.
- metaDescription: 150-158 characters (count them), one or two plain sentences: what ${name} is and why a developer would use it, with
  the name early. Not a copy of the title or the summary. No ellipsis, no quotes.
- summary: 140-300 characters, starting with the name: what it is, who it is for, and what it is built with (stack only).
- about: Markdown with exactly these four top-level headings, in this order (write the heading on the left; the page shows
  the one on the right, so the section must answer that):
${FIX_SECTIONS.map((h, i) => `  ${h}  →  shown as "${shown[i]}": ${SECTION_JOB[i]}`).join("\n")}
  450-550 words in total: get there with concrete detail from the current text and the facts (what each feature does,
  how it is set up or used, what it integrates with), never with filler or repetition. Short paragraphs and lists, no links,
  no "Conclusion". Use ${name} by name in the first sentence and in a few places after, naturally, never stuffed.
Keep every accurate sentence of the current text that already does its section's job; reword only what a fix needs.`;
  const started = Date.now();
  const { out, model } = await fixJson(root, prompt, { type: "object", properties: { summary: { type: "string" }, about: { type: "string" }, title: { type: "string" }, metaDescription: { type: "string" } }, required: ["summary", "about", "title", "metaDescription"], additionalProperties: false }, { writer: opts.writer });
  // gpt-oss writes thousands as "55 000" (narrow no-break space) and non-breaking hyphens
  // ("open‑source"); the description writer cleans the same (discovery_worker clean_typography).
  const tidy = (t) => {
    let x = String(t || "");
    for (let prev = ""; prev !== x;) { prev = x; x = x.replace(/(\d)[\u00a0\u202f\u2009](\d{3})(?!\d)/g, "$1,$2"); }
    return x.replace(/[\u2010\u2011]/g, "-").replace(/[\u00a0\u202f\u2009]/g, " ").trim();
  };
  const summary = tidy(out.summary), about = tidy(out.about);
  let title = tidy(out.title).replace(/^["']|["']$/g, ""), metaDescription = tidy(out.metaDescription).replace(/^["']|["']$/g, "");
  // gpt-oss often overshoots the limits, and the site would cut the text mid-sentence: ask it
  // to shorten what is too long (a second, small request).
  const shorten = async (text, limit, min, max, what) => {
    for (let i = 0; i < 3 && text.length > limit; i++) {
      const r2 = await fixJson(root, `Shorten this ${what} to ${min}-${max} characters (it is ${text.length}). Keep the meaning and the project name, add nothing new, no ellipsis.\n\n${text}`,
        { type: "object", properties: { text: { type: "string" } }, required: ["text"], additionalProperties: false }, { maxTokens: 1500, temperature: 0.2, timeoutMs: 120_000, writer: opts.writer }).catch(() => null);
      const next = tidy(r2?.out?.text || "");
      if (next && next.length < text.length) text = next;
    }
    return text;
  };
  title = await shorten(title, 60, 48, 58, "page title tag");
  metaDescription = await shorten(metaDescription, 160, 145, 155, "meta description");
  if (!summary || !about) throw new Error("the model returned an empty rewrite; try again");
  const words = about.split(/\s+/).filter(Boolean).length;
  const warnings = [];
  const missing = FIX_SECTIONS.filter((h) => !about.includes(h));
  if (missing.length) warnings.push(`Missing sections: ${missing.join(", ")}`);
  if (words < 250 || words > 700) warnings.push(`About text is ${words} words (aim for about 450)`);
  if (summary.length < 120 || summary.length > 320) warnings.push(`Summary is ${summary.length} characters (aim for 140-300)`);
  const invented = inventedFacts(`${summary}\n${about}\n${title}\n${metaDescription}`, `${current.desc}\n${current.descriptionMd}\n${JSON.stringify(facts)}`, [Number(p.stars) || 0]);
  if (invented.length) warnings.push(`Not in the page's facts, check before saving: ${invented.join(", ")}`);
  if (title.length < 45 || title.length > 60) warnings.push(`Title tag is ${title.length} characters (aim for 50-60; the site cuts it at 60)`);
  if (metaDescription.length < 140 || metaDescription.length > 160) warnings.push(`Meta description is ${metaDescription.length} characters (aim for 150-160; the site cuts it at 160)`);
  const otherDate = `${summary}\n${about}`.match(new RegExp(`\\bas of (?!${facts.asOf})[^.,;\\n]{0,25}|\\b\\d+ (days|weeks|months) ago\\b`, "i"));
  if (otherDate) warnings.push(`A date the facts do not give: "${otherDate[0]}"`);
  return { summary, about, title, metaDescription, words, warnings, model, seconds: Math.round((Date.now() - started) / 1000) };
}

/** Save a score that was graded with { save: false } (the bulk fix grades before it decides). */
export function writeScore(root, result) {
  fs.mkdirSync(join(dir(root), "scores"), { recursive: true });
  fs.writeFileSync(join(dir(root), "scores", `${scoreFile(result.key)}.json`), JSON.stringify(result));
}

// ── Apply a score's fixes to a technology gallery page (its editor's "Fix SEO with AI") ──
// Rewrites only the copy the gallery editor owns: title tag, meta description, hero eyebrow,
// H1 title, subcopy (with its {total} placeholder kept) and the footer text (Markdown under the
// gallery). Same writer as the project fix. opts.catalog: the page's top project cards, the only
// projects the footer text may name.
export async function fixTechnology(root, slug, current, score, opts = {}) {
  const catalog = JSON.parse(fs.readFileSync(join(root, "src", "config", "domain-catalog.json"), "utf8"));
  const d = catalog.find((x) => x.slug === slug);
  if (!d) throw new Error(`no technology ${slug}`);
  const tech = d.techName || slug;
  const keep = score.checks.filter((c) => c.status === "good");
  const fix = score.checks.filter((c) => c.status !== "good");
  const prompt = `You are editing the copy of one technology gallery page on MadeWithWhat (madewithwhat.net): the ranked list
of open-source projects made with ${tech} (${current.total || "hundreds of"} projects, ranked by GitHub stars, updated daily). An SEO
review graded it ${score.score}/100. Raise the score: fix what the review flags WITHOUT losing what it rates good. The project
cards below the hero are generated; you only write the fields below.

## Current copy
Title tag: ${current.seoTitle || "(generated)"}
Meta description: ${current.seoDescription || "(generated)"}
Hero eyebrow (small line above the H1): ${current.eyebrow || "(none)"}
Hero H1 title: ${current.heroTitle || "(none)"}
Hero subcopy: ${current.tagline || "(none)"}
Footer text (Markdown under the gallery, after the blog and video strips):
${current.footerMd || "(none yet)"}

## The gallery's top projects (the only projects you may name)
${opts.catalog || "(not given: name no projects)"}

## What the review says
${score.summary}
Keep (rated good): ${keep.map((c) => c.name).join("; ") || "-"}
Fix:
${fix.map((c) => `- [${c.status}] ${c.name}: ${c.detail}`).join("\n") || "- (none)"}
Suggestions:
${score.suggestions.map((x) => `- ${x}`).join("\n") || "- (none)"}
The footer text is where depth, a direct answer, a short FAQ or a table belong. Skip any fix that needs data you do not have.

## What to return
- title: 50-60 characters (count them): "${tech}" early and the promise of the page (open-source projects made with ${tech}).
  No site name.
- metaDescription: 150-158 characters (count them): what the list is, how it is ranked, why it is useful. No ellipsis, no quotes.
- eyebrow: 2-5 words, plain text.
- heroTitle: the H1, 30-70 characters, with ${tech} and the main search phrase, plain text.
- tagline: 1-2 sentences, 120-240 characters, plain text; write {total} where the project count goes (the page fills it in).
- footerMd: 350-550 words of Markdown, no H1 (the page has one): open with a direct 40-60 word answer to "what is built
  with ${tech}?", then ## sections such as what ${tech} is used for, what people build with it (by category, naming only
  projects from the list above, linked as Markdown with their paths), how this gallery ranks and updates them, and a short
  "## FAQ" with 3-4 questions people search: each question its own "### " heading (not bold text), its answer the paragraph
  under it. Only ## and ### headings, ## for sections and ### only inside one. A small table is fine when every cell comes
  from the list above. Write {total} for the project count. Keep what is accurate in the current footer text.
Do not invent numbers, awards, companies, versions or claims; only general, well-known facts about ${tech} itself.`;
  const started = Date.now();
  const { out, model } = await fixJson(root, prompt, { type: "object", properties: { title: { type: "string" }, metaDescription: { type: "string" }, eyebrow: { type: "string" }, heroTitle: { type: "string" }, tagline: { type: "string" }, footerMd: { type: "string" } }, required: ["title", "metaDescription", "eyebrow", "heroTitle", "tagline", "footerMd"], additionalProperties: false }, { writer: opts.writer });
  const clean = (t) => String(t || "").replace(/[\u2010\u2011]/g, "-").replace(/[\u00a0\u202f\u2009]/g, " ").replace(/^["']|["']$/g, "").trim();
  const result = { title: clean(out.title), metaDescription: clean(out.metaDescription), eyebrow: clean(out.eyebrow), heroTitle: clean(out.heroTitle), tagline: clean(out.tagline),
    footerMd: String(out.footerMd || "").replace(/[\u2010\u2011]/g, "-").replace(/[\u00a0\u202f\u2009]/g, " ").replace(/^#\s+.*\n+/, "").trim() };
  if (!result.title || !result.metaDescription || !result.heroTitle) throw new Error("the model returned an empty rewrite; try again");
  const warnings = [];
  if (result.title.length < 45 || result.title.length > 60) warnings.push(`Title tag is ${result.title.length} characters (aim for 50-60; the site cuts it at 60)`);
  if (result.metaDescription.length < 140 || result.metaDescription.length > 160) warnings.push(`Meta description is ${result.metaDescription.length} characters (aim for 150-160)`);
  if (current.tagline?.includes("{total}") && !result.tagline.includes("{total}")) warnings.push("The subcopy lost its {total} placeholder");
  const footerWords = result.footerMd.split(/\s+/).filter(Boolean).length;
  if (footerWords < 250 || footerWords > 700) warnings.push(`Footer text is ${footerWords} words (aim for 350-550)`);
  if (/^\*\*[^*\n]+\?\*\*\s*$/m.test(result.footerMd)) warnings.push("FAQ questions are bold text, not ### headings");
  const invented = inventedFacts(Object.values(result).join("\n"), `${Object.values(current).join("\n")}\n${opts.catalog || ""}`, [Number(current.total) || 0]);
  if (invented.length) warnings.push(`Not in the current copy, check before saving: ${invented.join(", ")}`);
  return { ...result, warnings, model, seconds: Math.round((Date.now() - started) / 1000) };
}
