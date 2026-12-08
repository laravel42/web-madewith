// Neon Function "newsletter": stores a newsletter signup from the site, for the whole
// network or one gallery. Same contract as the API server's POST /api/newsletter
// (server/src/newsletter.ts), whose validation it reuses: 201 {ok, status: "subscribed"}
// for a new address, 200 for "already_subscribed" or "reactivated".
// Reached through CloudFront with the origin secret (functions/forms.ts).
import { validateNewsletter } from "../server/src/newsletter";
import { cap, capture, json, pool, rateLimited, readForm } from "./forms";

export default {
  async fetch(request: Request): Promise<Response> {
    const form = await readForm(request);
    if ("response" in form) return form.response;
    // A per-visitor daily cap, counted before validation so junk posts count too.
    if (await rateLimited(request, "newsletter", 10)) return json({ error: "rate limit — try again tomorrow" }, 429);

    const v = validateNewsletter(form.body);
    if (!v.ok) return json({ error: v.error }, 400);

    const { email, scope, slug } = v.value;
    // One statement, so two quick posts can't race: insert, or reactivate an
    // unsubscribed address; an active one is left as it is. xmax = 0 marks an insert.
    const { rows } = await pool.query<{ inserted: boolean; was_active: boolean | null }>(
      `WITH prev AS (SELECT status FROM newsletter_subscribers WHERE email = $1 AND scope = $2 AND slug = $3)
       INSERT INTO newsletter_subscribers (email, scope, slug, status, created_at)
       VALUES ($1, $2, $3, 'active', $4)
       ON CONFLICT (email, scope, slug) DO UPDATE
         SET status = 'active', unsubscribed_at = NULL,
             created_at = CASE WHEN newsletter_subscribers.status = 'active' THEN newsletter_subscribers.created_at ELSE EXCLUDED.created_at END
       RETURNING (xmax = 0) AS inserted, (SELECT status = 'active' FROM prev) AS was_active`,
      [email, scope, slug, new Date().toISOString()],
    );
    const r = rows[0];
    const status = r.inserted ? "subscribed" : r.was_active ? "already_subscribed" : "reactivated";

    capture("newsletter_subscription_recorded", cap(form.body.distinct_id, 200) || email, {
      email, scope, slug: slug || null, subscription_status: status, $set: { email },
    });
    return json({ ok: true, status }, status === "subscribed" ? 201 : 200);
  },
};
