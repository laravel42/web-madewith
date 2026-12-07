---
title: "EspoCRM + Django: A Cohesive CRM-Backend Stack"
description: "Integrate EspoCRM’s PHP SPA with a Django microservice layer to extend data handling, authentication and analytics while keeping the user interface intact."
excerpt: "A step-by-step guide showing how to combine EspoCRM’s REST API with Django services for custom business logic, secure auth flows, and scalable deployment."
slug: "espocrm-django-stack-guide"
date: "2026-12-03"
updated: "2026-12-03"
author: "MWW Editorial Team"
category: "Stack Guide"
primaryTechnology: "EspoCRM"
secondaryTechnology: "Django"
searchIntent: "informational"
primaryKeyphrase: "EspoCRM Django integration"
secondaryKeyphrases:
  - "EspoCRM stack"
  - "Django microservices"
  - "REST API integration"
  - "CRM backend architecture"
tags:
  - "EspoCRM"
  - "CRM / ERP"
  - "Stack Guide"
  - "Django"
  - "GitHub"
  - "Open Source"
canonical: "https://madewithwhat.net/blog/espocrm-django-stack-guide/"
image: "/assets/2026/12/03/stack-guide-espocrm-django-3-cover.jpg"
openGraph:
  title: "EspoCRM + Django: A Cohesive CRM-Backend Stack"
  description: "Integrate EspoCRM’s PHP SPA with a Django microservice layer to extend data handling, authentication and analytics while keeping the user interface intact."
  image: "/assets/2026/12/03/stack-guide-espocrm-django-3-cover.jpg"
  type: article
jsonLd: "[{\"@context\":\"https://schema.org\",\"@type\":\"TechArticle\",\"headline\":\"EspoCRM + Django: A Cohesive CRM-Backend Stack\",\"description\":\"Integrate EspoCRM’s PHP SPA with a Django microservice layer to extend data handling, authentication and analytics while keeping the user interface intact.\",\"datePublished\":\"2026-12-03\",\"dateModified\":\"2026-12-03\",\"author\":{\"@type\":\"Organization\",\"name\":\"MWW Editorial Team\"},\"publisher\":{\"@type\":\"Organization\",\"name\":\"MadeWithWhat\"},\"mainEntityOfPage\":\"https://madewithwhat.net/blog/espocrm-django-stack-guide/\",\"image\":\"https://madewithwhat.net/assets/2026/12/03/stack-guide-espocrm-django-3-cover.jpg\",\"keywords\":[\"EspoCRM\",\"CRM / ERP\",\"Stack Guide\",\"Django\",\"GitHub\",\"Open Source\"],\"about\":[{\"@type\":\"Thing\",\"name\":\"EspoCRM\"},{\"@type\":\"Thing\",\"name\":\"Django\"}]},{\"@context\":\"https://schema.org\",\"@type\":\"FAQPage\",\"mainEntityOfPage\":\"https://madewithwhat.net/blog/espocrm-django-stack-guide/\",\"mainEntity\":[{\"@type\":\"Question\",\"name\":\"How do I keep the two systems in sync?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"Use EspoCRM’s event hooks or a scheduled job to push changes to Django via its API.\"}},{\"@type\":\"Question\",\"name\":\"Can I use Docker Compose for local development?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"Yes. The official EspoCRM docs provide a `docker/installation` guide; add a `django` service with gunicorn and expose `/api/*` endpoints.\"}},{\"@type\":\"Question\",\"name\":\"What about database migrations?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"Since Django will read the existing schema, set `managed = False` on models that map to EspoCRM tables. Avoid running Django migrations against those tables.\"}},{\"@type\":\"Question\",\"name\":\"Is there built-in support for GDPR data deletion?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"EspoCRM handles soft deletes; you can extend Django to trigger hard deletions after a retention period via a background worker.\"}},{\"@type\":\"Question\",\"name\":\"How do I secure the communication between services?\",\"acceptedAnswer\":{\"@type\":\"Answer\",\"text\":\"Terminate TLS at the ingress proxy. Use mutual TLS or service-level authentication tokens if higher security is required.\"}}]}]"
---
![descriptive alt text](/assets/2026/12/03/stack-guide-espocrm-django-3-cover.jpg)

## Table of contents

- [Executive answer](#executive-answer)
- [Stack overview](#stack-overview)
- [Architecture details](#architecture-details)
- [Request/data flow example](#request-data-flow-example)
- [Deployment topology](#deployment-topology)
- [Observability](#observability)
- [Security boundaries](#security-boundaries)
- [Staged implementation plan](#staged-implementation-plan)
- [Decision checklist](#decision-checklist)
- [Evidence, assumptions, and limitations](#evidence-assumptions-and-limitations)
- [Sources](#sources)
- [FAQ](#faq)

## Executive answer
EspoCRM is a lightweight PHP SPA that exposes a clean REST API for CRUD operations on customer data. Django, with its mature ORM and authentication ecosystem, can act as a complementary micro-service layer to implement custom business rules, analytics, or multi-tenant support without touching EspoCRM’s core code.

The stack leverages EspoCRM for the user interface and basic CRM workflows while delegating advanced logic—such as predictive scoring, external API enrichment, or GDPR compliance—to Django. The two systems communicate over HTTPS via JSON payloads, allowing independent scaling, deployment, and language-specific tooling.

## Stack overview

| Layer | Technology | Responsibility |
|-------|------------|----------------|
| Frontend | EspoCRM SPA (PHP + TypeScript) | User interface, single-page navigation |
| API Gateway | Nginx/Traefik | TLS termination, request routing |
| CRM core | EspoCRM PHP backend | CRUD on entities, role-based access |
| Custom services | Django app | Business logic, analytics, external integrations |
| Data store | MySQL/PostgreSQL (shared) | Persistent storage for both layers |

The diagram below illustrates the data flow and integration points.

```mermaid
theme default
sequenceDiagram
    participant User as Client
    participant API as Nginx/Traefik
    participant CRM as EspoCRM PHP
    participant Django as Custom Service
    participant DB as MySQL/PostgreSQL

    User->>API: GET /api/leads
    API->>CRM: GET /api/leads
    CRM-->>DB: SELECT * FROM leads
    DB-->>CRM: rows
    CRM-->>API: 200 OK (JSON)
    API-->>User: 200 OK (JSON)

    User->>API: POST /custom/score
    API->>Django: POST /api/score
    Django->>DB: SELECT * FROM leads WHERE id=
    DB-->>Django: row
    Django-->>API: 201 Created (score)
    API-->>User: 201 Created (JSON)
```

## Architecture details

### Frontend and REST
EspoCRM’s SPA talks to its own backend via a REST endpoint. The endpoints are documented in the public API docs and can be queried directly from external services.

> [!NOTE]
> EspoCRM follows strict CORS policies; when exposing the API to Django, set `Access-Control-Allow-Origin` to the Django service’s domain or use server-side proxies.

### Django microservice
A lightweight Django project exposes a RESTful interface (e.g., using Django Rest Framework). It shares the same database as EspoCRM, accessing tables through raw SQL or via a second ORM layer that maps to existing tables. Because the schema is stable, Django models can use `managed = False` to avoid migrations.

#### Authentication flow
EspoCRM can issue OAuth2 tokens for its API. The Django service verifies these tokens using the same issuer and claims. This allows single-sign-on across both systems.

> [!TIP]
> Use `django-oauth-toolkit` or a custom middleware that validates EspoCRM’s JWTs before processing requests.

### Integration boundaries
| Boundary | Mechanism |
|----------|-----------|
| API to Django | HTTPS JSON POST/GET |
| Database access | Shared MySQL/PostgreSQL |
| Auth | OAuth2 / JWT |
| Deployment | Separate containers or VMs |

## Request/data flow example
1. **User submits a lead form** in EspoCRM.
2. EspoCRM writes the record to `leads` table via its PHP ORM.
3. Django’s webhook listener (`/api/leads/new`) is triggered by EspoCRM’s event system or via a scheduled poll.
4. Django enriches the lead (e.g., fetches external credit score) and writes back an `enrichment_status` field.
5. EspoCRM displays enriched data in the UI.

The flow can be visualized with the following sequence diagram:

```mermaid
sequenceDiagram
    participant User as Client
    participant CRM as EspoCRM PHP
    participant Django as Enricher
    participant DB as MySQL

    User->>CRM: POST /api/leads (lead data)
    CRM-->>DB: INSERT INTO leads
    DB-->>CRM: new_id
    CRM-->>Django: POST /api/enrich (new_id)
    Django->>ExternalAPI: GET https://credit.example.com/{id}
    ExternalAPI-->>Django: 200 OK (score)
    Django-->>DB: UPDATE leads SET score = X WHERE id=new_id
    DB-->>Django: rows affected
    Django-->>CRM: 200 OK
```

## Deployment topology
| Component | Container | Network |
|-----------|-----------|---------|
| Nginx/Traefik | Proxy | Ingress |
| EspoCRM PHP | Docker (apache) | Internal LB |
| Django app | Docker (gunicorn) | Internal LB |
| MySQL/PostgreSQL | Managed or on-prem | Shared VPC |

### Staging vs Production
* **Staging**: Single host with Nginx reverse proxy; EspoCRM and Django share the same DB instance.
* **Production**: Separate managed database cluster, each service behind its own load balancer, TLS termination at ingress. Use Kubernetes or Docker-Compose for orchestration.

## Observability
| Tool | Purpose |
|------|---------|
| Prometheus + Grafana | Metrics from Django (request latency) and EspoCRM (API usage)
| ELK/EFK stack | Log aggregation; correlate logs by request ID across services
| Sentry | Error tracking for both PHP and Python layers

> [!WARNING]
> Ensure that the shared database credentials are rotated regularly and that secrets are stored in a vault.

## Security boundaries
* **TLS**: All traffic between client, Nginx/Traefik, EspoCRM, Django, and DB must use TLS. Terminate at ingress.
* **OAuth2**: Use EspoCRM’s OAuth server to issue access tokens; Django validates token scopes.
* **CORS**: Configure `django-cors-headers` to allow only the EspoCRM domain.
* **Rate limiting**: Apply Nginx rate limits on `/api/*` endpoints to mitigate abuse.

## Staged implementation plan
| Stage | Deliverable | Timeframe |
|-------|-------------|-----------|
| 0️⃣ Setup | Install EspoCRM + Django, shared DB | 1 week |
| 1️⃣ Auth bridge | OAuth2 token validation middleware in Django | 2 days |
| 2️⃣ Basic CRUD sync | Endpoints for lead read/write from Django | 3 days |
| 3️⃣ Enrichment service | External API integration and status field | 5 days |
| 4️⃣ Observability | Prometheus exporters, logging hooks | 4 days |
| 5️⃣ Security hardening | TLS certs, CORS config, rate limits | 2 days |

Iterate with feedback from end users; refactor as the business logic evolves.

## Decision checklist
- [ ] EspoCRM and Django share a stable schema (no migrations on shared tables).
- [ ] OAuth tokens are JWTs compatible across PHP and Python.
- [ ] TLS termination is handled at ingress, not inside services.
- [ ] Observability stack is deployed before production.
- [ ] Security hardening steps are automated via CI pipelines.

## Evidence, assumptions, and limitations
| Assumption | Source |
|------------|--------|
| EspoCRM exposes a REST API usable by external services | EspoCRM README (Architecture section) |
| Django can connect to the same MySQL/PostgreSQL instance | Official docs for `django.db.backends.mysql` |
| OAuth2 tokens issued by EspoCRM are JWTs | EspoCRM documentation on OAuth server |

Limitations:
* Shared database schema means any change in EspoCRM tables requires careful coordination.
* Django models must use `managed = False`; migrations are manual.
* The stack does not cover multi-tenant isolation; additional configuration is needed.

![EspoCRM repository evidence snapshot](/assets/2026/12/03/stack-guide-espocrm-django-3-data.jpg)

## Sources
- [EspoCRM canonical repository](https://github.com/espocrm/espocrm)
- [EspoCRM latest GitHub release](https://github.com/espocrm/espocrm/releases/tag/10.1.5)
- [Django canonical repository](https://github.com/django/django)

## FAQ
### How do I keep the two systems in sync?
Use EspoCRM’s event hooks or a scheduled job to push changes to Django via its API.

### Can I use Docker Compose for local development?
Yes. The official EspoCRM docs provide a `docker/installation` guide; add a `django` service with gunicorn and expose `/api/*` endpoints.

### What about database migrations?
Since Django will read the existing schema, set `managed = False` on models that map to EspoCRM tables. Avoid running Django migrations against those tables.

### Is there built-in support for GDPR data deletion?
EspoCRM handles soft deletes; you can extend Django to trigger hard deletions after a retention period via a background worker.

### How do I secure the communication between services?
Terminate TLS at the ingress proxy. Use mutual TLS or service-level authentication tokens if higher security is required.
