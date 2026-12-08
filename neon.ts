import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  // Declare your Neon services here
  auth: true,
  aiGateway: true,
  functions: {
    // Catalog totals for a signed-in Neon Auth user (functions/catalog.ts).
    catalog: { name: "Catalog stats", source: "./functions/catalog.ts" },
    // The site's public forms, reached through CloudFront with an origin secret
    // (functions/forms.ts). Tables: submissions, newsletter_subscribers, form_rate_limits.
    submissions: { name: "Project submissions", source: "./functions/submissions.ts", env: formsEnv() },
    newsletter: { name: "Newsletter signups", source: "./functions/newsletter.ts", env: formsEnv() },
  },
  // Branch policy: per-branch tuning
  branch: (branch) => {
    if (branch.isDefault) {
      // Default branch: no overrides, uses project defaults
      return {};
    }
    if (!branch.exists) {
      // New non-default branches: auto-expire
      // Run `neon checkout <name>` to create a new branch with these settings
      return { ttl: "7d" };
    }
    // Existing branch: no changes
    return {};
  },
});

// Env for the form Functions, read from the file passed to `neon deploy --env .env`.
// PostHog mirroring is optional: without a token the records are only stored.
function formsEnv() {
  return {
    FORMS_ORIGIN_SECRET: { value: process.env.FORMS_ORIGIN_SECRET, required: true },
    POSTHOG_PROJECT_TOKEN: { value: process.env.POSTHOG_PROJECT_TOKEN || process.env.PUBLIC_POSTHOG_PROJECT_TOKEN, required: false },
    POSTHOG_HOST: { value: process.env.POSTHOG_HOST || process.env.PUBLIC_POSTHOG_HOST, required: false },
  } as const;
}
