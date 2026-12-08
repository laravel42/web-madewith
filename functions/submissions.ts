// Neon Function "submissions": stores a project submitted on the site as pending,
// for moderation in the admin. Same contract as the API server's POST /api/submit
// (server/src/submit.ts), whose validation it reuses: 201 {ok, id, status: "pending"}.
// Reached through CloudFront with the origin secret (functions/forms.ts).
import { validateSubmission } from "../server/src/submit";
import { cap, capture, json, pool, rateLimited, readForm } from "./forms";

export default {
  async fetch(request: Request): Promise<Response> {
    const form = await readForm(request);
    if ("response" in form) return form.response;
    // A per-visitor daily cap, counted before validation so junk posts count too.
    if (await rateLimited(request, "submit", 20)) return json({ error: "rate limit — try again tomorrow" }, 429);

    const v = validateSubmission(form.body);
    if (!v.ok) return json({ error: v.error }, 400);

    const s = v.value;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO submissions (slug, repo_url, name, description, category, demo_url, status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7) RETURNING id`,
      [s.slug, s.repo_url, s.name, s.description, s.category, s.demo_url, new Date().toISOString()],
    );
    const id = Number(rows[0].id);

    capture("project_submission_recorded", cap(form.body.distinct_id, 200) || `submission:${id}`, {
      submission_id: id, ...s, submission_status: "pending",
    });
    return json({ ok: true, id, status: "pending" }, 201);
  },
};
