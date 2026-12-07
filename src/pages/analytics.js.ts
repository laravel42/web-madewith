// Built to dist/analytics.js; see src/lib/analytics-script.ts.
import { analyticsScript } from "../lib/analytics-script";

export const prerender = true;

export function GET() {
  const apiKey = import.meta.env.PUBLIC_POSTHOG_PROJECT_TOKEN;
  const apiHost = import.meta.env.PUBLIC_POSTHOG_HOST || "https://t.madewithwhat.net";
  return new Response(analyticsScript(apiKey, apiHost), {
    headers: { "Content-Type": "text/javascript; charset=utf-8" },
  });
}
