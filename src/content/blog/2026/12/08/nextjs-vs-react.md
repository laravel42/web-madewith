---
title: "Next.js vs React: the difference, and when to use each in 2026"
description: "Next.js vs React: React is the UI library, Next.js the framework built on it. What each adds, and what 4,393 open-source projects in our catalog use."
excerpt: "React is a library for building interfaces; Next.js is a framework that adds routing, server rendering and a build setup on top of it. We compare the two and count how the projects in our React and Next.js galleries split."
slug: "nextjs-vs-react"
date: "2026-12-09"
updated: "2026-12-09"
publishAt: "2026-12-09T18:28-06:00"
author: "MWW Editorial Team"
category: "Comparison"
primaryTechnology: "Next.js"
secondaryTechnology: "React"
searchIntent: "informational"
primaryKeyphrase: "Next.js vs React"
secondaryKeyphrases:
  - "React vs Next.js"
  - "difference between Next.js and React"
  - "Next.js or React"
  - "is Next.js a framework"
  - "React without Next.js"
  - "open-source Next.js projects"
tags:
  - "Next.js"
  - "React"
  - "Frameworks"
  - "Comparison"
  - "GitHub"
  - "Open Source"
canonical: "https://madewithwhat.net/blog/nextjs-vs-react/"
---

Next.js vs React is not a contest between two rivals. React is a library for building user interfaces out of components. Next.js is a framework built on React that adds routing, server rendering, data fetching and a build setup. Every Next.js app is a React app, so the real decision is whether to run React with Next.js or with something else.

MadeWithWhat catalogs open-source projects by what they are built with, so we can answer with counts. This article reads the [Next.js gallery](/next/) and the [React gallery](/react/) side by side. Framework facts were checked against official docs, GitHub and npm on 8 December 2026.

## Next.js vs React: the short answer

- **React is the library.** It renders components and keeps the page in sync with their state. It has no router, data layer or build tool.
- **Next.js is a framework that uses React.** It adds file-system routing, Server Components, server functions, caching, image and font optimization, and a preconfigured bundler.
- **You never pick Next.js instead of React.** You pick Next.js, another React framework such as React Router or Expo, or a build tool such as Vite plus libraries you choose.
- **Open source splits by job.** In our catalog, 1,216 of 4,393 React-ecosystem projects (27.7%) are Next.js projects. Next.js over-indexes on AI apps, blogs, stores and SaaS; React without Next.js dominates component libraries, mobile and desktop apps.

## React and Next.js at a glance

| Area | React | Next.js |
|---|---|---|
| What it is | A library for web and native user interfaces | A React framework for full-stack web applications |
| Steward | React Foundation since February 2026 (Meta before that) | Vercel |
| Current version | 19.3.1 (19.3 shipped on 9 September 2026) | 16.5.1 on npm (16.5.0 shipped on 2 December 2026) |
| License | MIT | MIT |
| GitHub stars | 252,531 | 144,039 |
| Weekly npm downloads | 291,185,175 (`react`) | 93,968,793 (`next`) |
| Routing | Not included; add React Router or TanStack Router | File-system routing in the `app` directory |
| Rendering | A client-side single-page app when started with a build tool | Layouts and pages are Server Components by default and arrive as HTML |
| Data | Not included; libraries such as TanStack Query or SWR | Async Server Components to read, Server Functions to write |
| Server endpoints | None | Route Handlers in `route.ts` files |
| Build tool | Your choice: Vite, Parcel or Rsbuild | Turbopack, the default since version 16 |
| New project | `npm create vite@latest my-app -- --template react-ts` | `npx create-next-app@latest` |
| Minimum Node.js | Set by the build tool; Vite 8 needs 20.19+ or 22.12+ | 20.9 |

Stars are from 8 December 2026 and downloads cover 1 to 7 December: 3.1 downloads of `react` for every download of `next`.

Next.js does not replace or fork React. Version 16.5 declares React 18.2 or later, or React 19, as a peer dependency, and its App Router ships a React canary release built in, with features still being validated ahead of a stable React release.

## What React is, and what it leaves out

React's repository describes it as "the library for web and native user interfaces". Since February 2026 React is owned by the React Foundation, hosted by the Linux Foundation, and its repository lives at react/react on GitHub.

Everything around the components is left to you. The React docs say build tools such as Vite start you with a client-only single-page app, without solutions for routing, data fetching or styling. Create React App, the former one-command starter, was deprecated on 14 February 2025.

The React team's advice for new projects is direct: "If you want to build a new app or website with React, we recommend starting with a framework." It recommends Next.js with the App Router, React Router, and Expo for native apps. Building from scratch with Vite, Parcel or Rsbuild is the documented route for apps with constraints a framework does not serve, or for learning the basics.

## What Next.js adds on top of React

The Next.js docs define it as "a React framework for building full-stack web applications. You use React Components to build user interfaces, and Next.js for additional features and optimizations." In version 16.5 that means:

- **Routing.** Folders and files in the `app` directory define routes; a `page` file exports the React component for a route.
- **Server rendering.** Layouts and pages are Server Components by default. They run on the server, can query a database or use secrets, and the first load shows prerendered HTML before JavaScript makes it interactive. Files that need state, event handlers or browser APIs start with `'use client'`.
- **Data and mutations.** Server Components read data with `async` and `await`. Server Functions, marked `'use server'`, let the browser call server code; they are reachable by direct POST request, so each one must check authentication itself.
- **Server endpoints.** Route Handlers in `route.ts` files answer HTTP requests. Proxy, called Middleware before version 16, runs code before a request completes.
- **Optimizations and tooling.** Built-in components optimize images, fonts and third-party scripts, the router splits code automatically, and Turbopack is the default bundler.
- **Deployment.** A Node.js server or a Docker container supports every feature. A static export (`output: 'export'`) runs on any static web server but drops what needs a server, including Server Actions, cookies, redirects, Proxy and Incremental Static Regeneration.

Server Components and Server Functions come from React, not from Next.js. React's docs say adopting them at the framework level takes non-trivial implementation work, and call the Next.js App Router "the most complete implementation" at the moment. That is why new React capabilities often show up in Next.js first.

## What open-source projects are built with

Both galleries list public GitHub repositories. The Next.js gallery holds 1,216 projects, all with at least 200 stars. The React gallery holds 4,303, of which 3,737 have 200 or more. 560 projects sit in both, which leaves 3,177 React projects outside the Next.js gallery. We call that group React without Next.js.

| Measure | Next.js | React without Next.js |
|---|---:|---:|
| Projects with 200+ stars | 1,216 | 3,177 |
| Share of the 4,393 projects combined | 27.7% | 72.3% |
| Confirmed as built with the technology | 1,049 (86.3%) | 2,685 (84.5%) |
| Median stars | 555.5 | 934 |
| Projects with 1,000+ stars | 371 (30.5%) | 1,515 (47.7%) |
| TypeScript as main language | 959 (78.9%) | 1,746 (55.0%) |
| JavaScript as main language | 171 (14.1%) | 1,071 (33.7%) |

The React-only group has more stars per project and far more JavaScript-first codebases; Next.js projects are overwhelmingly TypeScript-first.

Only 571 of the 1,216 Next.js projects (47.0%) carry a `react` or `reactjs` topic on GitHub: more than half of Next.js maintainers do not label their project as React, even though every one of them ships it. [Next.js itself](/react/project/next-js/) is listed in the React gallery, and [react.dev](/next/project/react-dev/), React's documentation site, is in the Next.js gallery because it is a Next.js app (`next` 15.1.12 in its manifest).

### Category by category

| Category | Next.js | Share | React without Next.js | Share |
|---|---:|---:|---:|---:|
| AI & ML | 185 | 15.2% | 200 | 6.3% |
| Blogs | 105 | 8.6% | 83 | 2.6% |
| Templates | 101 | 8.3% | 110 | 3.5% |
| E-commerce | 43 | 3.5% | 35 | 1.1% |
| SaaS | 18 | 1.5% | 11 | 0.3% |
| DevTools | 134 | 11.0% | 340 | 10.7% |
| Apps | 117 | 9.6% | 293 | 9.2% |
| UI Kits | 148 | 12.2% | 670 | 21.1% |
| Libraries | 86 | 7.1% | 425 | 13.4% |
| Mobile | 21 | 1.7% | 271 | 8.5% |

- **Next.js is picked for complete web products.** With 38% as many projects as the React-only group, it holds more blogs (105 against 83), more stores (43 against 35) and more SaaS projects (18 against 11), and nearly as many AI projects (185 against 200).
- **React without Next.js is where the building blocks live.** UI kits and libraries make up 34.5% of that group against 19.2% of Next.js projects. A component library has no pages to route, so it depends on React alone.
- **Mobile and desktop are React-only territory.** 277 React-only projects carry the `react-native` topic and 112 carry `electron`; in the Next.js gallery the counts are 18 and 10.
- **Apps and developer tools are a draw**, at roughly 10% each on both sides. Whether an app uses Next.js is a team decision, not a category rule.

## Projects built with Next.js

Versions come from each repository's manifest on 8 December 2026; stars from the catalog snapshot.

- **[Dify](/next/project/dify/)** (162,391 stars). An AI workflow and agent platform. Python is the main language, and the web console is a Next.js 16.4.6 app on React 19.3.
- **[shadcn/ui](/next/project/ui/)** (129,924). Its site runs on Next.js 16.4.5, but the components are plain React: the installation docs cover Next.js, Vite, React Router, Astro and Laravel.
- **[Payload](/next/project/payload/)** (46,128). A CMS and application framework that runs inside a Next.js app. Its `@payloadcms/next` package requires `next` 16.4.5 or later.
- **[Saleor Storefront](/next/project/storefront/)** (1,656). A storefront for the Saleor commerce API on Next.js 16.4.5 with the App Router. It is listed in both galleries.

Not every entry's main app runs on Next.js today. On 8 December 2026 the dashboard of [Supabase](/next/project/supabase/) and the main app of [Dokploy](/next/project/dokploy/) depend on TanStack Start and Vite with no `next` dependency, and [Documenso](/next/project/documenso/) builds its app with React Router. All three are still React: a team can drop Next.js without dropping React.

## Projects built with React and no Next.js

- **[Memos](/react/project/memos/)** (64,870 stars). Self-hosted notes. The repository is half TypeScript and half Go: a Go server with a React 19.3 single-page app, built by Vite 8 and routed with `react-router-dom`.
- **[Plane](/react/project/plane/)** (63,713). Project management. Its web app runs React Router 8.5.3 as a framework (`react-router dev` and `react-router build`) on Vite.
- **[FastAPI full-stack template](/react/project/full-stack-fastapi-template/)** (46,406). A FastAPI backend with a React 19.3 front end on Vite and TanStack Router: React as the UI of a Python service.
- **[Ant Design](/react/project/ant-design/)** (100,478). A component library. Its only React requirement is a peer dependency on React 18 or later, so it works in Next.js, Vite or anything else.
- **[React Native](/react/project/react-native/)** (127,039) and **[Expo](/react/project/expo/)** (53,991). Native Android and iOS apps written with React. Next.js targets the web, so this whole category sits outside it.
- **[Ink](/react/project/ink/)** (40,354). A React renderer for command-line apps: React with no browser at all.

The web apps here share a pattern: React, Vite and a router, often in front of a backend in another language (Go for Memos, Python for the FastAPI template).

## When to use Next.js, and when React alone is enough

- **Use Next.js** for a public website or product where the first load matters: content sites, blogs, stores, SaaS apps and AI products. Routing, server rendering and caching come assembled, and the gallery has 101 templates to start from.
- **Use React with Vite and a router** when the app lives behind a login, runs as a single-page app, or is the front end of an existing backend.
- **Use React alone** for a component library or package: declare React as a peer dependency and stay framework-neutral.
- **Use Expo or React Native** for native mobile apps.
- **Consider another React framework** if you want server rendering without the Next.js conventions. React's docs recommend React Router and list TanStack Start (labelled Beta there) and RedwoodSDK as up-and-coming.

The choice is less binding than it looks. Next.js can also produce a static site or a single-page app, and its docs include migration guides from both Vite and Create React App.

## Should you learn React or Next.js first?

Learn React first, or at least alongside. The Next.js docs list React as prerequisite knowledge next to HTML, CSS and JavaScript, and point newcomers to a React Foundations course. Components, props, state and hooks are the same in both. What Next.js adds is where code runs (server or client), how files become routes and how data is cached, and those ideas are easier once plain React feels familiar.

## FAQ

### Is Next.js replacing React?

No. Next.js depends on React, and you still write React components in it. React is also used where Next.js does not go, such as native apps and component libraries.

### Can you use Next.js without React?

No. Pages, layouts and components in Next.js are React components, and Next.js declares `react` and `react-dom` as peer dependencies.

### Is Next.js a frontend or a backend framework?

Both. It renders the interface with React and runs server code through Server Components, Server Functions and Route Handlers. It can still sit in front of a separate API, as Dify's console does with a Python backend.

### Is Next.js better than React for search engines?

A React app built with Vite's default React plugin is purely client-side: it renders in the browser after its JavaScript loads, and the React docs say single-page apps "can have slower initial load times". Next.js sends prerendered HTML on the first load and has Metadata APIs that its docs describe as improving SEO and web shareability. For pages that must be indexed or shared, that is the main reason to pick a framework.

## How we counted

- **Data.** Catalog snapshot of 8 December 2026: 1,216 projects in the Next.js gallery and 4,303 in the React gallery, all public GitHub repositories. Figures were computed with a Python script over the two gallery datasets; stars are the stored values.
- **Inclusion.** Candidates come from GitHub topic search (`nextjs` and `react`). A classifier scores each repository on its dependency manifests, config files, topics and README and removes the rejects.
- **Star floors.** Every Next.js entry has 200+ stars. The React gallery goes lower, so comparisons use its 3,737 projects with 200+ stars.
- **React without Next.js.** The 3,177 of those projects that are not in the Next.js gallery, matched by repository name; with the 1,216 Next.js projects they make 4,393. This is gallery membership, not a dependency audit, so the Next.js share is a floor.
- **Built with.** Confirmed means the classifier found a dependency on the package or its config file. Unconfirmed entries stay in the totals.
- **Categories, languages and topics.** One category per project, assigned by the catalog pipeline. Main language is the largest by bytes on GitHub; topic counts are exact matches.
- **Limits.** Topics are self-assigned, the catalog is not a census of GitHub, and stars measure attention, not production use.

## Sources

- React docs: [Creating a React App](https://react.dev/learn/creating-a-react-app)
- React docs: [Build a React app from Scratch](https://react.dev/learn/build-a-react-app-from-scratch)
- React docs: [Server Components](https://react.dev/reference/rsc/server-components)
- React blog: [React 19.3](https://react.dev/blog/2026/09/09/react-19-3)
- React blog: [The React Foundation: A New Home for React Hosted by the Linux Foundation](https://react.dev/blog/2026/02/24/the-react-foundation)
- React blog: [Sunsetting Create React App](https://react.dev/blog/2025/02/14/sunsetting-create-react-app)
- React on GitHub: [react/react](https://github.com/react/react)
- React on GitHub: [release 19.3.1](https://github.com/react/react/releases/tag/v19.3.1)
- Next.js docs: [Next.js Docs](https://nextjs.org/docs)
- Next.js docs: [Installation](https://nextjs.org/docs/app/getting-started/installation)
- Next.js docs: [Layouts and Pages](https://nextjs.org/docs/app/getting-started/layouts-and-pages)
- Next.js docs: [Server and Client Components](https://nextjs.org/docs/app/getting-started/server-and-client-components)
- Next.js docs: [Mutating Data](https://nextjs.org/docs/app/getting-started/mutating-data)
- Next.js docs: [Caching](https://nextjs.org/docs/app/getting-started/caching)
- Next.js docs: [Metadata and OG images](https://nextjs.org/docs/app/getting-started/metadata-and-og-images)
- Next.js docs: [Route Handlers](https://nextjs.org/docs/app/getting-started/route-handlers)
- Next.js docs: [Proxy](https://nextjs.org/docs/app/getting-started/proxy)
- Next.js docs: [Deploying](https://nextjs.org/docs/app/getting-started/deploying)
- Next.js docs: [How to create a static export of your Next.js application](https://nextjs.org/docs/app/guides/static-exports)
- Next.js docs: [How to migrate from Vite to Next.js](https://nextjs.org/docs/app/guides/migrating/from-vite)
- Next.js docs: [How to migrate from Create React App to Next.js](https://nextjs.org/docs/app/guides/migrating/from-create-react-app)
- Next.js docs: [How to upgrade to version 16](https://nextjs.org/docs/app/guides/upgrading/version-16)
- Next.js on GitHub: [vercel/next.js](https://github.com/vercel/next.js)
- Next.js on GitHub: [release v16.5.0](https://github.com/vercel/next.js/releases/tag/v16.5.0)
- npm registry: [react, latest version](https://registry.npmjs.org/react/latest)
- npm registry: [next, latest version](https://registry.npmjs.org/next/latest)
- npm registry: [vite, latest version](https://registry.npmjs.org/vite/latest)
- npm registry: [react, weekly downloads](https://api.npmjs.org/downloads/point/last-week/react)
- npm registry: [next, weekly downloads](https://api.npmjs.org/downloads/point/last-week/next)
- Next.js project: [langgenius/dify](https://github.com/langgenius/dify)
- Next.js project: [shadcn-ui/ui](https://github.com/shadcn-ui/ui)
- Next.js project: [payloadcms/payload](https://github.com/payloadcms/payload)
- Next.js project: [saleor/storefront](https://github.com/saleor/storefront)
- Next.js project: [reactjs/react.dev](https://github.com/reactjs/react.dev)
- Next.js gallery entry: [supabase/supabase](https://github.com/supabase/supabase)
- Next.js gallery entry: [Dokploy/dokploy](https://github.com/Dokploy/dokploy)
- Next.js gallery entry: [documenso/documenso](https://github.com/documenso/documenso)
- React project: [usememos/memos](https://github.com/usememos/memos)
- React project: [makeplane/plane](https://github.com/makeplane/plane)
- React project: [fastapi/full-stack-fastapi-template](https://github.com/fastapi/full-stack-fastapi-template)
- React project: [ant-design/ant-design](https://github.com/ant-design/ant-design)
- React project: [react/react-native](https://github.com/react/react-native)
- React project: [expo/expo](https://github.com/expo/expo)
- React project: [vadimdemedes/ink](https://github.com/vadimdemedes/ink)
