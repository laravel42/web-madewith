// Sign-in gate for the dev-only control panel: Neon Auth (Managed Better Auth)
// decides who someone is, ADMIN_EMAILS (.env) decides who may use the admin.
//
// Sign-in runs on this dev server, server to server, so the browser never needs
// third-party cookies from Neon's auth host:
//   POST /admin/session/sign-in  {email, password}        -> Neon Auth /sign-in/email
//   POST /admin/session/sign-up  {name, email, password}  -> Neon Auth /sign-up/email (allowlisted emails only)
//   then Neon Auth /token -> a JWT, verified here against NEON_AUTH_JWKS_URL
//   -> this server sets its own signed, HttpOnly cookie (mw_admin, 12 hours).
//   POST /admin/session/sign-out ends both sessions; GET /admin/session says who is signed in.
//
// Every other /admin page, /admin/dev-api/* and /admin/api/* call needs that cookie
// (astro.config.mjs: devAdminApi and devApiProxy call adminSession()).
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import { join } from "node:path";
import { createRemoteJWKSet, jwtVerify } from "jose";

const COOKIE = "mw_admin";
const MAX_AGE = 12 * 60 * 60; // seconds

// ── config from the repo-root .env (read fresh when it changes; never written) ──
let envCache = { mtime: 0, values: {} };
function env(root) {
  const path = join(root, ".env");
  const mtime = fs.existsSync(path) ? fs.statSync(path).mtimeMs : 0;
  if (mtime !== envCache.mtime) {
    const values = {};
    if (mtime) {
      for (const line of fs.readFileSync(path, "utf8").split("\n")) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
        if (m) values[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
      }
    }
    envCache = { mtime, values };
  }
  return (key) => process.env[key] || envCache.values[key] || "";
}

export function adminConfig(root) {
  const get = env(root);
  return {
    authUrl: get("NEON_AUTH_BASE_URL").replace(/\/+$/, ""),
    jwksUrl: get("NEON_AUTH_JWKS_URL"),
    emails: get("ADMIN_EMAILS").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean),
  };
}

// ── this server's cookie: base64url(JSON) + "." + HMAC-SHA256 ──
let secret = null;
function key(root) {
  if (secret) return secret;
  const file = join(root, "workers", "logs", "admin-session.key"); // workers/logs/ is git-ignored
  if (fs.existsSync(file)) secret = fs.readFileSync(file, "utf8").trim();
  else {
    fs.mkdirSync(join(root, "workers", "logs"), { recursive: true });
    secret = randomBytes(32).toString("hex");
    fs.writeFileSync(file, secret, { mode: 0o600 });
  }
  return secret;
}
const sign = (root, data) => createHmac("sha256", key(root)).update(data).digest("base64url");

function readCookie(req, name) {
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return "";
}

// Neon session cookies per admin session, to sign out of Neon Auth too (memory only).
const neonSessions = new Map();

/** The signed-in admin ({ email, sub }) or null. Also null when the email left ADMIN_EMAILS. */
export function adminSession(req, root) {
  const raw = readCookie(req, COOKIE);
  const dot = raw.lastIndexOf(".");
  if (dot < 1) return null;
  const data = raw.slice(0, dot);
  const mac = Buffer.from(raw.slice(dot + 1));
  const want = Buffer.from(sign(root, data));
  if (mac.length !== want.length || !timingSafeEqual(mac, want)) return null;
  let s;
  try { s = JSON.parse(Buffer.from(data, "base64url").toString("utf8")); } catch { return null; }
  if (!s.exp || s.exp * 1000 < Date.now()) return null;
  if (!adminConfig(root).emails.includes(String(s.email).toLowerCase())) return null;
  return s;
}

function setSession(res, root, s) {
  const data = Buffer.from(JSON.stringify(s)).toString("base64url");
  res.setHeader("Set-Cookie", `${COOKIE}=${data}.${sign(root, data)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${MAX_AGE}`);
}
const clearSession = (res) => res.setHeader("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);

// ── Neon Auth, server to server ──
let jwks = null;
let jwksFor = "";
async function verifyJwt(cfg, token) {
  if (!jwks || jwksFor !== cfg.jwksUrl) { jwks = createRemoteJWKSet(new URL(cfg.jwksUrl)); jwksFor = cfg.jwksUrl; }
  const { payload } = await jwtVerify(token, jwks, { issuer: new URL(cfg.authUrl).origin });
  return payload;
}

/** Call a Neon Auth route as this app (Origin = the local admin's origin, pre-approved for localhost). */
async function neonAuth(cfg, path, { body, cookie, origin }) {
  const res = await fetch(`${cfg.authUrl}${path}`, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", Origin: origin, ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "manual",
  });
  const setCookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  return { status: res.status, json, cookie: setCookies.map((c) => c.split(";")[0]).join("; ") };
}

async function readBody(req) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(body));
}

/** Handle /admin/session*. Returns false for any other path. */
export async function handleSession(req, res, root) {
  const url = new URL(req.url, "http://localhost");
  if (!url.pathname.startsWith("/admin/session")) return false;
  const action = url.pathname.replace(/^\/admin\/session\/?/, "").replace(/\/$/, "");
  const cfg = adminConfig(root);

  if (req.method === "GET" && action === "") {
    const s = adminSession(req, root);
    return send(res, s ? 200 : 401, s ? { email: s.email, expires: s.exp } : { error: "signed out" }), true;
  }
  if (req.method !== "POST") return send(res, 405, { error: "POST" }), true;
  // Same-origin form posts only (a cross-site page cannot send this header without a preflight).
  if (req.headers["x-admin-dev"] !== "1") return send(res, 403, { error: "admin only" }), true;

  if (action === "sign-out") {
    const raw = readCookie(req, COOKIE);
    const neonCookie = neonSessions.get(raw);
    neonSessions.delete(raw);
    if (neonCookie && cfg.authUrl) await neonAuth(cfg, "/sign-out", { body: {}, cookie: neonCookie, origin: `http://${req.headers.host}` }).catch(() => {});
    clearSession(res);
    return send(res, 200, { ok: true }), true;
  }
  if (action !== "sign-in" && action !== "sign-up") return send(res, 404, { error: "unknown action" }), true;

  if (!cfg.authUrl || !cfg.jwksUrl) return send(res, 503, { error: "Neon Auth is not configured: NEON_AUTH_BASE_URL and NEON_AUTH_JWKS_URL come from `neon deploy`." }), true;
  if (!cfg.emails.length) return send(res, 503, { error: "No admins yet: set ADMIN_EMAILS in .env (comma-separated)." }), true;

  const body = await readBody(req);
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  if (!email || !password) return send(res, 400, { error: "Enter your email and password." }), true;
  // Only allowlisted emails may create an account or sign in here.
  if (!cfg.emails.includes(email)) return send(res, 403, { error: "This email is not an admin of this site." }), true;

  const origin = `http://${req.headers.host}`;
  const first = action === "sign-up"
    ? await neonAuth(cfg, "/sign-up/email", { body: { email, password, name: String(body.name || "").trim() || email.split("@")[0] }, origin })
    : await neonAuth(cfg, "/sign-in/email", { body: { email, password }, origin });
  if (first.status !== 200 || !first.cookie) {
    const message = first.json?.message || first.json?.code || `Neon Auth answered ${first.status}`;
    return send(res, first.status === 200 ? 502 : first.status, { error: message }), true;
  }
  const tok = await neonAuth(cfg, "/token", { cookie: first.cookie, origin });
  if (tok.status !== 200 || !tok.json?.token) return send(res, 502, { error: "Neon Auth gave no token." }), true;

  let payload;
  try { payload = await verifyJwt(cfg, tok.json.token); } catch (e) { return send(res, 401, { error: `Token rejected: ${e.message}` }), true; }
  let verifiedEmail = String(payload.email || "").toLowerCase();
  if (!verifiedEmail) {
    // No email claim: take it from the Neon session, for the same user id.
    const s = await neonAuth(cfg, "/get-session", { cookie: first.cookie, origin });
    if (s.json?.user?.id === payload.sub) verifiedEmail = String(s.json.user.email || "").toLowerCase();
  }
  if (!payload.sub || verifiedEmail !== email) return send(res, 401, { error: "Token does not match this account." }), true;

  const session = { email: verifiedEmail, sub: payload.sub, exp: Math.floor(Date.now() / 1000) + MAX_AGE };
  setSession(res, root, session);
  // Remember the Neon session so sign-out ends it too.
  const data = Buffer.from(JSON.stringify(session)).toString("base64url");
  neonSessions.set(`${data}.${sign(root, data)}`, first.cookie);
  return send(res, 200, { email: verifiedEmail }), true;
}
