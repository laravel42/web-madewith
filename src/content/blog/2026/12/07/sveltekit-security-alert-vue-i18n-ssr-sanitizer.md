---
title: "SvelteKit Security Alert: Vue I18n SSR Sanitizer Vulnerability (CVE-2026-144406)"
description: "A medium-severity flaw in Vue I18n’s escapeParameter sanitizer can lead to cross-site scripting when used in SvelteKit server-side rendering."
excerpt: "Medium severity vulnerability in Vue I18n’s escapeParameter sanitizer can enable XSS when used with SvelteKit SSR. Read the full briefing to understand the impact, affected versions and recommended actions."
slug: "sveltekit-security-alert-vue-i18n-ssr-sanitizer"
date: "2026-12-07"
updated: "2026-12-07"
author: "MWW Editorial Team"
category: "Security Alert"
primaryTechnology: "SvelteKit"
searchIntent: "security"
primaryKeyphrase: "SvelteKit security alert"
secondaryKeyphrases:
  - "Vue I18n sanitization flaw"
  - "CVE‑2026‑144406"
  - "SSR XSS"
  - "escapeParameter"
  - "vue-i18n vulnerability"
tags:
  - "SvelteKit"
  - "Frameworks"
  - "Security Alert"
  - "GitHub"
  - "Open Source"
  - "CVE-2026-144406"
canonical: "https://madewithwhat.net/blog/sveltekit-security-alert-vue-i18n-ssr-sanitizer/"
image: "/assets/2026/12/07/security-alert-sveltekit-3-cover.jpg"
openGraph:
  title: "SvelteKit Security Alert: Vue I18n SSR Sanitizer Vulnerability (CVE-2026-144406)"
  description: "A medium-severity flaw in Vue I18n’s escapeParameter sanitizer can lead to cross-site scripting when used in SvelteKit server-side rendering."
  image: "/assets/2026/12/07/security-alert-sveltekit-3-cover.jpg"
  type: article
jsonLd: "[{\"@context\":\"https://schema.org\",\"@type\":\"TechArticle\",\"headline\":\"SvelteKit Security Alert: Vue I18n SSR Sanitizer Vulnerability (CVE-2026-144406)\",\"description\":\"A medium-severity flaw in Vue I18n’s escapeParameter sanitizer can lead to cross-site scripting when used in SvelteKit server-side rendering.\",\"datePublished\":\"2026-12-07\",\"dateModified\":\"2026-12-07\",\"author\":{\"@type\":\"Organization\",\"name\":\"MWW Editorial Team\"},\"publisher\":{\"@type\":\"Organization\",\"name\":\"MadeWithWhat\"},\"mainEntityOfPage\":\"https://madewithwhat.net/blog/sveltekit-security-alert-vue-i18n-ssr-sanitizer/\",\"image\":\"https://madewithwhat.net/assets/2026/12/07/security-alert-sveltekit-3-cover.jpg\",\"keywords\":[\"SvelteKit\",\"Frameworks\",\"Security Alert\",\"GitHub\",\"Open Source\",\"CVE-2026-144406\"],\"about\":[{\"@type\":\"Thing\",\"name\":\"SvelteKit\"}]},{\"@context\":\"https://schema.org\",\"@type\":\"FAQPage\",\"mainEntityOfPage\":\"https://madewithwhat.net/blog/sveltekit-security-alert-vue-i18n-ssr-sanitizer/\",\"mainEntity\":[{\"@type\":\"Question\",\"name\":\"What is the difference between Vue I18n v9 and v11?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"Vue I18n v11 introduced a comprehensive rewrite of its sanitization logic, fixing multiple edge cases that allowed unclosed tags to persist across translations. The vulnerability in question was present only in v9.\"}},{\"@type\":\"Question\",\"name\":\"Does this affect client-side rendering?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"No. The flaw manifests only when translations are rendered server-side with `v-html` and `escapeParameter: true`.\"}},{\"@type\":\"Question\",\"name\":\"How can I verify my project is safe after upgrading?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"Run a unit test that renders a translation containing an intentional `<script>` tag and ensure it is not executed or parsed as SVG.\"}},{\"@type\":\"Question\",\"name\":\"Are there any workarounds if I cannot upgrade now?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"Yes: disable `escapeParameter`, avoid rendering translations with raw HTML, and sanitize input translations before storage.\"}},{\"@type\":\"Question\",\"name\":\"Where can I find the patched version of vue-i18n?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"The patch is available in releases 11.4.22 and 12.0.0-alpha.13 on npm. Check <https://www.npmjs.com/package/vue-i18n> for the latest stable release.\"}}]}]"
---
![descriptive alt text](/assets/2026/12/07/security-alert-sveltekit-3-cover.jpg)

## Table of contents

- [Executive answer](#executive-answer)
- [1. Facts vs Advisory](#1-facts-vs-advisory)
- [2. Dependency-chain relevance](#2-dependency-chain-relevance)
- [3. Impact analysis](#3-impact-analysis)
- [4. Verification commands (generic, safe examples)](#4-verification-commands-generic-safe-examples)
- [5. Mitigation strategy](#5-mitigation-strategy)
- [6. Incident-response checklist](#6-incident-response-checklist)
- [7. Evidence, assumptions, and limitations](#7-evidence-assumptions-and-limitations)
- [8. Data visualisation](#8-data-visualisation)
- [9. Mermaid dependency graph](#9-mermaid-dependency-graph)
- [10. Decision checklist for maintainers](#10-decision-checklist-for-maintainers)
- [FAQ](#faq)
- [Sources](#sources)

## Executive answer
SvelteKit developers using Vue I18n for server-side rendering (SSR) must be aware that the `escapeParameter` sanitizer in Vue I18n 9.14.5 contains a flaw that can allow attackers to inject malicious scripts via translations rendered with `v-html`. The vulnerability is medium severity and does not affect SvelteKit itself, but any project that enables `escapeParameter: true` and renders translated HTML on the server is potentially exposed.

The fix resides in Vue I18n 11.4.22/12.0.0-alpha.13; upgrading to these or newer releases removes the flaw. In the meantime, restrict translations to well-formed markup, avoid untrusted translation sources, and prefer component interpolation over raw HTML rendering on the server.

## 1. Facts vs Advisory
- **Advisory ID**: GHSA-786j-gfwp-vhm5 (CVE-2026-144406)
- **Affected package**: `vue-i18n` version **9.14.5**
- **Severity**: Medium
- **Published**: 2026-12-04
- **Patch status**: No patched versions listed; mitigation requires upgrade to >=11.4.22 or 12.0.0-alpha.13.

> [!NOTE]
> The advisory explicitly names `vue-i18n` as vulnerable; SvelteKit itself is not flagged, but it can be indirectly affected through its use of Vue I18n in SSR contexts.

## 2. Dependency-chain relevance
| Layer | Technology | Relation to vulnerability |
|-------|------------|---------------------------|
| 1 | **SvelteKit** | Uses `@sveltejs/kit` which may integrate Vue components that rely on `vue-i18n`. |
| 2 | **Vue I18n** | Directly vulnerable in v9.14.5 when `escapeParameter: true`. |
| 3 | **Vite** | Builds SvelteKit projects; not directly affected but may expose the issue during SSR build.

> [!TIP]
> If your SvelteKit project does not use Vue or Vue I18n, this advisory is unlikely to impact you.

## 3. Impact analysis
- **Condition**: Server-side rendering of translations rendered as raw HTML (`v-html`), with `escapeParameter: true`. 
- **Attack vector**: An attacker who can modify translation strings (e.g., crowdsourced or stored translations) injects an element that leaves the parser in a non-closed state, causing subsequent inline scripts to be interpreted as SVG scripts. The script content is then executed in the application’s origin.
- **Outcome**: Cross-site scripting (XSS) with full access to page context.

> [!WARNING]
> Rendering translations only on the client side (`<i18n-t>` or component interpolation) is not affected by this flaw.

## 4. Verification commands (generic, safe examples)
```bash
# List installed vue-i18n version
npm list vue-i18n --depth=0
```
```bash
# Check if escapeParameter is enabled in your config
grep -R "escapeParameter" src/**/*.js | head
```
> [!NOTE]
> These commands are examples; adapt paths to your project structure.

## 5. Mitigation strategy
| Step | Action | Rationale |
|------|--------|-----------|
| 1 | Upgrade `vue-i18n` to >=11.4.22 or 12.0.0-alpha.13 | Fixes sanitizer logic, closing unclosed tags correctly |
| 2 | Disable `escapeParameter: true` if you cannot upgrade immediately | Prevents the sanitizer from processing potentially unsafe translations |
| 3 | Validate and sanitize all translation strings before storage | Removes malicious markup at source |
| 4 | Prefer component interpolation (`<i18n-t>`) over raw HTML rendering on SSR | Avoids `v-html` pitfalls entirely |

## 6. Incident-response checklist
- [ ] Audit current `vue-i18n` version.
- [ ] Search for `escapeParameter: true` in configuration files.
- [ ] Verify that translations are sanitized or escaped appropriately.
- [ ] Test a minimal SSR render to confirm no XSS payload is executed.
- [ ] Apply the latest patch release.
- [ ] Deploy updated code with monitoring for anomalous script execution.

## 7. Evidence, assumptions, and limitations
The advisory lists only version `=9.14.5` as vulnerable; earlier major versions (v9 and v10) are unsupported and not fixed. The advisory does not claim a broader impact on SvelteKit itself. Our assessment assumes that projects using Vue I18n in SSR contexts are the primary risk vector.

## 8. Data visualisation
![descriptive alt text](/assets/2026/12/07/security-alert-sveltekit-3-data.jpg)

## 9. Mermaid dependency graph
```mermaid
graph LR
    S[SvelteKit]
    V[Vue I18n v9.14.5]
    R[Render as v-html with escapeParameter]
    X[XSS]
    S -->|uses| V
    V -->|renders via| R
    R -->|possible attack vector| X
```

## 10. Decision checklist for maintainers
- **Do you use Vue I18n in SSR?**
  - If yes, proceed to step 1.
  - If no, monitor advisory updates but no immediate action needed.
- **Can you upgrade immediately?**
  - Yes: bump to >=11.4.22.
  - No: disable `escapeParameter` and enforce strict translation validation.

## FAQ
### What is the difference between Vue I18n v9 and v11?
Vue I18n v11 introduced a comprehensive rewrite of its sanitization logic, fixing multiple edge cases that allowed unclosed tags to persist across translations. The vulnerability in question was present only in v9.

### Does this affect client-side rendering?
No. The flaw manifests only when translations are rendered server-side with `v-html` and `escapeParameter: true`.

### How can I verify my project is safe after upgrading?
Run a unit test that renders a translation containing an intentional `<script>` tag and ensure it is not executed or parsed as SVG.

### Are there any workarounds if I cannot upgrade now?
Yes: disable `escapeParameter`, avoid rendering translations with raw HTML, and sanitize input translations before storage.

### Where can I find the patched version of vue-i18n?
The patch is available in releases 11.4.22 and 12.0.0-alpha.13 on npm. Check <https://www.npmjs.com/package/vue-i18n> for the latest stable release.

## Sources
- [SvelteKit canonical repository](https://github.com/sveltejs/kit)
- [SvelteKit latest GitHub release](https://github.com/sveltejs/kit/releases/tag/%40sveltejs/kit%403.5.1)
- [GitHub Security Advisory GHSA-786j-gfwp-vhm5](https://github.com/advisories/GHSA-786j-gfwp-vhm5)
