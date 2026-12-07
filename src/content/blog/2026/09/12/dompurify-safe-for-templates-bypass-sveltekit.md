---
title: "DOMPurify SAFE_FOR_TEMPLATES Bypass Exploits SvelteKit Template Engines"
description: "A medium‑severity DOMPurify flaw (CVE‑2026‑140391) lets attackers inject JavaScript into Vue 3 and AngularJS when using SvelteKit’s template sanitization. This briefing."
excerpt: "DOMPurify’s SAFE_FOR_TEMPLATES option can be subverted in SvelteKit projects that use Vue 3 or AngularJS to compile injected DOM. The flaw permits XSS by re‑parsing sanitized output."
slug: "dompurify-safe-for-templates-bypass-sveltekit"
date: "2026-09-12"
updated: "2026-09-12"
author: "MWW Editorial Team"
category: "Security Alert"
primaryTechnology: "SvelteKit"
searchIntent: "security"
primaryKeyphrase: "dompurify safe_for_templates bypass"
secondaryKeyphrases:
  - "sveltekit template engine security"
  - "vue 3 xss vulnerability"
  - "angularjs client-side injection"
  - "cve-2026-140391 mitigation"
tags:
  - "SvelteKit"
  - "Frameworks"
  - "Security Alert"
  - "GitHub"
  - "Open Source"
  - "CVE-2026-140391"
canonical: "https://madewithwhat.net/blog/dompurify-safe-for-templates-bypass-sveltekit"
image: "/assets/2026/09/12/security-alert-sveltekit-3-cover.jpg"
openGraph:
  title: "DOMPurify SAFE_FOR_TEMPLATES Bypass Exploits SvelteKit Template Engines"
  description: "A medium‑severity DOMPurify flaw (CVE‑2026‑140391) lets attackers inject JavaScript into Vue 3 and AngularJS when using SvelteKit’s template sanitization. This briefing."
  image: "/assets/2026/09/12/security-alert-sveltekit-3-cover.jpg"
  type: article
jsonLd: "[{\"@context\":\"https://schema.org\",\"@type\":\"TechArticle\",\"headline\":\"DOMPurify SAFE_FOR_TEMPLATES Bypass Exploits SvelteKit Template Engines\",\"description\":\"A medium‑severity DOMPurify flaw (CVE‑2026‑140391) lets attackers inject JavaScript into Vue 3 and AngularJS when using SvelteKit’s template sanitization. This briefing.\",\"datePublished\":\"2026-09-12\",\"dateModified\":\"2026-09-12\",\"author\":{\"@type\":\"Organization\",\"name\":\"MWW Editorial Team\"},\"publisher\":{\"@type\":\"Organization\",\"name\":\"MadeWithWhat\"},\"mainEntityOfPage\":\"https://madewithwhat.net/blog/dompurify-safe-for-templates-bypass-sveltekit\",\"image\":\"https://madewithwhat.net/assets/2026/09/12/security-alert-sveltekit-3-cover.jpg\",\"keywords\":[\"SvelteKit\",\"Frameworks\",\"Security Alert\",\"GitHub\",\"Open Source\",\"CVE-2026-140391\"],\"about\":[{\"@type\":\"Thing\",\"name\":\"SvelteKit\"}]},{\"@context\":\"https://schema.org\",\"@type\":\"FAQPage\",\"mainEntityOfPage\":\"https://madewithwhat.net/blog/dompurify-safe-for-templates-bypass-sveltekit\",\"mainEntity\":[{\"@type\":\"Question\",\"name\":\"1. Does this affect server‑side rendering in SvelteKit?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"No. The flaw requires client‑side re‑parsing of sanitized output by a template engine.\"}},{\"@type\":\"Question\",\"name\":\"2. Can I disable `SAFE_FOR_TEMPLATES` instead of upgrading?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"Disabling the option removes the protection that the vulnerability exploits, but it also eliminates the intended safety net against accidental template injection. It is not recommended unless you have an alternative sanitization strategy.\"}},{\"@type\":\"Question\",\"name\":\"3. What if my project uses a different templating engine like Handlebars?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"The advisory specifically mentions Vue 3 and AngularJS. Other mustache‑style engines that compile existing DOM may be affected; test your stack accordingly.\"}},{\"@type\":\"Question\",\"name\":\"4. How do I know if my dependency graph includes `dompurify`?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"Run `npm ls dompurify` or inspect your lockfile for the package name.\"}},{\"@type\":\"Question\",\"name\":\"5. Is there a quick patch other than upgrading?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"A temporary mitigator is to re‑parse and scrub the sanitized string before inserting it into the DOM, but this adds overhead and complexity. The safest fix remains updating to ≥ 3.4.18.\"}},{\"@type\":\"Question\",\"name\":\"6. Will future SvelteKit releases include a bundled safe sanitization layer?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"No change has been announced in the repository; maintainers rely on third‑party libraries for HTML sanitization.\"}},{\"@type\":\"Question\",\"name\":\"7. Does this vulnerability affect TypeScript usage of DOMPurify?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"The issue is independent of language bindings; any JavaScript or TypeScript code that calls `DOMPurify.sanitize` with `SAFE_FOR_TEMPLATES: true` is susceptible.\"}}]}]"
---
# ![descriptive alt text](/assets/2026/09/12/security-alert-sveltekit-3-cover.jpg)

> [!NOTE]
> Repository signals for SvelteKit were collected at generation time and should be re-checked before production decisions.

## Table of contents

- [Executive answer](#executive-answer)
- [What was discovered?](#what-was-discovered)
- [Is SvelteKit directly affected?](#is-sveltekit-directly-affected)
- [Dependency‑chain relevance](#dependency-chain-relevance)
- [Verification (generic example)](#verification-generic-example)
- [Incident‑response checklist](#incident-response-checklist)
- [Decision checklist](#decision-checklist)
- [Visual insight into the attack flow](#visual-insight-into-the-attack-flow)
- [Evidence, assumptions, and limitations](#evidence-assumptions-and-limitations)
- [Sources](#sources)
- [FAQ](#faq)

## Executive answer
The DOMPurify library (npm package `dompurify`) contains a medium‑severity flaw (CVE‑2026‑140391) that allows an attacker to inject arbitrary JavaScript when the sanitizer is configured with `SAFE_FOR_TEMPLATES: true`. The issue surfaces in SvelteKit applications that place sanitized HTML into the DOM and subsequently let a client‑side template engine such as Vue 3 or AngularJS compile that markup. Because DOMPurify does not account for re‑parsing of its output, the returned string can be parsed again to reconstruct a live `{{…}}` expression.

SvelteKit itself is **not** directly vulnerable unless it uses the affected sanitization path. Projects using Vue 3 or AngularJS with client‑side template compilation and that set `SAFE_FOR_TEMPLATES: true` must upgrade DOMPurify to 3.4.18 or later, or implement a custom post‑processing step that re‑scrubs parsed text nodes.

---

## What was discovered?
| Item | Detail |
|------|--------|
| Vulnerability | DOMPurify < 3.4.18 fails to scrub template expressions when sanitized output is reparsed by a template engine (Vue 3, AngularJS). |
| Trigger | `SAFE_FOR_TEMPLATES: true` + attacker‑controlled markup injected into `innerHTML`. |
| Impact | Cross‑site scripting (XSS) that executes in the context of any user who views the rendered page. |
| Affected ecosystems | npm package `dompurify`; any SvelteKit project using it for client‑side sanitization with Vue 3 or AngularJS. |
| Fixed versions | 3.4.18 and later. |

---

## Is SvelteKit directly affected?
**No.** The core framework does not embed DOMPurify in a way that exposes this flaw by itself. However, many SvelteKit projects rely on `dompurify` for comment sanitization or rich‑text rendering and then render the result with Vue 3 or AngularJS. Those combinations are impacted.

> [!NOTE]
> If your SvelteKit app does not use a client‑side template engine that compiles existing DOM, you can ignore this advisory until you change that stack.

---

## Dependency‑chain relevance
SvelteKit’s dependency graph includes `dompurify` only indirectly via third‑party adapters or user code. The primary repository (`sveltejs/kit`) does not list `dompurify` as a direct dependency, but many community packages and example projects do.

| Package | Typical use in SvelteKit |
|---------|--------------------------|
| @sveltejs/adapter-node | Server‑side rendering; may include DOMPurify for API sanitization. |
| @sveltejs/adapter-static | Static site generation; user code often imports `dompurify` to clean comments. |

If your project imports `dompurify` directly, you should audit the version used.

---

## Verification (generic example)
> [!TIP]
> Use the following command to check if your application depends on an affected DOMPurify version:
>
> ```bash
> npm list dompurify 2>/dev/null | grep -E "<3\.4\.18"
> ```
>
> If any line is printed, upgrade.

---

## Incident‑response checklist
| Step | Action |
|------|--------|
| 1 | Identify all SvelteKit projects that import `dompurify`. |
| 2 | Verify the configured value of `SAFE_FOR_TEMPLATES` (search for `{ SAFE_FOR_TEMPLATES: true }`). |
| 3 | Run the verification command above; if `<3.4.18`, plan an upgrade. |
| 4 | Update to ≥ 3.4.18 (`npm i dompurify@latest`). |
| 5 | Re‑run your test suite, especially any XSS or template rendering tests. |
| 6 | If you cannot immediately upgrade, add a post‑processing layer that re‑scrubs the DOM after `innerHTML` assignment: parse the string with `DOMParser`, walk text nodes, and remove any `{{…}}` patterns. |
| 7 | Deploy changes to staging, monitor for unexpected script execution. |
| 8 | Update documentation to note the requirement of safe configuration. |

---

## Decision checklist
- **Does your SvelteKit app use Vue 3 or AngularJS to compile injected DOM?**
  - *Yes*: Upgrade DOMPurify.
  - *No*: Monitor for future advisories; no immediate action needed.
- **Is `SAFE_FOR_TEMPLATES` set to true?**
  - *Yes*: The flaw is applicable. If you can switch to a different sanitization strategy, consider it.
  - *No*: The specific bypass does not apply, but keep the library updated for other vulnerabilities.

---

## Visual insight into the attack flow
![descriptive alt text](/assets/2026/09/12/security-alert-sveltekit-3-data.jpg)

```mermaid
sequenceDiagram
    participant U as Attacker
    participant S as Sanitizer (DOMPurify)
    participant V as Vue Engine
    participant P as Page DOM

    U->>S: Inject malicious markup with nested <form>
    S-->>S: Strip template expressions per node and final string
    S-->>V: Return sanitized string
    V->>P: Parse returned string into DOM
    V->>P: Compile {{…}} expression as JS
    P-->>U: Execute arbitrary code in page context
```

---

## Evidence, assumptions, and limitations
- **Evidence** comes from the GitHub Security Advisory GHSA‑qm7q‑q8h9‑jg8q and the CVE record CVE‑2026‑140391. The advisory includes proof‑of‑concept code that demonstrates the vulnerability in Vue 3.5.45 and AngularJS 1.8.3.
- **Assumptions**: The application uses `SAFE_FOR_TEMPLATES: true` and places sanitized output into an HTML sink (`innerHTML`). It also relies on a client‑side template engine that compiles existing DOM (Vue 3, AngularJS). 
- **Limitations**: The advisory does not cover server‑side rendering or static site generation where the sanitized string is never re‑parsed by a template engine. Projects using other templating libraries may be unaffected unless they follow a similar compile‑on‑DOM pattern.

---

## Sources
- [SvelteKit canonical repository](https://github.com/sveltejs/kit)
- [SvelteKit latest GitHub release](https://github.com/sveltejs/kit/releases/tag/%40sveltejs/adapter-node%406.0.6)
- [GitHub Security Advisory GHSA‑qm7q‑q8h9‑jg8q](https://github.com/advisories/GHSA-qm7q-q8h9-jg8q)

---

## FAQ
### 1. Does this affect server‑side rendering in SvelteKit?
No. The flaw requires client‑side re‑parsing of sanitized output by a template engine.

### 2. Can I disable `SAFE_FOR_TEMPLATES` instead of upgrading?
Disabling the option removes the protection that the vulnerability exploits, but it also eliminates the intended safety net against accidental template injection. It is not recommended unless you have an alternative sanitization strategy.

### 3. What if my project uses a different templating engine like Handlebars?
The advisory specifically mentions Vue 3 and AngularJS. Other mustache‑style engines that compile existing DOM may be affected; test your stack accordingly.

### 4. How do I know if my dependency graph includes `dompurify`?
Run `npm ls dompurify` or inspect your lockfile for the package name.

### 5. Is there a quick patch other than upgrading?
A temporary mitigator is to re‑parse and scrub the sanitized string before inserting it into the DOM, but this adds overhead and complexity. The safest fix remains updating to ≥ 3.4.18.

### 6. Will future SvelteKit releases include a bundled safe sanitization layer?
No change has been announced in the repository; maintainers rely on third‑party libraries for HTML sanitization.

### 7. Does this vulnerability affect TypeScript usage of DOMPurify?
The issue is independent of language bindings; any JavaScript or TypeScript code that calls `DOMPurify.sanitize` with `SAFE_FOR_TEMPLATES: true` is susceptible.
