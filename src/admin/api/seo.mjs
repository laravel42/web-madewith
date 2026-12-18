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
import { traceLlm } from "./llm-trace.mjs";
import { fitDescription, shortenTitle } from "../../lib/seo-text.ts";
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
      const info = k.keyword_info ?? {};
      // The last 12 months of searches, oldest first (for the trend line).
      const months = (info.monthly_searches || [])
        .map((m) => ({ at: m.year * 12 + m.month, v: m.search_volume ?? 0 }))
        .sort((a, b) => a.at - b.at).slice(-12).map((m) => m.v);
      return {
        keyword: k.keyword || "",
        volume: info.search_volume ?? 0,
        // Enrichment: in the same ranked_keywords response, so no extra cost.
        difficulty: k.keyword_properties?.keyword_difficulty ?? null,
        cpc: info.cpc != null ? Math.round(info.cpc * 100) / 100 : null,
        competition: info.competition_level || "",
        trend: info.search_volume_trend?.yearly ?? null,
        months,
        features: (k.serp_info?.serp_item_types || []).filter((t) => t !== "organic"),
        results: Number(k.serp_info?.se_results_count) || null, // documented as a string, sent as a number
        title: s.title || "",
        snippet: !!s.is_featured_snippet,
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
const OFF_TOPIC = /\b(docs?|documentation|versions?|install(ation)?|logo|icons?|npm|github|releases?|download|update|error|tutorial|course|jobs?|salary|interview|certification|jdk|develop(er|ment) kit)\b/;

// Technologies whose name is also an everyday word, a team or a product: the bare name returns
// searches about something else ("phoenix suns vs lakers", "rocket vs warriors", "gin and tonic").
// `seed` is what is searched instead; `context` is what a search must mention to be about the
// technology (applied to new and already saved ideas).
const IDEA_SCOPE = {
  phoenix: { seed: "phoenix framework", context: /\b(elixir|liveview|live ?view|phx|framework|ecto)\b/ },
  rocket: { seed: "rocket rust", context: /\b(rust|rs|web framework|framework|actix|axum)\b/ },
  gin: { seed: "gin golang", context: /\b(golang|go|gonic|framework|api)\b/ },
  fiber: { seed: "go fiber", context: /\b(golang|go|gofiber|framework|api)\b/ },
  flask: { seed: "flask python", context: /\b(python|framework|api|jinja|app|web)\b/ },
  express: { seed: "express js", context: /\b(js|node|nodejs|javascript|typescript|framework|api|middleware)\b/ },
  koa: { seed: "koa js", context: /\b(js|node|nodejs|javascript|framework|middleware)\b/ },
  hono: { seed: "hono js", context: /\b(js|framework|cloudflare|workers|bun|deno|api)\b/ },
  ghost: { seed: "ghost cms", context: /\b(cms|blog|blogging|theme|newsletter|publishing)\b/ },
  medusa: { seed: "medusa js", context: /\b(js|commerce|ecommerce|e-commerce|shop|store|headless)\b/ },
  twill: { seed: "twill cms", context: /\b(cms|laravel)\b/ },
  haystack: { seed: "haystack ai", context: /\b(ai|llm|rag|nlp|deepset|pipeline|search)\b/ },
  monica: { seed: "monica crm", context: /\b(crm|personal|contacts?)\b/ },
  ionic: { seed: "ionic framework", context: /\b(framework|app|apps|angular|react|vue|capacitor|mobile|cordova)\b/ },
  lit: { seed: "lit web components", context: /\b(web components?|lit-?element|lit-?html|framework|js)\b/ },
  astro: { seed: "astro framework", context: /\b(js|framework|web|site|blog|starlight|islands|theme|template|static)\b/ },
  alpine: { seed: "alpine js", context: /\b(js|alpinejs|javascript|tailwind|livewire|framework)\b/ },
  rust: { seed: "rust programming", context: /\b(programming|lang|language|cargo|crate|rustlang|code|developer|compiler)\b/ },
  go: { seed: "golang", context: /\b(golang|go lang|programming|language)\b/ },
  ruby: { seed: "ruby programming", context: /\b(programming|language|rails|gem|rubygems|code)\b/ },
  python: { seed: "python programming", context: /\b(programming|language|code|script|django|flask|pip|library|framework|developer)\b/ },
  java: { seed: "java programming", context: /\b(programming|language|code|jdk|jvm|spring|developer)\b/ },
  c: { seed: "c programming", context: /\b(programming|language|code|compiler)\b/ },
  shell: { seed: "shell script", context: /\b(script|scripting|bash|zsh|linux|terminal|command)\b/ },
  angular: { seed: "angular framework", context: /\b(js|framework|app|component|typescript|material|ui|template|admin|dashboard)\b/ },
  react: { seed: "react js", context: /\b(js|framework|app|component|native|ui|hooks?|nextjs|next|template|admin|dashboard|library)\b/ },
  php: { seed: "php programming", context: /\b(programming|language|code|script|laravel|symfony|wordpress|framework|developer|mysql|server|web|composer)\b/ },
  vue: { seed: "vue js", context: /\b(js|framework|app|component|ui|nuxt|template|admin|dashboard|library)\b/ },
};

/** Whether a search is about the gallery's technology (always true for unambiguous names). */
export function ideaInScope(slug, keyword) {
  const scope = IDEA_SCOPE[slug];
  if (!scope) return true;
  const k = keyword.toLowerCase();
  // The name itself (the seed's first word, as a whole word: "astros" is not "astro"), and a word
  // that places it in software: related searches bring "star template" for Astro.
  const name = scope.seed.split(" ")[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // "astrojs", "koajs": the name written with js is already about the software.
  return new RegExp(`(^|[^a-z0-9])${name}([^a-z0-9]|js|$)`).test(k)
    && (scope.context.test(k) || new RegExp(`(^|[^a-z0-9])${name}js\\b`).test(k));
}

/** One key per search intent: "themes for wordpress", "wordpress themes" and "wordpress theme
 *  wordpress" are the same search. Words are lowercased, singular, deduplicated and sorted,
 *  without small connecting words. */
export function ideaKey(keyword) {
  const words = keyword.toLowerCase().replace(/\bversus\b/g, "vs").replace(/[^a-z0-9+#.\s-]/g, " ").split(/\s+/)
    .filter((w) => w && !["for", "of", "on", "in", "by", "the", "a", "an", "to", "with", "and", "as", "is", "programming", "language", "lang"].includes(w))
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));
  return [...new Set(words)].sort().join(" ");
}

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

/** Article ideas for one gallery from DataForSEO keyword suggestions (paid, about $0.08 a gallery).
 *  `volume` is the clickstream-normalised monthly searches, not Google Ads' grouped figure. */
export async function findIdeas(root, slug, techName) {
  // Suggestions contain the searched phrase. Related-search endpoints (keyword_ideas) were tried for
  // ambiguous names on 2026-12-16 and returned nothing about the technology itself.
  const { result, cost } = await call(credentials(root), "dataforseo_labs/google/keyword_suggestions/live", {
    keyword: IDEA_SCOPE[slug]?.seed ?? techName.toLowerCase(), location_code: LOCATION, language_code: LANGUAGE, limit: 500,
    include_seed_keyword: false, order_by: ["keyword_info.search_volume,desc"], filters: ["keyword_info.search_volume", ">", 30],
    // Google Ads volumes put a long-tail search in the bucket of its head term ("jquery-ui-accordion"
    // showed 22,200, "react javascript library" 110,000). Clickstream-normalised volumes split
    // those groups; they double the price (about $0.08 a gallery).
    include_clickstream_data: true,
  });
  const ideas = (result.items || []).map((it) => {
    const keyword = it.keyword || "";
    const intent = it.search_intent_info?.main_intent || "";
    return {
      keyword,
      volume: it.keyword_info_normalized_with_clickstream?.search_volume ?? it.clickstream_keyword_info?.search_volume ?? it.keyword_info?.search_volume ?? 0,
      difficulty: it.keyword_properties?.keyword_difficulty ?? null,
      intent,
      fits: FITS.test(keyword) && !OFF_TOPIC.test(keyword) && intent !== "navigational" && ideaInScope(slug, keyword),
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
  const seen = new Set(); // rows come most-searched first: the first variant of a search is kept
  for (const r of rows) {
    const g = byGallery.get(r.gallery) ?? { slug: r.gallery, techName: tech.get(r.gallery) ?? r.gallery, fetchedAt: r.fetched_at.toISOString(), ideas: [] };
    const key = `${r.gallery}|${ideaKey(r.keyword)}`;
    // DataForSEO gives rewordings of one search the same volume and difficulty
    // ("lm studio vs ollama" / "lmstudio vs ollama"): that pair counts as the same search too.
    const numbers = `${r.gallery}|${r.volume}|${r.difficulty}`;
    // Saved before the scope check existed: an off-topic search ("phoenix suns vs lakers") or a
    // reworded duplicate is kept in the table but never counted as fitting the site.
    const fits = r.fits && ideaInScope(r.gallery, r.keyword) && !OFF_TOPIC.test(r.keyword) && !seen.has(key) && !seen.has(numbers);
    if (fits) { seen.add(key); seen.add(numbers); }
    g.ideas.push({ keyword: r.keyword, volume: r.volume, difficulty: r.difficulty, intent: r.intent, fits });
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

/** The LM Studio model for writing (Settings → LLM Content generation, LLM_MODEL in .env, read
 *  fresh so a change applies at once); SEO_FIX_MODEL in the environment still wins for the fix. */
export function llmModel(root) {
  const path = join(root, ".env");
  const m = fs.existsSync(path) && fs.readFileSync(path, "utf8").match(/^\s*LLM_MODEL\s*=\s*(.*?)\s*$/m);
  return (m && m[1].replace(/^(['"])(.*)\1$/, "$2")) || process.env.LLM_MODEL || "openai/gpt-oss-20b";
}

/** LM Studio's cap on a reply's thinking, in tokens (LLM_REASONING_BUDGET in .env, default 1024; 0 turns
 *  it off). Sent as `thinking: { type: "enabled", budget_tokens }`, which LM Studio 0.4 honours on
 *  /v1/chat/completions alongside a JSON schema (tested 2026-12-09: qwen3.8-27b thought 1,014 tokens
 *  instead of 4,800+). Without it a reasoning model can think past the timeout. */
export function reasoningBudget(root) {
  const v = envValue(root, "LLM_REASONING_BUDGET");
  const n = v === "" ? 1024 : Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}
const thinkingField = (root) => (reasoningBudget(root) ? { thinking: { type: "enabled", budget_tokens: reasoningBudget(root) } } : {});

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
  // The opening 100 words as written (not re-joined word tokens, which would split a keyphrase
  // like "shadcn-ui/ui" at its slash and never match it).
  const prose = text.replace(/^#+ .*$/gm, " ");
  const hundredth = [...prose.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'.-]*/gu)][99];
  const first100 = hundredth ? prose.slice(0, hundredth.index + hundredth[0].length) : prose;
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
async function cursorJson(root, prompt, schema, model, timeoutMs = 300_000, caller = "") {
  const { execFile } = await import("node:child_process");
  const cwd = join(dir(root), "cursor-grader");
  fs.mkdirSync(cwd, { recursive: true });
  const ask = `${prompt}\n\nDo not use any tool or read any file. Reply with only one JSON object, no prose and no code fence, matching this JSON schema: ${JSON.stringify(schema)}`;
  const args = ["-p", ask, "--model", model, "--output-format", "json", "--trust"];
  const t0 = Date.now();
  const trace = { caller, provider: "cursor-agent", endpoint: "cursor-agent", model, prompt: ask };
  let text = "", usage = null;
  try {
    const stdout = await new Promise((resolve, reject) => execFile("cursor-agent", args, { cwd, maxBuffer: 50e6, timeout: timeoutMs },
      (err, so, se) => (err ? reject(new Error(`cursor-agent ${err.code ?? ""}: ${String(se || so || err.message).slice(0, 200)}`)) : resolve(so))));
    const outer = JSON.parse(stdout.slice(stdout.indexOf("{")));
    text = String(outer.result || "");
    usage = outer.usage ? { prompt_tokens: outer.usage.inputTokens || 0, completion_tokens: outer.usage.outputTokens || 0 } : null;
    if (outer.is_error) throw new Error(`cursor-agent: ${text.slice(0, 200)}`);
    const out = parseLooseJson(text);
    traceLlm({ ...trace, response: text, usage, ms: Date.now() - t0 });
    return { out, usage };
  } catch (err) {
    traceLlm({ ...trace, response: text, usage, ms: Date.now() - t0, error: err.message });
    throw err;
  }
}

/** One prompt through the Kiro CLI (kiro-cli chat, on the Kiro plan it is signed in with), with no
 *  tools trusted, from an empty folder; answered as one JSON object. The prompt goes in on stdin
 *  (a command-line argument is capped at 128 KB on Linux) and the reply comes back as JSON lines,
 *  whose last metadata event says how many Kiro credits the turn used. */
/** The JSON object in a model's reply: from the first "{" to the last "}". Models writing long
 *  Markdown inside JSON strings sometimes leave raw line breaks or tabs in them, which JSON does
 *  not allow; those are escaped and the parse tried again. */
export function parseLooseJson(text) {
  const body = String(text).slice(String(text).indexOf("{"), String(text).lastIndexOf("}") + 1);
  try {
    return JSON.parse(body);
  } catch (err) {
    let out = "", inString = false, escaped = false;
    for (const ch of body) {
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        else if (ch === "\n") { out += "\\n"; continue; }
        else if (ch === "\r") { out += "\\r"; continue; }
        else if (ch === "\t") { out += "\\t"; continue; }
      } else if (ch === '"') inString = true;
      out += ch;
    }
    try { return JSON.parse(out); } catch { throw err; }
  }
}

// Kiro credits used by this process so far (the bulk jobs report them per page and in total).
let kiroCreditsUsed = 0;
export const kiroCredits = () => kiroCreditsUsed;

async function kiroJson(root, prompt, schema, model, timeoutMs = 300_000, caller = "") {
  const { spawn } = await import("node:child_process");
  const cwd = join(dir(root), "kiro-grader");
  fs.mkdirSync(cwd, { recursive: true });
  // schema null: the reply is returned as text, for a format the prompt sets itself (fixArticle).
  const ask = schema === null ? `${prompt}\n\nDo not use any tool or read any file.`
    : `${prompt}\n\nDo not use any tool or read any file. Reply with only one JSON object, no prose and no code fence, matching this JSON schema: ${JSON.stringify(schema)}`;
  const args = ["chat", "--no-interactive", "--model", model, "--trust-tools=", "--output-format", "stream-json"];
  const t0 = Date.now();
  const trace = { caller, provider: "kiro-cli", endpoint: "kiro-cli", model, prompt: ask };
  let text = "", credits = 0;
  try {
    const stdout = await new Promise((resolve, reject) => {
      const child = spawn("kiro-cli", args, { cwd, stdio: ["pipe", "pipe", "pipe"] });
      let so = "", se = "";
      const timer = setTimeout(() => { child.kill("SIGTERM"); reject(new Error(`kiro-cli: no answer in ${timeoutMs / 1000} s`)); }, timeoutMs);
      child.stdout.on("data", (d) => { so += d; });
      child.stderr.on("data", (d) => { se += d; });
      child.on("error", (err) => { clearTimeout(timer); reject(err); });
      child.on("close", (code) => { clearTimeout(timer); code ? reject(new Error(`kiro-cli ${code}: ${String(se || so).trim().slice(-200)}`)) : resolve(so); });
      child.stdin.end(ask);
    });
    for (const line of stdout.split("\n")) {
      if (!line.startsWith("{")) continue;
      const ev = JSON.parse(line);
      for (const m of ev.data?.meteringUsage ?? []) if (m.unit === "credit") credits += Number(m.value) || 0;
      if (ev.type === "runFinished") {
        if (ev.data?.status !== "success") throw new Error(`kiro-cli: run ${ev.data?.status}: ${String(ev.data?.finalText || "").slice(0, 200)}`);
        text = String(ev.data.finalText || "");
      }
    }
    kiroCreditsUsed += credits;
    const out = schema === null ? text : parseLooseJson(text);
    traceLlm({ ...trace, response: text, ms: Date.now() - t0 });
    return { out, credits };
  } catch (err) {
    traceLlm({ ...trace, response: text, ms: Date.now() - t0, error: err.message });
    throw err;
  }
}

/** One prompt through the Claude Code CLI (claude -p, on the Claude plan it is signed in with),
 *  with no tools and no MCP servers, from an empty folder; answered as one JSON object. */
async function claudeJson(root, prompt, schema, model, timeoutMs = 600_000, caller = "") {
  const { execFile } = await import("node:child_process");
  const cwd = join(dir(root), "claude-writer");
  fs.mkdirSync(cwd, { recursive: true });
  const ask = `${prompt}\n\nReply with only one JSON object, no prose and no code fence, matching this JSON schema: ${JSON.stringify(schema)}`;
  const args = ["-p", ask, "--model", model, "--output-format", "json", "--tools", "", "--strict-mcp-config", "--no-session-persistence"];
  // Two tries: a reply cut short or without JSON is asked again once.
  for (let attempt = 1; ; attempt++) {
    const t0 = Date.now();
    const trace = { caller: attempt > 1 ? `${caller} (retry)` : caller, provider: "claude-cli", endpoint: "claude", model, prompt: ask };
    let text = "", usage = null;
    try {
      const stdout = await new Promise((resolve, reject) => {
        const child = execFile("claude", args, { cwd, maxBuffer: 50e6, timeout: timeoutMs },
          (err, so, se) => (err ? reject(new Error(`claude ${err.code ?? ""}: ${String(se || so || err.message).slice(0, 200)}`)) : resolve(so)));
        child.stdin?.end(); // no input: otherwise the CLI waits for stdin before it starts
      });
      const outer = JSON.parse(stdout.slice(stdout.indexOf("{")));
      text = String(outer.result || "");
      usage = outer.usage ? { prompt_tokens: (outer.usage.input_tokens || 0) + (outer.usage.cache_read_input_tokens || 0), completion_tokens: outer.usage.output_tokens || 0 } : null;
      if (outer.is_error) throw new Error(`claude: ${text.slice(0, 200)}`);
      const out = parseLooseJson(text);
      traceLlm({ ...trace, response: text, usage, ms: Date.now() - t0 });
      return { out };
    } catch (err) {
      traceLlm({ ...trace, response: text, usage, ms: Date.now() - t0, error: err.message });
      if (attempt >= 2 || / 143:|SIGTERM/.test(err.message)) throw err; // a stopped job is not retried
    }
  }
}

/** The SEO fix's writer: with { claude: model } the Claude Code CLI, with { kiro: model } the Kiro CLI (the bulk fix scripts);
 *  otherwise, for the editors' "Fix SEO with AI" button and the local fix job, the LM Studio model
 *  chosen in Settings (llmModel; LLM_BASE_URL). Returns the parsed JSON and the model that wrote it. */
async function fixJson(root, prompt, schema, { maxTokens = 8000, temperature = 0.3, timeoutMs = 300_000, writer, caller = "seo-fix" } = {}) {
  if (writer?.claude) return { out: (await claudeJson(root, prompt, schema, writer.claude, Math.max(timeoutMs, 600_000), caller)).out, model: `claude/${writer.claude}` };
  if (writer?.kiro) return { out: (await kiroJson(root, prompt, schema, writer.kiro, Math.max(timeoutMs, 600_000), caller)).out, model: `kiro/${writer.kiro}` };
  const endpoint = (envValue(root, "LLM_BASE_URL") || "http://localhost:1234/v1").replace(/\/$/, "");
  const model = process.env.SEO_FIX_MODEL || llmModel(root);
  const messages = [{ role: "user", content: prompt }];
  const t0 = Date.now();
  const trace = { caller, provider: "lmstudio", endpoint, model, prompt: messages, params: { temperature, max_tokens: maxTokens, response_format: "json_schema", reasoning_budget: reasoningBudget(root) || null } };
  let data = {};
  try {
    const res = await fetch(`${endpoint}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${envValue(root, "LLM_API_KEY") || "lm-studio"}`, "content-type": "application/json" },
      body: JSON.stringify({ model, temperature, max_tokens: maxTokens, messages, ...thinkingField(root), response_format: { type: "json_schema", json_schema: { name: "fix", strict: true, schema } } }),
      signal: AbortSignal.timeout(timeoutMs),
    }).catch((err) => {
      throw new Error(`LM Studio is not answering at ${endpoint} (${err.message}). Start its server with ${model} available.`);
    });
    data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`LM Studio ${res.status}: ${JSON.stringify(data).slice(0, 200)}`);
    const text = data.choices?.[0]?.message?.content || "{}";
    const out = JSON.parse(text);
    traceLlm({ ...trace, response: text, usage: data.usage, ms: Date.now() - t0 });
    return { out, model };
  } catch (err) {
    traceLlm({ ...trace, response: data.choices?.[0]?.message?.content ?? "", usage: data.usage, ms: Date.now() - t0, error: err.message });
    throw err;
  }
}

export async function scoreContent(root, kind, key, input, opts = {}) {
  const k = KINDS[kind];
  if (!k) throw new Error(`unknown kind ${kind}`);
  const provider = opts.endpoint || opts.cli || opts.cursor || opts.kiro ? null : scoreProvider(root);
  if (!opts.endpoint && !opts.cli && !opts.cursor && !opts.kiro && !provider) throw new Error("No scorer: set GEMINI_API_KEY, or NEON_AI_GATEWAY_BASE_URL / NEON_AI_GATEWAY_TOKEN, in .env");
  const model = opts.kiro ? `kiro/${opts.kiro}` : opts.cursor ? `cursor/${opts.cursor}` : opts.cli ?? opts.model ?? provider.model;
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
  let data, out, credits;
  if (opts.kiro) {
    // Kiro CLI (opts.kiro = a model from `kiro-cli chat --list-models`, e.g. claude-opus-4.8),
    // billed in Kiro credits on the plan it is signed in with; it reports no token counts.
    const r = await kiroJson(root, prompt, schema, opts.kiro, opts.timeoutMs ?? 300_000, `seo-score ${key}`);
    out = r.out;
    credits = r.credits;
    data = {};
  } else if (opts.cursor) {
    const r = await cursorJson(root, prompt, schema, opts.cursor, opts.timeoutMs ?? 300_000, `seo-score ${key}`);
    out = r.out;
    data = { usage: r.usage };
  } else if (opts.cli) {
    // Claude Code headless (opts.cli = model, e.g. claude-fable-5-2), on the Claude plan the
    // CLI is signed in with. With opts.skills it first loads the site's SEO skills
    // (.claude/skills, chosen in src/config/content-skills.json) with its Skill tool and grades against them in full.
    const { execFile } = await import("node:child_process");
    const skills = opts.skills ? JSON.parse(fs.readFileSync(join(root, "src", "config", "content-skills.json"), "utf8")).skills
      .filter((x) => x.enabled && fs.existsSync(join(root, ".claude", "skills", x.name, "SKILL.md"))).map((x) => x.name) : [];
    const ask = `${prompt}${skills.length ? `\n\nBefore grading, load these SEO skills with the Skill tool and grade against them in full: ${skills.join(", ")}.` : ""}
\nDo not edit any file. Reply with only one JSON object, no prose and no code fence, matching this JSON schema: ${JSON.stringify(schema)}`;
    const args = ["-p", ask, "--model", opts.cli, "--output-format", "json", "--allowedTools", skills.length ? "Skill" : "Read"];
    const t0 = Date.now();
    const trace = { caller: `seo-score ${key}`, provider: "claude-cli", endpoint: "claude", model: opts.cli, prompt: ask };
    let text = "";
    try {
      const stdout = await new Promise((resolve, reject) => execFile("claude", args, { cwd: root, maxBuffer: 50e6, timeout: opts.timeoutMs ?? 600_000 },
        (err, so, se) => (err ? reject(new Error(`claude ${err.code ?? ""}: ${String(se || err.message).slice(0, 200)}`)) : resolve(so))));
      const outer = JSON.parse(stdout);
      text = String(outer.result || "");
      data = { usage: outer.usage ? { prompt_tokens: (outer.usage.input_tokens || 0) + (outer.usage.cache_read_input_tokens || 0), completion_tokens: outer.usage.output_tokens || 0 } : null };
      out = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
      traceLlm({ ...trace, response: text, usage: data.usage, ms: Date.now() - t0 });
    } catch (err) {
      traceLlm({ ...trace, response: text, ms: Date.now() - t0, error: err.message });
      throw err;
    }
  } else {
    const messages = [{ role: "user", content: prompt }];
    const t0 = Date.now();
    const trace = { caller: `seo-score ${key}`, provider: opts.endpoint ? "model-server" : provider.name, endpoint, model, prompt: messages, params: { response_format: "json_schema" } };
    try {
      const res = await fetch(`${endpoint}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ model, messages, ...(/localhost|127\.0\.0\.1/.test(opts.endpoint || "") ? thinkingField(root) : {}), response_format: { type: "json_schema", json_schema: { name: "seo_score", strict: true, schema } } }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000),
      });
      data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`${opts.endpoint ? "model server" : provider.label} ${res.status}: ${JSON.stringify(data).slice(0, 200)}`);
      out = JSON.parse(data.choices?.[0]?.message?.content || "{}");
      traceLlm({ ...trace, response: data.choices?.[0]?.message?.content ?? "", usage: data.usage, ms: Date.now() - t0 });
    } catch (err) {
      traceLlm({ ...trace, response: data?.choices?.[0]?.message?.content ?? "", usage: data?.usage, ms: Date.now() - t0, error: err.message });
      throw err;
    }
  }
  const result = {
    key, kind, model, rules: SCORE_RULES, scoredAt: new Date().toISOString(), seconds: Math.round((Date.now() - started) / 100) / 10,
    score: Math.max(0, Math.min(100, Math.round(Number(out.score) || 0))),
    summary: String(out.summary || ""), checks: Array.isArray(out.checks) ? out.checks.slice(0, 12) : [],
    suggestions: Array.isArray(out.suggestions) ? out.suggestions.slice(0, 5) : [], facts,
    // What the editor compares to mark a score outdated (its own field lengths, before the title tag).
    contentKey: input.contentKey ?? `${input.title.length}:${input.description.length}:${String(input.body).length}`,
    tokens: data.usage ? { in: data.usage.prompt_tokens, out: data.usage.completion_tokens } : null,
    ...(credits !== undefined ? { credits: Math.round(credits * 1000) / 1000 } : {}),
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

// ── Title tag and meta description length ──────────────────────────────────
// Models write in tokens and cannot count characters, so "150-158 characters" lands near the
// target, not on it; word counts they follow far better. The fixes ask for three options of each
// in the same call, at different word counts, and the code keeps the longest one that fits and
// ends cleanly. No maxLength in the schema: LM Studio enforces it by cutting the text mid-sentence
// (tested 2026-12-09: all three meta options came back cut at 160). Only when no option fits is the
// model asked once to shorten, and after that the text is cut at a word or sentence.
export const LENGTHS = { title: { min: 45, max: 60, words: [6, 7, 8] }, meta: { min: 140, max: 160, words: [18, 20, 22] } };
export const optionsSchema = () => ({ type: "array", items: { type: "string" }, minItems: 3, maxItems: 3 });
const lengthAsk = (kind) => `${LENGTHS[kind].words.join(", ")} words long (${LENGTHS[kind].min}-${LENGTHS[kind].max} characters; longer is cut)`;
// A hard cap can stop an option mid-phrase: a meta description must end a sentence, a title must not end on a joining word.
const endsCleanly = (t, kind) => (kind === "meta" ? /[.!?]$/.test(t)
  : !/[\s:,;&|/(—–-]$/.test(t) && !/\b(and|or|for|with|the|a|an|of|to|in|on|by|&)$/i.test(t));
const unquote = (t) => String(t || "").replace(/[\u2010\u2011]/g, "-").replace(/[\u00a0\u202f\u2009]/g, " ").trim().replace(/^["'“]|["'”]$/g, "").trim();

/** The best of the model's options: the longest that fits and ends cleanly, preferring the target range. */
export function pickOption(options, kind) {
  const { min, max } = LENGTHS[kind];
  const list = (Array.isArray(options) ? options : [options]).map(unquote).filter(Boolean);
  const fits = list.filter((t) => t.length <= max && endsCleanly(t, kind));
  const pool = fits.filter((t) => t.length >= min).length ? fits.filter((t) => t.length >= min) : fits;
  if (pool.length) return { text: pool.reduce((a, b) => (b.length > a.length ? b : a)), fits: true };
  return { text: list.reduce((a, b) => (b.length < a.length ? b : a), list[0] ?? ""), fits: false };
}

/** A title or meta description that fits: the picked option, else one "cut N characters" request, else a clean cut. */
async function fitOption(root, options, kind, what, opts) {
  const { min, max } = LENGTHS[kind];
  let { text, fits } = pickOption(options, kind);
  if (fits || !text) return text;
  const r = await fixJson(root, `This ${what} is ${text.length} characters; it must be ${min}-${max}. Cut at least ${text.length - max + 3} characters, ` +
    `about ${Math.ceil((text.length - max + 3) / 6)} words (drop a word or a clause, shorten a phrase); keep the meaning and the name, add nothing new, no ellipsis${kind === "meta" ? ", end with a full stop" : ""}.\n\n${text}`,
    { type: "object", properties: { text: { type: "string" } }, required: ["text"], additionalProperties: false },
    { maxTokens: 1500, temperature: 0.2, timeoutMs: 120_000, writer: opts.writer, caller: opts.caller }).catch(() => null);
  const next = pickOption([r?.out?.text || ""], kind);
  if (next.fits) return next.text;
  return kind === "meta" ? fitDescription(text, max) : shortenTitle(text, max);
}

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
// "More than 3,000 stars" for 3,450: a round number at or below a known one (and at least half
// of it) is a fair rounding down, not an invented figure.
const roundedDown = (n, k) => n <= k && n >= k / 2 && n >= 10 && n % (n >= 1000 ? 100 : 10) === 0;

// A project text may name only the repository's own license: the old text or a README can name
// another (a dependency's, or one the project has since left), so a license found there does not count.
// License families, what counts as a license claim and prompt leaks: shared/content-rules.json,
// the same rules the Python quality pipeline applies (workers/quality/rules.py).
const RULES = JSON.parse(fs.readFileSync(new URL("../../../shared/content-rules.json", import.meta.url), "utf8"));
const LICENSE_FAMILIES = RULES.licenseFamilies.map((f) => ({ name: f.name, prefix: f.spdxPrefix, rx: new RegExp(f.pattern) }));
const LICENSE_CLAIM = new RegExp(RULES.licenseClaim, "i");
const PROMPT_LEAK = new RegExp(RULES.promptLeak, "gi");
/** "spdx" (GitHub identified it), "custom" (NOASSERTION) or "none" (no license file, "—"). */
const licenseKind = (spdx) => {
  const s = String(spdx ?? "").trim().toUpperCase();
  return RULES.noLicense.includes(s) ? "none" : RULES.customLicense.includes(s) ? "custom" : "spdx";
};
const licenseFamily = (spdx) => LICENSE_FAMILIES.find((f) => String(spdx || "").toUpperCase().startsWith(f.prefix))?.name ?? null;

function inventedFacts(out, source, known, license) {
  const src = source.toLowerCase().replace(/(\d),(\d)/g, "$1$2");
  // Link targets and URLs are not claims: a table of contents links "#magento-249-upgrade-…" for
  // the heading "Magento 2.4.9 upgrade…", whose anchor drops the dots.
  const text = out.replace(/\]\([^)]*\)/g, "]").replace(/https?:\/\/\S+/g, "");
  const nums = [...new Set((text.match(/\b\d[\d.,]*\d\b/g) || []).map((n) => n.replace(/,/g, "")))]
    .filter((n) => !src.includes(n) && !known.some((k) => k > 0 && (Math.abs(Number(n) - k) / k <= 0.1 || roundedDown(Number(n), k))));
  // Licenses: with the repository's license known, a sentence stating another one (or any, when it
  // has no license file) is invented; claims about a custom license cannot be checked. Without it,
  // a license named nowhere in the source is.
  let licenses = [];
  if (license === undefined) {
    licenses = LICENSE_FAMILIES.filter((f) => f.rx.test(out) && !f.rx.test(source)).map((f) => f.name);
  } else if (licenseKind(license) !== "custom") {
    const own = licenseFamily(license);
    const claims = out.split(/(?<=[.!?])\s+|\n/).filter((s) => LICENSE_CLAIM.test(s)).join("\n");
    licenses = LICENSE_FAMILIES.filter((f) => f.rx.test(claims) && (licenseKind(license) === "none" || f.name !== own)).map((f) => f.name);
  }
  const leaks = (out.match(PROMPT_LEAK) || []).map((m) => `prompt leak: "${m}"`);
  return [...nums, ...licenses, ...leaks];
}

// A star count rounded down to two significant figures, for "more than N GitHub stars": 459,312 →
// 450,000; 3,456 → 3,400; 812 → 810. Given to the writer as the exact figure to use (an example
// figure in the prompt was copied into pages whatever their real count).
const starsDown = (n) => {
  const v = Number(n) || 0;
  if (v < 100) return v.toLocaleString("en-US");
  const step = 10 ** (Math.floor(Math.log10(v)) - 1);
  return (Math.floor(v / step) * step).toLocaleString("en-US");
};

export async function fixProject(root, repo, current, score, opts = {}) {
  const rec = projectRecord(root, repo);
  if (!rec) throw new Error(`no project ${repo} in the galleries`);
  const { p, tech } = rec;
  const facts = {
    name: current.name || p.name, repository: p.fullName, author: p.author, stars: p.stars,
    // The license GitHub detects in the repository, the only one the text may name.
    license: { spdx: p.license, custom: "a custom license GitHub cannot identify: do not name one", none: "none detected: do not name a license" }[licenseKind(p.license)],
    languages: (p.langs || []).map((l) => l.name), topics: p.topics || [], homepage: p.demo || null,
    // The month of the last push, not the site's relative "6 days ago": a relative date in the text
    // would be wrong a week later (and the date check below holds such a rewrite back).
    category: current.category || p.category, gallery: tech, stack: p.stack || [],
    lastUpdated: p.pushedAt ? new Date(p.pushedAt).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) : null,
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
- Numbers: only those in the facts. Star counts change daily: if you give one, write exactly "more than
  ${starsDown(facts.stars)} GitHub stars as of ${facts.asOf}" (the facts' count, rounded down). "${facts.asOf}" and the month in "lastUpdated" ("last updated in
  ${facts.lastUpdated ?? "…"}") are the only dates you may write; never another date or a relative one ("5 days ago").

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
- titles: three options for the title tag, ${lengthAsk("title")}: the project name first, then what it is, and ${tech} when it fits (e.g. "react-redux: Official React Bindings
  for Redux"). No site name.
- metaDescriptions: three options for the meta description, ${lengthAsk("meta")}, each one complete plain sentence ending
  with a full stop: what ${name} is and why a developer would use it,
  with the name early. Not a copy of the title or the summary. No ellipsis, no quotes.
- summary: 140-300 characters, starting with the name: what it is, who it is for, and what it is built with (stack only).
- about: Markdown with exactly these four top-level headings, in this order (write the heading on the left; the page shows
  the one on the right, so the section must answer that):
${FIX_SECTIONS.map((h, i) => `  ${h}  →  shown as "${shown[i]}": ${SECTION_JOB[i]}`).join("\n")}
  450-550 words in total: get there with concrete detail from the current text and the facts (what each feature does,
  how it is set up or used, what it integrates with), never with filler or repetition. Short paragraphs and lists, no links,
  no "Conclusion". Use ${name} by name in the first sentence and in a few places after, naturally, never stuffed.
Keep every accurate sentence of the current text that already does its section's job; reword only what a fix needs.`;
  const started = Date.now();
  let out, model;
  if (opts.writer?.kiro) {
    // The About text is long Markdown, which breaks a JSON string on one stray quote or line
    // break; on Kiro the short fields come as one JSON line and the About text after it, plain.
    const ask = `${prompt}\n\nReply in exactly this format, nothing before or after:\nline 1: one JSON object on a single line: {"summary": "...", "titles": ["...","...","..."], "metaDescriptions": ["...","...","..."]}\nline 2: ===ABOUT===\nthen the whole about text in Markdown (no code fence around it).`;
    const r = await kiroJson(root, ask, null, opts.writer.kiro, 600_000, `seo-fix project ${repo}`);
    const text = String(r.out);
    const cut = text.indexOf("===ABOUT===");
    if (cut < 0) throw new Error("the reply has no ===ABOUT=== line");
    out = { ...parseLooseJson(text.slice(0, cut)), about: text.slice(cut + "===ABOUT===".length).replace(/^\s*```(?:markdown|md)?\n|\n```\s*$/g, "") };
    model = `kiro/${opts.writer.kiro}`;
  } else {
    ({ out, model } = await fixJson(root, prompt, { type: "object", properties: { summary: { type: "string" }, about: { type: "string" }, titles: optionsSchema(), metaDescriptions: optionsSchema() }, required: ["summary", "about", "titles", "metaDescriptions"], additionalProperties: false }, { writer: opts.writer, caller: `seo-fix project ${repo}` }));
  }
  // gpt-oss writes thousands as "55 000" (narrow no-break space) and non-breaking hyphens
  // ("open‑source"); the description writer cleans the same (discovery_worker clean_typography).
  const tidy = (t) => {
    let x = String(t || "");
    for (let prev = ""; prev !== x;) { prev = x; x = x.replace(/(\d)[\u00a0\u202f\u2009](\d{3})(?!\d)/g, "$1,$2"); }
    return x.replace(/[\u2010\u2011]/g, "-").replace(/[\u00a0\u202f\u2009]/g, " ").trim();
  };
  const summary = tidy(out.summary), about = tidy(out.about);
  // Three options each, the best fit kept (fitOption); at most one shortening request each.
  const title = tidy(await fitOption(root, (out.titles ?? [out.title]).map(tidy), "title", "page title tag", { writer: opts.writer, caller: `seo-fix shorten title ${repo}` }));
  const metaDescription = tidy(await fitOption(root, (out.metaDescriptions ?? [out.metaDescription]).map(tidy), "meta", "meta description", { writer: opts.writer, caller: `seo-fix shorten meta description ${repo}` }));
  if (!summary || !about) throw new Error("the model returned an empty rewrite; try again");
  const words = about.split(/\s+/).filter(Boolean).length;
  const warnings = [];
  const missing = FIX_SECTIONS.filter((h) => !about.includes(h));
  if (missing.length) warnings.push(`Missing sections: ${missing.join(", ")}`);
  if (words < 250 || words > 700) warnings.push(`About text is ${words} words (aim for about 450)`);
  if (summary.length < 120 || summary.length > 320) warnings.push(`Summary is ${summary.length} characters (aim for 140-300)`);
  const invented = inventedFacts(`${summary}\n${about}\n${title}\n${metaDescription}`, `${current.desc}\n${current.descriptionMd}\n${JSON.stringify(facts)}`, [Number(p.stars) || 0], p.license || "");
  if (invented.length) warnings.push(`Not in the page's facts, check before saving: ${invented.join(", ")}`);
  if (title.length < 45 || title.length > 60) warnings.push(`Title tag is ${title.length} characters (aim for 50-60; the site cuts it at 60)`);
  if (metaDescription.length < 140 || metaDescription.length > 160) warnings.push(`Meta description is ${metaDescription.length} characters (aim for 150-160; the site cuts it at 160)`);
  const otherDate = `${summary}\n${about}`.match(new RegExp(`\\bas of (?!${facts.asOf})[^.,;\\n]{0,25}|\\b\\d+ (days|weeks|months) ago\\b`, "i"));
  if (otherDate) warnings.push(`A date the facts do not give: "${otherDate[0]}"`);
  return { summary, about, title, metaDescription, words, warnings, model, seconds: Math.round((Date.now() - started) / 1000) };
}

/** The repository's README as raw Markdown (first 24,000 characters); throws when GitHub has none. */
export async function fetchReadme(root, fullName) {
  const gh = envValue(root, "GITHUB_TOKEN");
  const res = await fetch(`https://api.github.com/repos/${fullName}/readme`, {
    headers: { Accept: "application/vnd.github.raw+json", "User-Agent": "MadeWithWhat-Grounding/1.0", ...(gh ? { Authorization: `Bearer ${gh}` } : {}) },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`README of ${fullName}: GitHub ${res.status}`);
  return (await res.text()).slice(0, 24_000);
}

/** What a project text may say: the README, plus the project's own website when the catalog has one
 *  (the description writer reads it too, so a detail from it is not invented). The site is best effort. */
async function projectSource(root, p) {
  const readme = await fetchReadme(root, p.fullName);
  let site = "";
  if (p.demo && /^https?:\/\//.test(p.demo) && !/github\.com/.test(p.demo)) {
    try {
      const r = await fetch(p.demo, { headers: { "User-Agent": "MadeWithWhat-Grounding/1.0" }, redirect: "follow", signal: AbortSignal.timeout(20_000) });
      if (r.ok && /text\/html/.test(r.headers.get("content-type") || "")) {
        site = (await r.text()).replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ")
          .replace(/&#39;|&rsquo;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim().slice(0, 12_000);
      }
    } catch { /* the README alone */ }
  }
  return site ? `${readme}\n\n--- The project's website (${p.demo}) ---\n${site}` : readme;
}

/** Correct a project text so it says only what the README supports: each claim the grounding check
 *  flagged is fixed from the README or removed, everything else kept. Written by the fix writer
 *  (LM Studio by default); the caller checks the result again before saving it.
 *  current: { desc, descriptionMd, seoTitle, seoDescription }. */
export async function correctProject(root, repo, current, fabrications, opts = {}) {
  const rec = projectRecord(root, repo);
  if (!rec) throw new Error(`no project ${repo} in the galleries`);
  const { p, tech } = rec;
  const readme = await projectSource(root, p);
  const prompt = `You are correcting one project page on MadeWithWhat (madewithwhat.net), a directory of open-source projects.
A fact check against the repository's README found claims in the page that the README does not support. Correct the page so
every statement is supported by the README or the catalog facts below. Nothing else may be added.

## Catalog facts
Repository: ${p.fullName} by ${p.author}; license detected by GitHub: ${p.license || "none"} (name no other license);
listed in the ${tech} gallery (a category only: do not call it "built with ${tech}" or a ${tech} library unless the README says so).

## README and the project's website (the source of truth; it may be in another language: write in English)
###
${readme}
###

## Claims to correct (fix each one from the README, or remove it if the README gives nothing to replace it)
${fabrications.map((i) => `- "${i.claim}": ${i.why}`).join("\n")}

## Current page
Title tag: ${current.seoTitle || "(none)"}
Meta description: ${current.seoDescription || "(none)"}
Summary: ${current.desc}
About text (Markdown):
${current.descriptionMd}

## Rules
- Keep the About text's headings, order and every sentence that is accurate; change only what the list above needs.
  A removed claim may be replaced with a true detail from the README (what it does, how it is installed or used).
- No number, version, benchmark, command, file type, integration, audience or date that is not in the README.
- Describe what the project actually is, as the README does (its purpose and who it is for).
- Return: summary (140-300 characters, starting with the name), about (the corrected Markdown), title (50-60 characters,
  the name first), metaDescription (140-160 characters, one complete sentence ending with a full stop).`;
  const { out, model } = await fixJson(root, prompt, { type: "object", properties: { summary: { type: "string" }, about: { type: "string" }, title: { type: "string" }, metaDescription: { type: "string" } }, required: ["summary", "about", "title", "metaDescription"], additionalProperties: false },
    { writer: opts.writer, temperature: 0.2, caller: `seo-ground project ${repo}` });
  const tidy = (t) => String(t || "").replace(/[‐‑]/g, "-").replace(/[   ]/g, " ").trim();
  // Fitted as the fixer does: one shortening request before a cut, so a meta description does not end mid-list.
  const title = await fitOption(root, [tidy(out.title)], "title", "page title tag", { writer: opts.writer, caller: `seo-ground shorten title ${repo}` });
  const metaDescription = await fitOption(root, [tidy(out.metaDescription)], "meta", "meta description", { writer: opts.writer, caller: `seo-ground shorten meta description ${repo}` });
  return { summary: tidy(out.summary), about: tidy(out.about), title: tidy(title), metaDescription: tidy(metaDescription), model };
}

/** A new meta description for a project page, written from its (already grounded) summary and About text only:
 *  140-160 characters, one complete sentence. For pages whose description a hard trim cut short. */
export async function writeMetaDescription(root, repo, current, opts = {}) {
  const prompt = `Write the meta description of a project page: three options, each ${lengthAsk("meta")}, one complete plain
sentence ending with a full stop, the project name first: what it is and why a developer would use it. Use only what this
text says; add nothing. No list of more than three items. No ellipsis, no quotes.

Summary: ${current.desc}
About text:
${current.descriptionMd}`;
  const { out } = await fixJson(root, prompt, { type: "object", properties: { metaDescriptions: optionsSchema() }, required: ["metaDescriptions"], additionalProperties: false },
    { writer: opts.writer, temperature: 0.3, caller: `seo-ground meta ${repo}` });
  return fitOption(root, out.metaDescriptions, "meta", "meta description", { writer: opts.writer, caller: `seo-ground shorten meta description ${repo}` });
}

/** Check a project text against the repository's README (the source of truth) and list the claims
 *  the README does not support, as workers/projects/audit_descriptions.py does. The SEO grader only
 *  sees the page, so it passed rewrites with invented features, numbers and stacks (2026-12-16: all
 *  9 saved fixes of new projects had some). Returns { fabrications, embellishments, model }; throws
 *  when the README or the model cannot be reached, so a caller can hold the text back.
 *  opts: { endpoint, token, model } (the fixer's grader), else the site's scorer. */
export async function groundingCheck(root, repo, text, opts = {}) {
  const rec = projectRecord(root, repo);
  if (!rec) throw new Error(`no project ${repo} in the galleries`);
  const { p, tech } = rec;
  const readme = await projectSource(root, p);
  const provider = opts.endpoint ? null : scoreProvider(root);
  const endpoint = opts.endpoint ?? provider?.endpoint, token = opts.token ?? provider?.token, model = opts.model ?? provider?.model;
  if (!endpoint || !token) throw new Error("no model for the grounding check (Neon AI Gateway or Gemini key)");
  const prompt = `You are auditing a project description for factual grounding.

SOURCE: the repository README and, when given, the project's website (everything that may be treated as true), plus these catalog facts:
- Repository: ${p.fullName} by ${p.author}; GitHub stars: ${p.stars}; license detected by GitHub: ${p.license || "none"}
- Repository languages: ${(p.langs || []).map((l) => l.name).join(", ") || "unknown"}; last push: ${p.pushedAt || "unknown"}
- Gallery it is catalogued in: ${tech} (a directory category: this does NOT mean the project is built on ${tech})
README:
###
${readme}
###

TEXT TO AUDIT:
###
${text}
###

List every claim in the text the source does not support, each as exactly one kind:
"fabrication": a checkable fact the source does not contain or contradicts: an invented feature, integration, file type,
command, version, number, benchmark, comparison, date, audience or purpose; a wrong description of what the project is; a
claim it is built on/with or is a ${tech} library when the source does not say so; text about another project.
"embellishment": unsupported tone or judgement ("seamless", "powerful", "ideal for", "contributions are welcome"), or a
plausible use case the source does not state. No false fact is asserted.
Do NOT flag a reasonable paraphrase of the source, a star count at or below the catalog's, or "last updated in <month of the
last push>". Quote each claim briefly (under 20 words).`;
  const schema = { type: "object", properties: { issues: { type: "array", items: { type: "object", properties: { kind: { type: "string", enum: ["fabrication", "embellishment"] }, claim: { type: "string" }, why: { type: "string" } }, required: ["kind", "claim", "why"], additionalProperties: false } } }, required: ["issues"], additionalProperties: false };
  const messages = [{ role: "user", content: prompt }];
  const t0 = Date.now();
  const trace = { caller: `seo-grounding ${repo}`, provider: provider?.name ?? "neon", endpoint, model, prompt: messages, params: { response_format: "json_schema" } };
  let data = {};
  try {
    const r = await fetch(`${endpoint}/chat/completions`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
      // No temperature: Gemini 3.8 Flash on the Neon gateway rejects the parameter.
      body: JSON.stringify({ model, messages, response_format: { type: "json_schema", json_schema: { name: "grounding", strict: true, schema } } }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 180_000),
    });
    data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`grounding check ${r.status}: ${JSON.stringify(data).slice(0, 200)}`);
    traceLlm({ ...trace, response: data.choices?.[0]?.message?.content ?? "", usage: data.usage, ms: Date.now() - t0 });
  } catch (err) {
    traceLlm({ ...trace, response: data?.choices?.[0]?.message?.content ?? "", usage: data?.usage, ms: Date.now() - t0, error: err.message });
    throw err;
  }
  const issues = JSON.parse(data.choices?.[0]?.message?.content || "{}").issues;
  if (!Array.isArray(issues)) throw new Error("the grounding check returned no issue list");
  let fabrications = issues.filter((i) => i.kind === "fabrication");
  // The check is a model too and flags true claims (2026-12-16: "works with @cloudflare/vite-plugin",
  // which the README says word for word). A second look per claim: one the README supports with a
  // passage that is really in it (checked here, not taken on the model's word) is dropped.
  if (fabrications.length) {
    const ask = `For each claim, decide whether this source (a README, possibly followed by the project's website) supports it (states it, or it follows directly from what it states).
If it does, quote the shortest source passage (copied exactly, under 30 words) that supports it; if not, leave the quote empty.
README:
###
${readme}
###
Claims:
${fabrications.map((i, n) => `${n + 1}. ${i.claim}`).join("\n")}`;
    const cschema = { type: "object", properties: { verdicts: { type: "array", items: { type: "object", properties: { n: { type: "integer" }, supported: { type: "boolean" }, quote: { type: "string" } }, required: ["n", "supported", "quote"], additionalProperties: false } } }, required: ["verdicts"], additionalProperties: false };
    const cm = [{ role: "user", content: ask }];
    const t1 = Date.now();
    let cd = {};
    try {
      const r = await fetch(`${endpoint}/chat/completions`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ model, messages: cm, response_format: { type: "json_schema", json_schema: { name: "confirm", strict: true, schema: cschema } } }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 180_000),
      });
      cd = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(`grounding confirm ${r.status}: ${JSON.stringify(cd).slice(0, 200)}`);
      traceLlm({ ...trace, caller: `seo-grounding-confirm ${repo}`, prompt: cm, response: cd.choices?.[0]?.message?.content ?? "", usage: cd.usage, ms: Date.now() - t1 });
    } catch (err) {
      traceLlm({ ...trace, caller: `seo-grounding-confirm ${repo}`, prompt: cm, response: "", ms: Date.now() - t1, error: err.message });
      throw err;
    }
    const norm = (s) => String(s).toLowerCase().replace(/[`*_>#|\[\]()]/g, "").replace(/\s+/g, " ").trim();
    const src = norm(readme);
    const supported = new Set((JSON.parse(cd.choices?.[0]?.message?.content || "{}").verdicts || [])
      .filter((v) => v.supported && v.quote && norm(v.quote).length >= 8 && src.includes(norm(v.quote))).map((v) => v.n - 1));
    fabrications = fabrications.filter((_, n) => !supported.has(n));
  }
  return { fabrications, embellishments: issues.filter((i) => i.kind !== "fabrication"), model };
}

/** Save a score that was graded with { save: false } (the bulk fix grades before it decides). */
export function writeScore(root, result) {
  fs.mkdirSync(join(dir(root), "scores"), { recursive: true });
  fs.writeFileSync(join(dir(root), "scores", `${scoreFile(result.key)}.json`), JSON.stringify(result));
}

/** Rewrite one blog article to raise its SEO score, from the review's checks (as fixProject does
 *  for a project page). current: { title, seoTitle, description, seoDescription, keyphrase, body }.
 *  The article's own text is its only source: no number, name or date it does not already give,
 *  every image and link kept. Returns the new title, title tag, meta description and body, with
 *  warnings that hold the rewrite back (invented facts, a lost image, a much shorter body). */
/** Every page path the site builds from its data: galleries, their project pages, articles. */
let sitePathCache = null;
function sitePaths(root) {
  if (sitePathCache) return sitePathCache;
  const paths = new Set(["/", "/blog/"]);
  for (const d of JSON.parse(fs.readFileSync(join(root, "src", "config", "domain-catalog.json"), "utf8"))) {
    paths.add(`/${d.slug}/`);
    const file = join(root, "src", "data", `${d.slug}.json`);
    if (!fs.existsSync(file)) continue;
    for (const p of JSON.parse(fs.readFileSync(file, "utf8")).projects ?? []) paths.add(`/${d.slug}/project/${p.slug}/`);
  }
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith(".md") ? [join(dir, e.name)] : []));
  for (const f of walk(join(root, "src", "content", "blog"))) {
    const slug = fs.readFileSync(f, "utf8").match(/^slug:\s*"?([^"\n]+)"?/m)?.[1];
    if (slug) paths.add(`/blog/${slug}/`);
  }
  return (sitePathCache = paths);
}

export async function fixArticle(root, slug, current, score, opts = {}) {
  const keep = score.checks.filter((c) => c.status === "good");
  const fix = score.checks.filter((c) => c.status !== "good");
  const words0 = current.body.split(/\s+/).filter(Boolean).length;
  const prompt = `You are editing one article on the MadeWithWhat blog (madewithwhat.net), a directory of open-source projects
grouped by the technology they are built with. An SEO review graded the article ${score.score}/100. Your job is to raise that
score: fix what the review flags WITHOUT losing anything it already rates as good. Edit the current article; do not start over.

## Rules
- The current article is your only source. Add no number, date, version, name, project, feature, benchmark, quote or claim
  it does not already contain. Reorganising, clarifying, tightening and adding headings, lists or a short FAQ built from what
  the article already says are all fine.
- Keep every image line (![...](...)) and every link exactly as they are, in a sensible place. Add no new links:
  the site's addresses are not yours to guess (there is no /technology/, /tags/ or /stacks/ section).
- Primary keyphrase: "${current.keyphrase}". Use it in the title, the first 100 words and at least one H2, naturally.
- Keep the length about the same (now ${words0} words; at least ${Math.round(words0 * 0.85)}). Markdown only: ## and ###
  headings (no # H1: the page prints the title as the H1), short paragraphs, lists where they help.
- No "Conclusion" boilerplate, no filler, no marketing tone. Plain, accurate, specific.

## Current article
Title: ${current.title}
Title tag: ${current.seoTitle || "(none: the title is used)"}
Meta description: ${current.seoDescription || current.description}
Body (Markdown):
${current.body}

## What the review says
${score.summary}
Keep (rated good; your version must still pass these):
${keep.map((c) => `- ${c.name}: ${c.detail}`).join("\n") || "- (none)"}
Fix:
${fix.map((c) => `- [${c.status}] ${c.name}: ${c.detail}`).join("\n") || "- (none)"}
Suggestions, most valuable first:
${(score.suggestions || []).map((x) => `- ${x}`).join("\n") || "- (none)"}
Apply a fix or suggestion only when the article already gives you what it needs; skip the rest.

## What to return
- title: the article title (the H1), clear and specific, with the keyphrase.
- titles: three options for the title tag, ${lengthAsk("title")}, with the keyphrase early. No site name.
- metaDescriptions: three options for the meta description, ${lengthAsk("meta")}, each one complete plain sentence ending
  with a full stop, with the keyphrase early. No ellipsis, no quotes.
- body: the whole rewritten article in Markdown.`;
  const started = Date.now();
  let out, model;
  if (opts.writer?.kiro) {
    // A long Markdown body inside a JSON string breaks on one stray quote or line break, so on Kiro
    // the short fields come as one JSON line and the body after it as plain Markdown.
    const ask = `${prompt}\n\nReply in exactly this format, nothing before or after:\nline 1: one JSON object on a single line: {"title": "...", "titles": ["...","...","..."], "metaDescriptions": ["...","...","..."]}\nline 2: ===BODY===\nthen the whole article body in Markdown (no code fence around it).`;
    const r = await kiroJson(root, ask, null, opts.writer.kiro, 900_000, `seo-fix article ${slug}`);
    const text = String(r.out);
    const cut = text.indexOf("===BODY===");
    if (cut < 0) throw new Error("the reply has no ===BODY=== line");
    out = { ...parseLooseJson(text.slice(0, cut)), body: text.slice(cut + "===BODY===".length).replace(/^\s*```(?:markdown|md)?\n|\n```\s*$/g, "") };
    model = `kiro/${opts.writer.kiro}`;
  } else {
    ({ out, model } = await fixJson(root, prompt, { type: "object", properties: { title: { type: "string" }, titles: optionsSchema(), metaDescriptions: optionsSchema(), body: { type: "string" } }, required: ["title", "titles", "metaDescriptions", "body"], additionalProperties: false }, { writer: opts.writer, caller: `seo-fix article ${slug}` }));
  }
  const tidy = (t) => String(t || "").replace(/[\u2010\u2011]/g, "-").replace(/[\u00a0\u202f\u2009]/g, " ").trim();
  const title = tidy(out.title);
  let body = tidy(out.body).replace(/^#\s+[^\n]*\n+/, "");
  // Links the rewrite added that lead to no page of the site (Sonnet invented /technology/php,
  // /stacks/symfony, /galleries/headless-cms/): kept only when they name a real gallery, project
  // or article; otherwise the text stays without the link.
  {
    const site = /(?:https?:\/\/(?:www\.)?madewithwhat\.net)?(\/[^)\s#?]*)/;
    const before = new Set([...current.body.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1].match(site)?.[1]).filter(Boolean));
    const real = sitePaths(root);
    // Paths and full madewithwhat.net addresses alike.
    body = body.replace(/(?<!!)\[([^\]]+)\]\((?:https?:\/\/(?:www\.)?madewithwhat\.net)?(\/[^)\s#?]*)([#?][^)\s]*)?\)/g, (all, label, path) =>
      before.has(path) || real.has(path.endsWith("/") ? path : `${path}/`) ? all : label);
  }
  // Table-of-contents links use the site's heading ids (src/lib/blog-markdown.ts slugify:
  // "Magento 2.4.9" → magento-2-4-9), not GitHub's (magento-249): each points at its heading.
  {
    const slugify = (v) => v.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const plain = (v) => v.replace(/[*_`]/g, "").trim();
    const headings = [...body.matchAll(/^#{2,3} (.+)$/gm)].map((m) => plain(m[1]));
    const ids = new Set([...headings.map(slugify), "faq"]);
    body = body.replace(/\[([^\]]+)\]\(#([^)]+)\)/g, (all, label, anchor) => {
      if (ids.has(anchor)) return all;
      const target = headings.find((h) => slugify(h) === slugify(plain(label)))
        ?? headings.find((h) => slugify(h).replace(/-/g, "").startsWith(anchor.replace(/-/g, "").slice(0, 24)));
      return target ? `[${label}](#${slugify(target)})` : all;
    });
  }
  const seoTitle = tidy(await fitOption(root, (out.titles ?? []).map(tidy), "title", "page title tag", { writer: opts.writer, caller: `seo-fix shorten title ${slug}` }));
  const metaDescription = tidy(await fitOption(root, (out.metaDescriptions ?? []).map(tidy), "meta", "meta description", { writer: opts.writer, caller: `seo-fix shorten meta description ${slug}` }));
  if (!title || !body) throw new Error("the model returned an empty rewrite; try again");
  const warnings = [];
  const source = `${current.title}\n${current.description}\n${current.seoTitle || ""}\n${current.seoDescription || ""}\n${current.body}`;
  const invented = inventedFacts(`${title}\n${seoTitle}\n${metaDescription}\n${body}`, source, []);
  if (invented.length) warnings.push(`Not in the article, check before saving: ${invented.join(", ")}`);
  const images = (t) => [...t.matchAll(/!\[[^\]]*\]\(([^)\s]+)/g)].map((m) => m[1]);
  const lost = images(current.body).filter((src) => !body.includes(src));
  if (lost.length) warnings.push(`Lost image: ${lost.join(", ")}`);
  const words = body.split(/\s+/).filter(Boolean).length;
  if (words < words0 * 0.8) warnings.push(`Body is ${words} words, down from ${words0}`);
  return { title, seoTitle, metaDescription, body, words, model, warnings, seconds: Math.round((Date.now() - started) / 1000) };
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
- titles: three options for the title tag, ${lengthAsk("title")}: "${tech}"
  early and the promise of the page (open-source projects made with ${tech}). No site name.
- metaDescriptions: three options for the meta description, ${lengthAsk("meta")}, each complete sentences ending with a
  full stop: what the list is, how it is ranked, why it is useful. No ellipsis,
  no quotes.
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
  const { out, model } = await fixJson(root, prompt, { type: "object", properties: { titles: optionsSchema(), metaDescriptions: optionsSchema(), eyebrow: { type: "string" }, heroTitle: { type: "string" }, tagline: { type: "string" }, footerMd: { type: "string" } }, required: ["titles", "metaDescriptions", "eyebrow", "heroTitle", "tagline", "footerMd"], additionalProperties: false }, { writer: opts.writer, caller: `seo-fix technology ${slug}` });
  const clean = (t) => String(t || "").replace(/[\u2010\u2011]/g, "-").replace(/[\u00a0\u202f\u2009]/g, " ").replace(/^["']|["']$/g, "").trim();
  const fitOpts = (what) => ({ writer: opts.writer, caller: `seo-fix shorten ${what} ${slug}` });
  const result = { title: await fitOption(root, out.titles ?? [out.title], "title", "page title tag", fitOpts("title")),
    metaDescription: await fitOption(root, out.metaDescriptions ?? [out.metaDescription], "meta", "meta description", fitOpts("meta description")), eyebrow: clean(out.eyebrow), heroTitle: clean(out.heroTitle), tagline: clean(out.tagline),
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
