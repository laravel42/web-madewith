---
title: "SolidJS Spring Boot Stack: A Modern Full-Stack Architecture"
description: "See how the SolidJS Spring Boot stack combines fine-grained reactivity with Spring Boot persistence, covering data flow, observability, and security."
seoTitle: "SolidJS Spring Boot Stack: Architecture and Deployment"
seoDescription: "See how the SolidJS Spring Boot stack combines fine-grained reactivity with Spring Boot persistence, covering data flow, observability, and security."
excerpt: "A step-by-step guide that shows how to integrate SolidJS with Spring Boot, from request flow to observability and security boundaries."
slug: "solidjs-spring-boot-stack-guide"
date: "2026-12-03"
updated: "2026-12-15"
author: "MWW Editorial Team"
category: "Stack Guide"
primaryTechnology: "SolidJS"
secondaryTechnology: "Spring Boot"
searchIntent: "informational"
primaryKeyphrase: "SolidJS Spring Boot stack"
secondaryKeyphrases:
  - "solidjs frontend"
  - "spring boot backend"
  - "full stack architecture"
  - "reactive UI"
  - "Java microservices"
tags:
  - "SolidJS"
  - "Frontend"
  - "Stack Guide"
  - "Spring Boot"
  - "GitHub"
  - "Open Source"
canonical: "https://madewithwhat.net/blog/solidjs-spring-boot-stack-guide/"
image: "/assets/2026/09/14/stack-guide-solidjs-springboot-2-cover.jpg"
openGraph:
  title: "SolidJS Spring Boot Stack: A Modern Full-Stack Architecture"
  description: "See how the SolidJS Spring Boot stack combines fine-grained reactivity with Spring Boot persistence, covering data flow, observability, and security."
  image: "/assets/2026/09/14/stack-guide-solidjs-springboot-2-cover.jpg"
  type: article
jsonLd: "[{\"@context\":\"https://schema.org\",\"@type\":\"TechArticle\",\"headline\":\"SolidJS Spring Boot Stack: A Modern Full-Stack Architecture\",\"description\":\"See how the SolidJS Spring Boot stack combines fine-grained reactivity with Spring Boot persistence, covering data flow, observability, and security.\",\"datePublished\":\"2026-12-03\",\"dateModified\":\"2026-12-15\",\"author\":{\"@type\":\"Organization\",\"name\":\"MWW Editorial Team\"},\"publisher\":{\"@type\":\"Organization\",\"name\":\"MadeWithWhat\"},\"mainEntityOfPage\":\"https://madewithwhat.net/blog/solidjs-spring-boot-stack-guide\",\"image\":\"https://madewithwhat.net/assets/2026/09/14/stack-guide-solidjs-springboot-2-cover.jpg\",\"keywords\":[\"SolidJS\",\"Frontend\",\"Stack Guide\",\"Spring Boot\",\"GitHub\",\"Open Source\"],\"about\":[{\"@type\":\"Thing\",\"name\":\"SolidJS\"},{\"@type\":\"Thing\",\"name\":\"Spring Boot\"}]},{\"@context\":\"https://schema.org\",\"@type\":\"FAQPage\",\"mainEntityOfPage\":\"https://madewithwhat.net/blog/solidjs-spring-boot-stack-guide\",\"mainEntity\":[{\"@type\":\"Question\",\"name\":\"What version of Spring Boot is recommended for new projects?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"Spring Boot v4.2.0, the latest LTS release at the time of writing (2026-11-19). It includes updated dependencies and improved actuator endpoints.\"}},{\"@type\":\"Question\",\"name\":\"Can I use SolidJS with GraphQL instead of REST?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"Yes. Replace `fetch` calls with a GraphQL client such as `urql-solid` or `@solid-query/graphql`. The backend would expose a `/graphql` endpoint via Spring Boot’s GraphQL starter.\"}},{\"@type\":\"Question\",\"name\":\"How do I keep the front-end and back-end in sync regarding API contracts?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"Maintain an OpenAPI spec in the repo. Generate TypeScript types on each CI run, commit them to the front-end package, and fail the build if types change without corresponding server updates.\"}},{\"@type\":\"Question\",\"name\":\"What observability stack is suggested for production?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"Prometheus + Grafana for metrics, Loki for logs, OpenTelemetry for tracing, and Sentry for JavaScript error monitoring. These integrate seamlessly with Spring Boot Actuator and SolidJS via existing SDKs.\"}},{\"@type\":\"Question\",\"name\":\"Are there any known compatibility issues between SolidJS 2.x and Spring Boot 4.x?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"No cross-technology incompatibilities exist; the two layers communicate only over HTTP/JSON, so standard versioning applies to each side independently.\"}}]}]"
---

![solidjs springboot stack cover](/assets/2026/09/14/stack-guide-solidjs-springboot-2-cover.jpg)

## Table of contents

- [Executive answer](#executive-answer)
- [1. Architectural Overview](#1-architectural-overview-of-the-solidjs-spring-boot-stack)
- [2. Deployment Topology](#2-deployment-topology)
- [3. Observability & Monitoring](#3-observability-monitoring)
- [4. Security Boundaries](#4-security-boundaries)
- [5. Staged Implementation Plan](#5-staged-implementation-plan)
- [6. Sample Code Snippets](#6-sample-code-snippets)
- [7. Mermaid Diagram of Data Flow](#7-mermaid-diagram-of-data-flow)
- [8. Decision Checklist](#8-decision-checklist)
- [9. Evidence, Assumptions, and Limitations](#9-evidence-assumptions-and-limitations)
- [FAQ](#faq)
- [Sources](#sources)

## Executive answer
The SolidJS Spring Boot stack pairs a fine-grained, compile-time reactive UI with a mature Java back end. SolidJS compiles JSX directly to real DOM operations, while Spring Boot bootstraps embedded servers, auto-configures data access and provides an opinionated but extensible runtime for microservices.

When combined, SolidJS can serve highly interactive SPAs while Spring Boot exposes REST/GraphQL endpoints, handles persistence, security and observability. The resulting stack is lightweight on the client, strongly typed on the server, and fully deployable to cloud or container platforms. Teams evaluating this pairing can browse other [SolidJS projects](/technology/solidjs) and [Spring Boot projects](/technology/spring-boot) in the catalog to see how the two layers are used in practice.

## 1. Architectural Overview of the SolidJS Spring Boot Stack

The stack is split into two logical layers:

| Layer | Responsibility | Key Components |
|-------|-----------------|----------------|
| Front-end | UI rendering, state management, routing | SolidJS, Solid Router, Solid Query |
| Back-end | Business logic, persistence, security | Spring Boot, Spring Data JPA/Hibernate, Spring Security |

The communication channel is HTTP/HTTPS (REST or GraphQL). SolidJS consumes APIs exposed by Spring Boot via fetch or a type-safe client such as `@solid-query`. Projects built on [SolidJS](/technology/solidjs) and on [Spring Boot](/technology/spring-boot) each have their own catalog pages, useful for comparing how other maintainers split these responsibilities.

> [!NOTE]
> The architecture assumes stateless services. Session state can be stored in JWTs issued by Spring Security and decoded on the client.

### 1.1 Request/Data Flow

```
User (browser) → SolidJS SPA → fetch('/api/…')
   ↘                              ↗
   HTTP/HTTPS request            Spring Boot controller
   ↘                              ↗
   JSON payload                   Service layer
   ↘                              ↗
   Response → SolidJS state update
```

SolidJS components declare signals that are updated when the server responds. Because signals are fine-grained, only the DOM nodes that depend on a changed signal re-render.

### 1.2 Integration Boundaries

| Boundary | Interface | Technology |
|----------|-----------|------------|
| Client ↔ Server | REST/GraphQL JSON | fetch / `@solid-query` |
| Server ↔ DB | JPA/Hibernate | Spring Data, JDBC |
| Server ↔ Auth | JWT/OIDC | Spring Security |

The boundaries are defined by well-documented OpenAPI specs or GraphQL SDLs. SolidJS can generate TypeScript types from these contracts to keep the front-end type-safe.

## 2. Deployment Topology

A typical deployment uses two containers:

1. **frontend** – serves static assets built with Vite + Solid.
2. **backend** – runs the Spring Boot JAR, exposes `/api` endpoints.

```
+-------------------+   HTTP   +------------------+
|  Nginx/Traefik    | <──────> |  frontend (Vite) |
|  reverse proxy    |          |  static files     |
+--------^----------+          +-------^----------+
         |                               |
         | https                         | https
         v                               v
+-------------------+   HTTPS   +------------------+
|  backend (Spring  | <──────> |  database        |
|  Boot)            |          |  Postgres/MySQL  |
+-------------------+          +------------------+
```

> [!TIP]
> Use a single `docker-compose.yml` for local development, with volumes for source code and an external DB. In production, deploy to Kubernetes or Cloud Run with autoscaling.

## 3. Observability & Monitoring

| Aspect | Tool | Implementation |
|--------|------|----------------|
| Metrics | Micrometer / Prometheus | Spring Boot actuator endpoints (`/actuator/prometheus`) |
| Logs | Logback + Loki | Configure `logback-spring.xml` to emit JSON logs |
| Tracing | OpenTelemetry | Add `spring-cloud-starter-otel-trace` and propagate trace IDs in HTTP headers |
| Front-end | Sentry / Rollbar | Use `@sentry/react` (or its Solid equivalent) to capture JS errors |

> [!WARNING]
> Ensure that the Spring Boot actuator endpoints are secured. Expose only `/actuator/health` and `/actuator/prometheus` to trusted networks.

## 4. Security Boundaries

1. **CORS** – Configure `CorsConfigurationSource` in Spring to allow requests from the front-end origin.
2. **Authentication** – Use JWT issued by Spring Security (`spring-boot-starter-oauth2-resource-server`). Store tokens in HttpOnly cookies or localStorage (with CSP).
3. **Authorization** – Apply method-level security annotations (`@PreAuthorize`) on service methods. SolidJS reads the token from headers and passes it with each fetch.
4. **CSRF** – If using session cookies, enable CSRF protection; otherwise rely on JWT statelessness.
5. **Rate Limiting** – Spring Cloud Gateway or Zuul can enforce per-IP limits before reaching services.

> [!NOTE]
> The SolidJS app should never store the secret key used to sign JWTs. It only needs to read and forward the token.

## 5. Staged Implementation Plan

| Phase | Goal | Milestones |
|-------|------|------------|
| 1 – Bootstrap | Set up mono-repo or two repos, CI/CD pipelines | - Create Vite + Solid template
- Scaffold Spring Boot starter project with Actuator
- GitHub Actions for build & test
| 2 – API Contract | Define OpenAPI spec and generate client types | - Write OpenAPI YAML
- Generate TS types with `openapi-generator`
- Integrate `@solid-query` into the front-end
| 3 – Data Layer | Connect Spring Boot to a database, expose CRUD endpoints | - Add Spring Data JPA repository
- Implement REST controllers
- Seed data in H2 for dev
| 4 – Authentication | Secure endpoints, integrate JWT | - Configure `spring-security-oauth2-resource-server`
- Create `/login` endpoint returning JWT
- Update Solid app to send token on fetch
| 5 – Observability | Enable metrics & tracing | - Add Micrometer registry
- Expose Prometheus endpoint
- Instrument front-end with Sentry
| 6 – Production Readiness | Containerize, deploy, monitor | - Build Docker images
- Deploy to Kubernetes or Cloud Run
- Set up Grafana dashboards

> [!TIP]
> Roll out the back-end first; keep the front-end in a feature flag until API is stable.

## 6. Sample Code Snippets

### 6.1 SolidJS Component Using `fetch`
```tsx
import { createSignal, onMount } from "solid-js";
import { render } from "@solidjs/web";

function Users() {
  const [users, setUsers] = createSignal([]);

  onMount(async () => {
    const res = await fetch("/api/users", {
      headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
    });
    setUsers(await res.json());
  });

  return (
    <ul>{users().map(u => <li>{u.name}</li>)}</ul>
  );
}
render(() => <Users />, document.getElementById("app")!);
```

### 6.2 Spring Boot Controller
```java
@RestController
@RequestMapping("/api/users")
@RequiredArgsConstructor
public class UserController {
    private final UserService service;

    @GetMapping
    public List<UserDto> list() { return service.findAll(); }
}
```

## 7. Mermaid Diagram of Data Flow
```mermaid
flowchart TD
  A[Browser] -->|fetch /api/users| B(Spring Boot)
  B --> C{Database}
  C -->|SELECT*| B
  B -->|JSON| A
```

## 8. Decision Checklist
- [ ] Vite + SolidJS build pipeline set up.
- [ ] Spring Boot starter with Actuator and security.
- [ ] OpenAPI spec in repo, TS types generated.
- [ ] JWT flow tested end-to-end.
- [ ] Metrics endpoints exposed & scraped by Prometheus.
- [ ] Deployment manifests ready for Kubernetes.

## 9. Evidence, Assumptions, and Limitations
| Source | Observation |
|--------|-------------|
| SolidJS repo | Published 37084 stars; latest release `@solidjs/signals@2.0.4` (2026-11-25) |
| Spring Boot repo | 81971 stars; latest release v4.2.0 (2026-11-19) |

### Assumptions
- The back-end uses JWT for stateless auth.
- CORS is configured to allow the front-end origin.
- Both projects are containerized using Docker.

### Limitations
- The guide does not cover GraphQL integration; only REST is illustrated.
- Security hardening beyond JWT and basic CORS is outside scope.

![data flow diagram](/assets/2026/09/14/stack-guide-solidjs-springboot-2-data.jpg)

## FAQ

### What is the SolidJS Spring Boot stack?
It is a full-stack pairing of SolidJS, a fine-grained reactive UI library that compiles to real DOM operations, with Spring Boot, a Java framework that auto-configures servers, data access and security for the back end.

### What version of Spring Boot is recommended for new projects?
Spring Boot v4.2.0, the latest LTS release at the time of writing (2026-11-19). It includes updated dependencies and improved actuator endpoints.

### Can I use SolidJS with GraphQL instead of REST?
Yes. Replace `fetch` calls with a GraphQL client such as `urql-solid` or `@solid-query/graphql`. The backend would expose a `/graphql` endpoint via Spring Boot's GraphQL starter.

### How do I keep the front-end and back-end in sync regarding API contracts?
Maintain an OpenAPI spec in the repo. Generate TypeScript types on each CI run, commit them to the front-end package, and fail the build if types change without corresponding server updates.

### What observability stack is suggested for production?
Prometheus + Grafana for metrics, Loki for logs, OpenTelemetry for tracing, and Sentry for JavaScript error monitoring. These integrate seamlessly with Spring Boot Actuator and SolidJS via existing SDKs.

### Are there any known compatibility issues between SolidJS 2.x and Spring Boot 4.x?
No cross-technology incompatibilities exist; the two layers communicate only over HTTP/JSON, so standard versioning applies to each side independently.

### Where can I find real projects using this stack?
Browse the [SolidJS technology gallery](/technology/solidjs) and the [Spring Boot technology gallery](/technology/spring-boot) on MadeWithWhat for open-source projects built with each half of the stack.

## Sources

- [SolidJS canonical repository](https://github.com/solidjs/solid)
- [SolidJS latest GitHub release](https://github.com/solidjs/solid/releases/tag/%40solidjs/signals%402.0.4)
- [Spring Boot canonical repository](https://github.com/spring-projects/spring-boot)
- [Spring Boot latest GitHub release](https://github.com/spring-projects/spring-boot/releases/tag/v4.2.0)
- [SolidJS projects on MadeWithWhat](/technology/solidjs)
- [Spring Boot projects on MadeWithWhat](/technology/spring-boot)
