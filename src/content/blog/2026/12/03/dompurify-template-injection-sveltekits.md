---
title: "DOMPurify Template Injection Vulnerability – Implications for SvelteKit Projects"
description: "A high-severity DOMPurify flaw (CVE-2026-144292) allows template injection when SAFE_FOR_TEMPLATES is enabled. This briefing explains the risk, dependency impact."
excerpt: "DOMPurify’s SAFE_FOR_TEMPLATES bypass exposes client-side template engines to XSS in any project that sanitizes user content. Learn what this means for SvelteKit, how to verify and remediate, and best practices for future safety."
slug: "dompurify-template-injection-sveltekits"
date: "2026-12-03"
updated: "2026-12-03"
author: "MWW Editorial Team"
category: "Security Alert"
primaryTechnology: "SvelteKit"
searchIntent: "security"
primaryKeyphrase: "DOMPurify template injection"
secondaryKeyphrases:
  - "CVE-2026-144292"
  - "SvelteKit security"
  - "client‑side XSS"
  - "SAFE_FOR_TEMPLATES vulnerability"
  - "dependency chain"
tags:
  - "SvelteKit"
  - "Frameworks"
  - "Security Alert"
  - "GitHub"
  - "Open Source"
  - "CVE-2026-144292"
canonical: "https://madewithwhat.net/blog/dompurify-template-injection-sveltekits/"
image: "/assets/2026/12/03/security-alert-sveltekit-2-cover.jpg"
openGraph:
  title: "DOMPurify Template Injection Vulnerability – Implications for SvelteKit Projects"
  description: "A high-severity DOMPurify flaw (CVE-2026-144292) allows template injection when SAFE_FOR_TEMPLATES is enabled. This briefing explains the risk, dependency impact."
  image: "/assets/2026/12/03/security-alert-sveltekit-2-cover.jpg"
  type: article
jsonLd: "[{\"@context\":\"https://schema.org\",\"@type\":\"TechArticle\",\"headline\":\"DOMPurify Template Injection Vulnerability – Implications for SvelteKit Projects\",\"description\":\"A high-severity DOMPurify flaw (CVE-2026-144292) allows template injection when SAFE_FOR_TEMPLATES is enabled. This briefing explains the risk, dependency impact.\",\"datePublished\":\"2026-12-03\",\"dateModified\":\"2026-12-03\",\"author\":{\"@type\":\"Organization\",\"name\":\"MWW Editorial Team\"},\"publisher\":{\"@type\":\"Organization\",\"name\":\"MadeWithWhat\"},\"mainEntityOfPage\":\"https://madewithwhat.net/blog/dompurify-template-injection-sveltekits/\",\"image\":\"https://madewithwhat.net/assets/2026/12/03/security-alert-sveltekit-2-cover.jpg\",\"keywords\":[\"SvelteKit\",\"Frameworks\",\"Security Alert\",\"GitHub\",\"Open Source\",\"CVE-2026-144292\"],\"about\":[{\"@type\":\"Thing\",\"name\":\"SvelteKit\"}]},{\"@context\":\"https://schema.org\",\"@type\":\"FAQPage\",\"mainEntityOfPage\":\"https://madewithwhat.net/blog/dompurify-template-injection-sveltekits/\",\"mainEntity\":[{\"@type\":\"Question\",\"name\":\"What is the difference between DOMPurify and SvelteKit?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"DOMPurify is a standalone library that sanitizes HTML strings. SvelteKit is a framework for building web applications; it may use DOMPurify if developers choose to sanitize user input before rendering.\"}},{\"@type\":\"Question\",\"name\":\"Does this affect server-side rendering in SvelteKit?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"No. The vulnerability requires client-side parsing of sanitized markup into `innerHTML`. Server-side rendering that never performs such an operation is safe.\"}},{\"@type\":\"Question\",\"name\":\"How do I know which version of DOMPurify my project uses?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"Run `npm list dompurify` (or the equivalent for your package manager). The output will show the resolved version in your dependency tree.\"}},{\"@type\":\"Question\",\"name\":\"Can I keep using `SAFE_FOR_TEMPLATES: true` after upgrading?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"Yes, but you must still guard against nested `<form>` patterns or other constructs that can re-parse into template expressions. Consider disabling the flag if it is not essential to your workflow.\"}},{\"@type\":\"Question\",\"name\":\"Will upgrading DOMPurify break my application?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"Unlikely, as 3.5.0 maintains API compatibility with earlier releases. Nonetheless, run your test suite after the upgrade to confirm no regressions.\"}}]}]"
---
![](/assets/2026/12/03/security-alert-sveltekit-2-cover.jpg)

## Table of contents

- [Executive answer](#executive-answer)
- [Context – what was disclosed?](#context-what-was-disclosed)
- [Technical overview – how the bypass works](#technical-overview-how-the-bypass-works)
- [Dependency chain relevance for SvelteKit](#dependency-chain-relevance-for-sveltekit)
- [Affected range table](#affected-range-table)
- [Mitigation – what actions to take?](#mitigation-what-actions-to-take)
- [Verification commands – generic examples](#verification-commands-generic-examples)
- [Incident-response checklist for SvelteKit teams](#incident-response-checklist-for-sveltekit-teams)
- [Decision checklist for maintainers](#decision-checklist-for-maintainers)
- [Evidence, assumptions, and limitations](#evidence-assumptions-and-limitations)
- [Sources](#sources)
- [FAQ](#faq)

## Executive answer
SvelteKit itself is not directly vulnerable to the DOMPurify template injection flaw (CVE-2026-144292). The vulnerability exists in the *DOMPurify* library, which is frequently used by SvelteKit applications to sanitize user-supplied markup before inserting it into the DOM. If a project enables `SAFE_FOR_TEMPLATES: true` and accepts untrusted content that contains nested `<form>` elements, an attacker can inject arbitrary JavaScript that executes in the context of every viewer.

Developers should audit their dependency graph for DOMPurify, upgrade to version 3.5.0 or later, and validate that any user-generated markup is either sanitized with a safe configuration or omitted from client-side rendering.

## Context – what was disclosed?
The GitHub Security Advisory GHSA-hrxw-jjj6-2g2j (published 2026-12-03) reports that DOMPurify 3.4.18 returns sanitized strings which, when re-parsed by a consumer’s `innerHTML`, reconstruct template expressions (`{{…}}`) if the original input contained a nested `<form>`. The flaw is triggered only with `SAFE_FOR_TEMPLATES: true` – an option meant to prevent template engine injection.

The advisory lists:
- Vulnerable range: **< 3.5.0**
- Patched in: **3.5.0**
- Severity: **High**
- Ecosystem: npm package *dompurify*.

No mention is made of SvelteKit or its adapters, meaning the framework itself is not a target. The risk surfaces when an application relies on DOMPurify to render user content in a template-enabled environment.

> [!NOTE]
> This advisory concerns client-side sanitization only. Server-side rendering that never injects sanitized strings into `innerHTML` remains unaffected.

## Technical overview – how the bypass works
DOMPurify’s *SAFE_FOR_TEMPLATES* flag removes literal template markers (`{{`, `}}`, `${`, `<%`, `%>`) from text nodes and serializes the DOM. The vulnerability arises because:
1. During sanitization, text node scrubbing does not consider that nested `<form>` elements collapse adjacent text when re-parsed.
2. After serialization, the output string still contains no markers, so a second pass in the consumer merges fragments into a single text node containing `{{…}}`.
3. The consumer’s parser (e.g., Vue 3 or AngularJS) treats this as an executable template expression.

The flaw is independent of any SvelteKit internals; it only depends on how user input flows through DOMPurify and then into a client-side framework that interprets templates.

## Dependency chain relevance for SvelteKit
SvelteKit projects often use the *@sveltejs/adapter-node* or other adapters, but none of these include DOMPurify in their runtime. However, developers frequently add DOMPurify manually to sanitize rich text fields (comments, profiles). The dependency graph may look like:

```mermaid
yarn
  subgraph SvelteKit
    A[Project] --> B[@sveltejs/kit]
    B --> C[@sveltejs/adapter-node]
    B --> D[DOMPurify]
  end
```

If *D* is version **< 3.5.0** and `SAFE_FOR_TEMPLATES` is enabled, the project inherits the high-severity XSS risk.

> [!WARNING]
> Even if your build pipeline uses a bundler that inlines DOMPurify, the runtime vulnerability remains because it is triggered by the consumer’s `innerHTML` handling.

## Affected range table
| Package | Vulnerable Versions | Patched Versions |
|---------|---------------------|------------------|
| dompurify | < 3.5.0 | ≥ 3.5.0 |

All projects that import DOMPurify directly or indirectly should check the resolved version in `package-lock.json`/`pnpm-lock.yaml`.

## Mitigation – what actions to take?
1. **Audit**: Search your lockfile for *dompurify* and note the exact version.
2. **Upgrade**: Run `npm i dompurify@^3.5.0` (or equivalent for Yarn/Pnpm). Verify that the lockfile reflects ≥ 3.5.0.
3. **Re-evaluate configuration**: If you rely on `SAFE_FOR_TEMPLATES`, consider disabling it unless absolutely necessary, or implement additional runtime checks to detect nested `<form>` patterns.
4. **Test**: Add a unit test that sanitizes the example payload and asserts that no executable expressions remain after insertion into a dummy DOM element.
5. **Monitor**: Subscribe to npm’s security advisories or use Snyk/Dependabot to get automated alerts for future DOMPurify changes.

> [!TIP]
> When upgrading, run `npm audit` immediately afterward; it will surface any remaining vulnerabilities in your dependency tree.

## Verification commands – generic examples
These commands are safe to run locally and illustrate how to confirm the upgrade:
```bash
# 1. Check current version
npm list dompurify

# 2. Upgrade to patched range
npm install dompurify@^3.5.0

# 3. Verify resolved version
cat package-lock.json | grep -A2 "name":\"dompurify\"
```
> [!NOTE]
> Replace `npm` with your package manager of choice; the concepts remain identical.

## Incident-response checklist for SvelteKit teams
| Step | Action | Owner |
|------|--------|-------|
| 1 | Confirm presence of DOMPurify in lockfile | DevOps |
| 2 | Upgrade to ≥ 3.5.0 and commit changes | Lead Engineer |
| 3 | Run integration tests that render user content | QA |
| 4 | Deploy to staging, monitor logs for XSS errors | Release Manager |
| 5 | Roll out to production after validation | Operations |

If an attacker has already injected malicious markup into your database, consider a one-off data sanitization pass: load all affected records, run DOMPurify ≥ 3.5.0 on the stored content, and overwrite the entries.

## Decision checklist for maintainers
- [ ] Does the project import *dompurify*?
- [ ] Is `SAFE_FOR_TEMPLATES` enabled in any runtime configuration?
- [ ] Are user-supplied fields rendered via `innerHTML` or similar methods?
- [ ] Have all relevant dependencies been updated to the patched range?
- [ ] Are automated security scans (npm audit, Snyk) configured to flag future DOMPurify updates?

If any answer is *No*, proceed with the mitigation steps above.

## Evidence, assumptions, and limitations
The advisory provides a concrete proof-of-concept demonstrating the flaw in DOMPurify 3.4.18 when used with Vue 3 or AngularJS. SvelteKit itself does not include DOMPurify by default; therefore, the primary technology is **not** directly affected unless the project imports it. The dependency chain relevance is inferred from typical SvelteKit usage patterns described in the repository README.

Limitations:
- The advisory focuses on client-side rendering; server-side rendering that never injects sanitized strings into `innerHTML` is outside its scope.
- No data on real-world exploitation of this flaw in SvelteKit projects are available as of 2026-12-04.

![SvelteKit repository evidence snapshot](/assets/2026/12/03/security-alert-sveltekit-2-data.jpg)

## Sources
1. [SvelteKit canonical repository](https://github.com/sveltejs/kit)
2. [SvelteKit latest GitHub release](https://github.com/sveltejs/kit/releases/tag/%40sveltejs/adapter-node%406.0.6)
3. [GitHub Security Advisory GHSA-hrxw-jjj6-2g2j](https://github.com/advisories/GHSA-hrxw-jjj6-2g2j)

## FAQ
### What is the difference between DOMPurify and SvelteKit?
DOMPurify is a standalone library that sanitizes HTML strings. SvelteKit is a framework for building web applications; it may use DOMPurify if developers choose to sanitize user input before rendering.

### Does this affect server-side rendering in SvelteKit?
No. The vulnerability requires client-side parsing of sanitized markup into `innerHTML`. Server-side rendering that never performs such an operation is safe.

### How do I know which version of DOMPurify my project uses?
Run `npm list dompurify` (or the equivalent for your package manager). The output will show the resolved version in your dependency tree.

### Can I keep using `SAFE_FOR_TEMPLATES: true` after upgrading?
Yes, but you must still guard against nested `<form>` patterns or other constructs that can re-parse into template expressions. Consider disabling the flag if it is not essential to your workflow.

### Will upgrading DOMPurify break my application?
Unlikely, as 3.5.0 maintains API compatibility with earlier releases. Nonetheless, run your test suite after the upgrade to confirm no regressions.
