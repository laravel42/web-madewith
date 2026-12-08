// Neon Function "catalog": totals from the project catalog in Lakebase Postgres,
// for a signed-in Neon Auth user. Its URL is public, so every request must carry
// a Neon Auth JWT (Authorization: Bearer <token>) that verifies against the
// branch's JWKS; anything else gets 401 before the database is touched.
//
// Neon injects DATABASE_URL (pooled), NEON_AUTH_JWKS_URL and NEON_AUTH_BASE_URL
// at runtime; `neon dev` injects the same values locally.
import { attachDatabasePool } from "@neon/functions";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { Pool } from "pg";

// One small pool per isolate, reused across requests (neon-functions skill).
// verify-full: keep checking Neon's certificate (see server/src/pg-url.ts).
const pool = new Pool({ connectionString: process.env.DATABASE_URL?.replace(/([?&]sslmode=)(require|prefer|verify-ca)\b/, "$1verify-full"), max: 5 });
attachDatabasePool(pool);

const jwks = createRemoteJWKSet(new URL(process.env.NEON_AUTH_JWKS_URL!));
const issuer = new URL(process.env.NEON_AUTH_BASE_URL!).origin;

const cors = (request: Request) => ({
  "Access-Control-Allow-Origin": request.headers.get("origin") ?? "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  Vary: "Origin",
});
const unauthorized = (request: Request) => new Response("Unauthorized", { status: 401, headers: cors(request) });

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(request) });
    if (request.method !== "GET") return new Response("Method not allowed", { status: 405, headers: { ...cors(request), Allow: "GET, OPTIONS" } });

    const auth = request.headers.get("authorization");
    if (!auth?.toLowerCase().startsWith("bearer ")) return unauthorized(request);
    let userId: string;
    try {
      const { payload } = await jwtVerify(auth.slice(7), jwks, { issuer });
      if (!payload.sub) return unauthorized(request);
      userId = payload.sub;
    } catch {
      return unauthorized(request);
    }

    const { rows } = await pool.query<{ repositories: string; videos: string; technologies: string; last_search: Date | null }>(`
      SELECT (SELECT count(*) FROM repositories)        AS repositories,
             (SELECT count(*) FROM youtube_videos)      AS videos,
             (SELECT count(*) FROM technologies)        AS technologies,
             (SELECT max(started_at) FROM github_search_runs) AS last_search`);
    const r = rows[0];
    return Response.json(
      { user: userId, repositories: Number(r.repositories), videos: Number(r.videos), technologies: Number(r.technologies), lastSearch: r.last_search },
      { headers: cors(request) },
    );
  },
};
