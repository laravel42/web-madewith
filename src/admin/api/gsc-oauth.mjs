// "Connect with Google" for the Search Console page: an OAuth sign-in instead of a service
// account. The OAuth client (made once in Google Cloud), the refresh token and the chosen
// property live in ~/.config/madewith/gsc-oauth.json (mode 600, outside the repository);
// workers/utils/gsc_report.py reads the same file. Dev admin only.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import { dirname, join } from "node:path";

export const OAUTH_FILE = join(os.homedir(), ".config", "madewith", "gsc-oauth.json");
// Read-only Search Console, plus the email so the page can say which account is connected.
const SCOPES = ["https://www.googleapis.com/auth/webmasters.readonly", "openid", "email"];
const AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";

export function readOauth() {
  try {
    return JSON.parse(fs.readFileSync(OAUTH_FILE, "utf8"));
  } catch {
    return {};
  }
}

function writeOauth(data) {
  fs.mkdirSync(dirname(OAUTH_FILE), { recursive: true, mode: 0o700 });
  fs.writeFileSync(OAUTH_FILE, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.chmodSync(OAUTH_FILE, 0o600);
}

/** What the page needs to know (never the secret or the tokens). */
export function oauthStatus() {
  const o = readOauth();
  return { hasClient: !!(o.clientId && o.clientSecret), clientId: o.clientId || "", connected: !!o.refreshToken, email: o.email || "", site: o.site || "", connectedAt: o.connectedAt || "" };
}

/** The address Google sends the browser back to; it must be listed on the OAuth client. */
export const redirectUri = (origin) => `${origin}/admin/search-console/callback/`;

export function saveClient(clientId, clientSecret) {
  const id = String(clientId || "").trim(), secret = String(clientSecret || "").trim();
  if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(id)) throw new Error("The client ID ends in .apps.googleusercontent.com");
  if (secret.length < 10) throw new Error("Paste the client secret too");
  const o = readOauth();
  // A different client cannot use the old client's tokens.
  writeOauth(o.clientId === id ? { ...o, clientSecret: secret } : { clientId: id, clientSecret: secret });
}

/** The Google sign-in address; the random state is checked when Google sends the browser back. */
export function authUrl(origin) {
  const o = readOauth();
  if (!o.clientId) throw new Error("Save the OAuth client first");
  const state = randomBytes(16).toString("hex");
  writeOauth({ ...o, state, stateAt: Date.now(), origin });
  const p = new URLSearchParams({
    client_id: o.clientId, redirect_uri: redirectUri(origin), response_type: "code", scope: SCOPES.join(" "),
    access_type: "offline", prompt: "consent", include_granted_scopes: "true", state,
  });
  return `${AUTH}?${p}`;
}

async function tokenCall(params) {
  const res = await fetch(TOKEN, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error_description || body.error || `Google HTTP ${res.status}`);
  return body;
}

/** Google's redirect back: check the state, trade the code for tokens, keep the refresh token. */
export async function finishSignIn(code, state) {
  const o = readOauth();
  if (!o.state || state !== o.state || Date.now() - (o.stateAt || 0) > 15 * 60_000) throw new Error("This sign-in link is old or was not started here. Press Connect with Google again.");
  const t = await tokenCall({ code, client_id: o.clientId, client_secret: o.clientSecret, redirect_uri: redirectUri(o.origin), grant_type: "authorization_code" });
  if (!t.refresh_token) throw new Error("Google sent no refresh token. Remove the app's access at myaccount.google.com/permissions and connect again.");
  if (!String(t.scope || "").includes("webmasters")) throw new Error("Search Console access was not granted. Connect again and tick the Search Console box.");
  let email = "";
  try {
    email = JSON.parse(Buffer.from(String(t.id_token || "").split(".")[1] || "", "base64url").toString()).email || "";
  } catch { /* no id token */ }
  const { state: _s, stateAt: _a, ...rest } = o;
  writeOauth({ ...rest, refreshToken: t.refresh_token, email, connectedAt: new Date().toISOString() });
}

export async function accessToken() {
  const o = readOauth();
  if (!o.refreshToken) throw new Error("Not connected to Google");
  try {
    return (await tokenCall({ client_id: o.clientId, client_secret: o.clientSecret, refresh_token: o.refreshToken, grant_type: "refresh_token" })).access_token;
  } catch (err) {
    if (/invalid_grant|expired|revoked/i.test(err.message)) throw new Error("Google ended the sign-in (expired or revoked). Press Connect with Google again.");
    throw err;
  }
}

/** The Search Console properties the signed-in account can read. */
export async function listSites() {
  const res = await fetch("https://www.googleapis.com/webmasters/v3/sites", { headers: { Authorization: `Bearer ${await accessToken()}` } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error?.message || `Search Console HTTP ${res.status}`);
  return (body.siteEntry || []).filter((s) => s.permissionLevel !== "siteUnverifiedUser")
    .map((s) => ({ site: s.siteUrl, permission: s.permissionLevel }))
    .sort((a, b) => a.site.localeCompare(b.site));
}

export function saveSite(site) {
  const o = readOauth();
  if (!o.refreshToken) throw new Error("Not connected to Google");
  if (!/^(sc-domain:[a-z0-9.-]+|https?:\/\/\S+)$/.test(String(site || ""))) throw new Error("Pick a property");
  writeOauth({ ...o, site });
}

/** Sign out: revoke the token at Google and forget it (the OAuth client and the property stay, to reconnect in one click). */
export async function disconnect() {
  const o = readOauth();
  if (o.refreshToken) await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(o.refreshToken)}`, { method: "POST" }).catch(() => {});
  const { refreshToken: _r, email: _e, connectedAt: _c, ...rest } = o;
  writeOauth(rest);
}
