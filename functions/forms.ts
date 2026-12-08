// Shared by the public form Functions (functions/submissions.ts, functions/newsletter.ts).
//
// A Function's URL is public, and these take anonymous posts from the site's forms,
// so they follow the Neon "public consumer" shape: CloudFront serves the forms'
// same-origin /api/* paths and forwards to the Function with an X-Secret origin
// header (FORMS_ORIGIN_SECRET), the way /api/chat already reaches its Lambda
// (workers/utils/cloudfront/add_api_origins.py). A request without the secret gets
// 401 before the body is read or Postgres is touched. Each visitor is also capped
// per day in Postgres (form_rate_limits), keyed by a hash, not the raw IP.
import { createHash, timingSafeEqual } from "node:crypto";
import { attachDatabasePool, waitUntil } from "@neon/functions";
import { Pool } from "pg";

const originSecret = process.env.FORMS_ORIGIN_SECRET;
if (!originSecret) throw new Error("FORMS_ORIGIN_SECRET is required");
const expected = Buffer.from(originSecret);

// One small pool per isolate. verify-full: keep checking Neon's certificate
// (see server/src/pg-url.ts).
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL?.replace(/([?&]sslmode=)(require|prefer|verify-ca)\b/, "$1verify-full"),
  max: 5,
});
attachDatabasePool(pool);

export function hasOriginSecret(request: Request): boolean {
  const header = request.headers.get("x-secret");
  if (header === null) return false;
  const provided = Buffer.from(header);
  return provided.byteLength === expected.byteLength && timingSafeEqual(provided, expected);
}

export const json = (body: unknown, status = 200) => Response.json(body, { status });

/**
 * The visitor's IP. The site is Cloudflare → CloudFront → Function, so the nearest
 * proxy is not the visitor: Cloudflare's CF-Connecting-IP is (CloudFront forwards it),
 * then X-Forwarded-For's first entry for a request that skipped Cloudflare.
 */
function clientIp(request: Request): string {
  const xff = request.headers.get("x-forwarded-for");
  return request.headers.get("cf-connecting-ip")?.trim()
    || request.headers.get("true-client-ip")?.trim()
    || (xff && xff.split(",")[0].trim())
    || request.headers.get("x-real-ip")
    || "anon";
}

/** True once this visitor has posted this form more than `limit` times today (UTC). */
export async function rateLimited(request: Request, form: string, limit: number): Promise<boolean> {
  const day = new Date().toISOString().slice(0, 10);
  const key = createHash("sha256").update(`${form}:${clientIp(request)}:${day}:${originSecret}`).digest("hex");
  const { rows } = await pool.query<{ n: number }>(
    `INSERT INTO form_rate_limits (key, n, expires_at) VALUES ($1, 1, now() + interval '26 hours')
     ON CONFLICT (key) DO UPDATE SET n = form_rate_limits.n + 1
     RETURNING n`,
    [key],
  );
  // Housekeeping now and then, after the response.
  if (Math.random() < 0.02) waitUntil(pool.query(`DELETE FROM form_rate_limits WHERE expires_at < now()`).then(() => {}));
  return rows[0].n > limit;
}

/** Mirror a stored record into PostHog after the response, like the API server does. */
export function capture(event: string, distinctId: string, properties: Record<string, unknown>): void {
  const token = process.env.POSTHOG_PROJECT_TOKEN;
  if (!token) return;
  const host = (process.env.POSTHOG_HOST || "https://us.i.posthog.com").replace(/\/$/, "");
  waitUntil(
    fetch(`${host}/i/v0/e/`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ api_key: token, event, distinct_id: distinctId, properties }),
    }).then(
      () => {},
      (e) => console.log(`posthog capture failed: ${(e as Error).message}`),
    ),
  );
}

export const cap = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/** The shared front door: method, origin secret, JSON body. */
export async function readForm(request: Request): Promise<{ body: any } | { response: Response }> {
  if (request.method !== "POST") return { response: new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } }) };
  if (!hasOriginSecret(request)) return { response: new Response("Unauthorized", { status: 401 }) };
  try {
    return { body: await request.json() };
  } catch {
    return { response: json({ error: "invalid JSON" }, 400) };
  }
}
