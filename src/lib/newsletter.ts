import { posthogDistinctId, publicApiBase } from "./public-api";

export type NewsletterScope = "network" | "domain";

export interface NewsletterSubscribeInput {
  email: string;
  scope?: NewsletterScope;
  slug?: string;
}

export interface NewsletterSubscribeResult {
  ok: true;
  status: "subscribed" | "already_subscribed" | "reactivated";
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Newsletter signup: stored by the newsletter Neon Function (functions/newsletter.ts,
 * reached at /api/newsletter through CloudFront), which records the subscriber in
 * Postgres and sends the `newsletter_subscription_recorded` PostHog event the
 * `newsletter_subscriptions` view is built from, on the visitor's PostHog person
 * (distinct_id). If the API can't be reached, the signup falls back to that same
 * event sent from the browser, so it is not lost.
 */
export async function subscribeNewsletter(input: NewsletterSubscribeInput): Promise<NewsletterSubscribeResult> {
  const email = input.email.trim().toLowerCase();
  if (!email || !EMAIL_RE.test(email)) throw new Error("Enter a valid email address.");

  const slug = input.slug?.trim().toLowerCase() ?? "";
  const scope: NewsletterScope = slug ? "domain" : (input.scope ?? "network");

  let res: Response | null = null;
  try {
    const distinctId = posthogDistinctId();
    res = await fetch(`${publicApiBase()}/api/newsletter`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, scope, slug, ...(distinctId ? { distinct_id: distinctId } : {}) }),
    });
  } catch {
    res = null; // offline or blocked: fall back below
  }
  if (res && res.status < 500) {
    const data = (await res.json().catch(() => ({}))) as { error?: string; status?: NewsletterSubscribeResult["status"] };
    if (!res.ok) throw new Error(data.error === "invalid email" ? "Enter a valid email address." : data.error || `Subscription failed (${res.status})`);
    return { ok: true, status: data.status ?? "subscribed" };
  }
  return captureInBrowser(email, scope, slug);
}

function captureInBrowser(email: string, scope: NewsletterScope, slug: string): NewsletterSubscribeResult {
  const posthog = (globalThis as { posthog?: { capture?: (event: string, properties?: Record<string, unknown>) => unknown } }).posthog;
  if (typeof posthog?.capture !== "function") {
    // No PostHog snippet on the page (missing token or blocked before the stub
    // ran) — fail visibly rather than pretending the signup was stored.
    throw new Error("Subscriptions are unavailable right now — please try again later.");
  }
  posthog.capture("newsletter_subscription_recorded", {
    email,
    scope,
    slug: slug || null,
    subscription_status: "subscribed",
    $set: { email },
  });
  return { ok: true, status: "subscribed" };
}

export function isDefaultSubscribeHref(href: string): boolean {
  const normalized = href.replace(/\/+$/, "") || "/";
  return normalized === "/newsletter";
}

/** Status copy for inline banners after a successful subscribe. */
export function newsletterSuccessMessage(status: NewsletterSubscribeResult["status"]): string {
  if (status === "already_subscribed") return "You're already on the list.";
  if (status === "reactivated") return "Welcome back — you're subscribed again.";
  return "You're subscribed. Thanks!";
}
