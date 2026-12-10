---
title: "Laravel Rust and Laravel Go: what shipped in the betas and what is missing"
description: "Laravel Rust and Laravel Go entered beta on 1 and 2 December 2026. What ships, what the benchmark measured, and what 2,573 Laravel projects say is missing."
seoTitle: "Laravel Rust and Laravel Go: what shipped in the betas"
excerpt: "Both official betas checked against Laravel's announcements, docs, repositories and package registries on 9 December 2026, then set against the 2,573 open-source projects in our Laravel catalog to show what the new frameworks do not inherit from PHP."
slug: "laravel-rust-and-laravel-go"
date: "2026-12-09"
updated: "2026-12-09"
publishAt: "2026-12-09T19:44-06:00"
author: "MWW Editorial Team"
category: "Adoption Analysis"
primaryTechnology: "Laravel"
searchIntent: "informational"
primaryKeyphrase: "Laravel Rust and Laravel Go"
secondaryKeyphrases:
  - "Laravel Rust"
  - "Laravel Go"
  - "Laravel Rust vs Laravel Go"
  - "Laravel Rust benchmark"
  - "Laravel Rust beta"
  - "Laravel Go framework"
  - "is Laravel moving to Rust"
tags:
  - "Laravel"
  - "Rust"
  - "Go"
  - "Laravel Rust"
  - "Laravel Go"
  - "Benchmarks"
  - "Open Source"
canonical: "https://madewithwhat.net/blog/laravel-rust-and-laravel-go/"
seoDescription: "Laravel Rust and Laravel Go entered beta on 1 and 2 December 2026. What ships, what the benchmark measured, and what 2,573 Laravel projects say is missing."
---

Laravel Rust and Laravel Go are two new official frameworks from the Laravel team: full-stack, MIT licensed, and written as idiomatic Rust and Go instead of being ported line by line from PHP. Taylor Otwell announced the first beta of Laravel Rust on 1 December 2026 and the first beta of Laravel Go a day later. Laravel for PHP continues alongside them. We checked the announcements, documentation, GitHub repositories and package registries on 9 December 2026, then compared what shipped with the 2,573 open-source projects in our [Laravel catalog](/laravel/).

## The short answer

- **What they are.** Two separate frameworks with the same feature list and one shared `laravel` CLI. Laravel Rust is built on Axum and Tokio; Laravel Go on Go's standard `net/http` package.
- **Status.** Both are 0.x betas. Each reached v0.3.0 on 8 December, and every minor release so far has carried breaking changes.
- **Speed.** In Laravel's own benchmark, Laravel Rust peaked at 1,774 requests per second and Laravel Go at 1,294, against 97 for Laravel PHP on the same instance size. The test app is two read-only JSON endpoints.
- **PHP.** Otwell's letter says: "Laravel PHP is not going anywhere, and it is not entering maintenance mode."
- **What is missing.** The package ecosystem, which is days old. 1,172 of the 2,573 projects in our Laravel catalog are libraries, nearly all of them PHP. The largest publisher among them, Spatie, has already started porting.

## Laravel Rust and Laravel Go: What was released, and when

| Fact | Laravel Rust | Laravel Go | Laravel PHP |
|---|---|---|---|
| First beta announced | 1 December 2026 | 2 December 2026 | Not a beta |
| Latest release on 9 December | v0.3.0 (8 December) | v0.3.0 (8 December) | v13.46.0 (8 December) |
| License | MIT | MIT | MIT |
| Runtime and minimum version | Rust 1.99, on Axum and Tokio | Go 1.27, on `net/http` and goroutines | PHP 8.3 for Laravel 13 |
| Package | `laravel-rust` on crates.io | `go.laravel.com` Go module | `laravel/framework` Composer package |
| Framework repository | laravel/rust-framework | laravel/go-framework | laravel/framework |
| GitHub stars, framework repository | 1,169 | 705 | 35,411 |
| Application skeleton | laravel/rust (3,007 stars) | laravel/go (1,952 stars) | laravel/laravel (85,509 stars) |
| Server-rendered views | MiniJinja templates | Go `html/template` | Blade |

GitHub lists laravel/rust-framework as created on 5 October 2026 and laravel/go-framework on 10 November. Otwell's letter says he built Laravel Rust "over the last two months" with "heavy use of cloud agents", and both announcements say the frameworks assume that "humans will increasingly neither write nor manually read application code at scale".

## What is in the box

The two announcements list the same components, from routing, typed validation, models and migrations to queues, mail, broadcasting, Inertia and OpenTelemetry tracing. The Rust post describes it as "near feature parity to Laravel PHP". Some specifics:

- **Databases.** PostgreSQL is the default for a new app, with MySQL, MariaDB and SQLite also supported.
- **Queues.** Drivers for the database, Redis, Amazon SQS and Laravel Cloud's managed queues.
- **Workflows.** Durable multi-step workflows run on the existing queue workers. The Rust post calls them "brand new in Laravel".
- **Real time.** A Reverb WebSocket server is included in each framework and started with `laravel reverb:start`.
- **Frontend.** The docs say a new application comes "set up with Inertia, React, TypeScript, Tailwind, and Vite Plus". Inertia also supports Vue and Svelte.
- **Coding agents.** Each skeleton repository ships an `AGENTS.md`, a `CLAUDE.md` and eight skill folders under `.agents/skills`, covering topics such as validation, queues, testing and upgrading.

### How Laravel Rust and Laravel Go differ

- **Laravel Rust** leans on macros and the type system, with attributes such as `#[model]` and `#[laravel::input]`. Its docs state that "Relationships are never lazy-loaded behind the scenes"; you load them up front with `with`.
- **Laravel Go** stays close to the standard library, "with no third-party web framework underneath". The announcement says your application is an `http.Handler` and that existing Go handlers and middleware plug in. Otwell describes it as trading some macro syntax and a little top-end speed for much faster compile times.

## How to install either one

One CLI now creates PHP, Rust and Go applications. The docs install it on macOS and Linux with `curl -fsSL https://laravel.com/install.sh | sh` and provide a PowerShell installer for Windows. It replaces the Composer-based [laravel/installer](/laravel/project/installer/), is itself written in Rust, and was at v0.5.2 on 7 December.

- `laravel new example-app --rust` or `laravel new example-app --go` creates the app. Without a flag the CLI asks which language you want, and PHP is the default.
- `laravel migrate` runs the migrations and `laravel dev` starts the development server.
- For production, run `npm run build`, then `cargo run --release` for Rust, or `go build -o app .` followed by `./app` for Go.
- You need Rust 1.99 or later, or Go 1.27 or later, plus Node.js and Git.

## The benchmark, read carefully

Laravel published its own benchmark on 1 December, written by Sam Rose and edited on 3 December to add Laravel Go, with a public repository of the test apps. Seven implementations of the same small API each ran on one Laravel Cloud instance with 1 vCPU and 4 GiB, backed by MySQL, while k6 ramped read-only traffic from 1 to 2,000 requests per second over 20 minutes. [Rocket](/rocket/) for Rust and Beego for Go were tested next to [Rails](/rails/) and [Django](/django/).

| Framework | Peak requests per second | CPU at a steady 50 requests per second | Median cold build on Laravel Cloud | Median wake from sleep |
|---|---|---|---|---|
| Laravel Rust | 1,774 | 4.2% | 3m 1s | 154 ms |
| Rocket | 1,623 | 4.4% | 2m 10s | 156 ms |
| Beego | 1,596 | 5.2% | 1m 6s | 154 ms |
| Laravel Go | 1,294 | 7.2% | 1m 4s | 184 ms |
| Rails | 253 | 20.5% | 53s | 259 ms |
| Django | 183 | 28.1% | 37s | 350 ms |
| Laravel PHP | 97 | 52.4% | 27s | 712 ms |

Five things to know before repeating the "18 times faster" headline:

- **It is a peak figure.** Each number is that framework's best 10-second window with no failed requests, and 1,774 divided by 97 is about 18.
- **The PHP baseline was not a slow setup.** The benchmark repository runs Laravel 13 on PHP 8.5, served by Octane on FrankenPHP.
- **The workload is tiny.** The database held 200 chirps and 10 authors, and the post itself says "results for more complex apps will be different".
- **The versions are already old.** The apps used Laravel Rust 0.1.0 and Laravel Go 0.1.1. Laravel Rust has since replaced its database driver layer.
- **Compiled languages pay at build time.** Laravel Rust had the longest cold build of the seven. On an M4 MacBook Pro a cold build took a median 19.4 seconds for Laravel Rust and 8.7 seconds for Laravel Go.

Our reading: most of the gain comes from the language and runtime, since Rocket and Beego land in the same range. At modest traffic the difference is CPU headroom, a hosting cost argument more than a user-facing one.

## What our catalog says is missing

Feature parity describes the framework, not the packages people install alongside it. In our catalog, 1,172 of the 2,573 Laravel projects are classified as libraries, and 1,162 of those list PHP among their languages. A Laravel Rust application is a Cargo project and a Laravel Go application is a Go module, so neither can install a Composer package.

| Gallery | Projects | Classified as libraries | Share |
|---|---|---|---|
| [Laravel](/laravel/) | 2,573 | 1,172 | 46% |
| [Symfony](/symfony/) | 922 | 439 | 48% |
| [Ruby on Rails](/rails/) | 1,142 | 486 | 43% |
| [Django](/django/) | 1,901 | 481 | 25% |
| [Rocket](/rocket/) | 79 | 15 | 19% |
| [Gin](/gin/) | 444 | 68 | 15% |
| [Actix Web](/actix-web/) | 105 | 14 | 13% |
| [Fiber](/fiber/) | 101 | 12 | 12% |

Batteries-included frameworks grow large package ecosystems, while the Go and Rust web framework galleries are mostly applications, APIs and templates. Laravel Rust and Laravel Go start with general-purpose crates and modules and almost nothing framework-specific.

### Spatie is already porting

Spatie is the largest publisher in our Laravel gallery with 138 records. On 9 December its GitHub organisation held 51 Rust repositories and 50 Go repositories, every one created since 28 October 2026, and a crates.io search for `spatie-laravel` returned 30 crates.

Matching by name, 26 of Spatie's 138 catalog records already have a repository with the same name plus `-rust`, and 25 have one ending in `-go`. They include counterparts of [laravel-permission](/laravel/project/laravel-permission/), [laravel-medialibrary](/laravel/project/laravel-medialibrary/) and [laravel-backup](/laravel/project/laravel-backup/). These ports are days old: the Rust port of laravel-permission had 10 GitHub stars, against 13,003 in our catalog for the PHP original. The other 112 Spatie records have no Rust counterpart by that name yet.

The first application in our catalog to move is [freek.dev](/laravel/project/freek-dev/), the blog of Spatie's Freek Van der Herten. Its README now says it is "built with `laravel-rust =0.1.0`" and uses "embedded MiniJinja templates rather than the skeleton's Inertia frontend".

### Livewire and Filament have no counterpart

Among the Laravel gallery's stack and topic labels, 120 projects mention Livewire, 93 mention Filament and 37 mention Inertia. The 0.x documentation of both new frameworks has pages for Inertia, views and templates, and none for Livewire or Blade. Inertia projects such as [Ping CRM](/laravel/project/pingcrm/) are closest in shape to what `laravel new` generates. Admin panels built on [Filament](/laravel/project/filament/), covered in our [Laravel admin panel comparison](/blog/filament-vs-laravel-nova-vs-backpack/), have no equivalent yet.

### Laravel-style frameworks already existed

Our [Gin gallery](/gin/) lists [Goravel](/gin/project/goravel/), a Go framework in Laravel's style whose repository dates from October 2021 and had 4,990 GitHub stars on 9 December. Our [Rust gallery](/rust/) lists [Suprnova](/rust/project/suprnova/), a Laravel-inspired full-stack framework. The official releases add the maintainer, the shared CLI and documentation, and Laravel Cloud integration.

## What does not change for PHP teams

Otwell's letter says both lines "will be developed in parallel" and that weekly releases will continue. So far they have: [laravel/framework](/laravel/project/framework/) tagged v13.46.0 and v12.76.0 on 8 December, the same day as both 0.3.0 betas. His stated reason for the new frameworks is a question: "how many ambitious, net-new projects in 2027 and beyond are going to choose PHP?"

## Beta risk: three minor versions in ten days

Both installation pages carry the same warning: "Releases before 1.0 may include breaking changes to APIs and configuration." The upgrade guides show what that has meant.

- **Laravel Rust 0.3.0** removed `laravel::db::sqlx`. The framework replaced sqlx with its own driver layer over `tokio-postgres`, `mysql_async` and `rusqlite`.
- **Both frameworks at 0.3.0** changed CSRF token mismatches to return 403 instead of 419.
- **Laravel Go 0.3.0** removed maintenance mode along with the `down` and `up` commands, and 0.2.0 listed six breaking API changes.
- **Open work.** GitHub counted 244 open issues and pull requests on laravel/rust-framework and 127 on laravel/go-framework on 9 December.

Laravel's launch post says of Laravel Rust: "we plan to call it stable after about six to eight weeks of feedback." Counted from 1 December, that points to mid or late January 2027. We found no equivalent statement for Laravel Go.

## Who should try which

- **Stay on Laravel PHP** if your application depends on Composer packages, Livewire or Filament.
- **Try Laravel Go** if your team already writes Go or values short builds. Our [Go gallery](/go/) shows what that ecosystem ships today.
- **Try Laravel Rust** if peak throughput and low CPU use matter most, and three-minute cold builds are acceptable.
- **Wait for 1.0** before putting either into production, and pin exact versions if you experiment now, as freek.dev does.

## FAQ

### Is Laravel moving from PHP to Rust?

No. Laravel Rust and Laravel Go are additional official frameworks. Taylor Otwell's letter of 1 December 2026 says Laravel PHP "is not entering maintenance mode", and laravel/framework released v13.46.0 on 8 December 2026.

### Can I use Composer packages in Laravel Rust or Laravel Go?

No. A Laravel Rust app depends on crates through Cargo and a Laravel Go app on Go modules. Spatie has begun publishing Rust and Go versions of some packages, but each is a separate port.

### Which is faster, Laravel Rust or Laravel Go?

In Laravel's own benchmark Laravel Rust peaked at 1,774 requests per second and Laravel Go at 1,294. Laravel Go built faster: a median 1m 4s cold build on Laravel Cloud against 3m 1s.

### Are they ready for production?

Both are 0.x betas whose documentation warns of breaking changes before 1.0. Three minor versions of Laravel Rust shipped between 29 November and 8 December 2026.

## How we counted

- **Catalog snapshot.** A `python3` script read the gallery data files scraped at 00:00 UTC on 10 December 2026, the evening of 9 December in the Americas. Library counts use the `category` field our pipeline assigns. Galleries have different star thresholds, so compare shares, not sizes.
- **Languages and labels.** The PHP count is the Laravel library records whose `langs` list includes PHP. Livewire, Filament and Inertia counts are case-insensitive matches in the `stack` and `topics` fields, so unlabelled use is missed.
- **Spatie.** We queried GitHub's search API for Rust and Go repositories owned by `spatie`, then counted catalog records by `spatie` whose repository name plus `-rust` or `-go` exists. Ports with other names are not counted.
- **Stars and releases.** Figures for the Laravel, Spatie and Goravel repositories come from the GitHub API on 9 December 2026. The 13,003 figure for laravel-permission is the catalog's and can lag GitHub.
- **Benchmark.** All benchmark numbers are Laravel's. We did not rerun them.

## Sources

- Laravel blog: [Introducing Laravel Rust](https://laravel.com/blog/introducing-laravel-for-rust)
- Laravel blog: [Introducing Laravel Go](https://laravel.com/blog/introducing-laravel-for-go)
- Laravel blog: [A letter to the Laravel community](https://laravel.com/blog/a-letter-to-the-laravel-community)
- Laravel blog: [Laravel Rust is here, and Laravel Cloud now runs your framework](https://laravel.com/blog/laravel-rust-and-laravel-cloud-for-every-framework)
- Laravel blog: [Laravel Rust: 18× the throughput of Laravel PHP](https://laravel.com/blog/laravel-rust-benchmark)
- Laravel Rust docs: [Installation](https://laravel.com/rust/docs/installation)
- Laravel Go docs: [Installation](https://laravel.com/go/docs/installation)
- Laravel Rust docs: [Documentation index](https://laravel.com/rust/docs)
- Laravel Go docs: [Documentation index](https://laravel.com/go/docs)
- GitHub: [laravel/rust-framework](https://github.com/laravel/rust-framework)
- GitHub: [laravel/rust](https://github.com/laravel/rust)
- GitHub: [laravel/go-framework](https://github.com/laravel/go-framework)
- GitHub: [laravel/go](https://github.com/laravel/go)
- GitHub: [Laravel Rust upgrade guide](https://github.com/laravel/rust-framework/blob/0.x/docs/upgrade.md)
- GitHub: [Laravel Go upgrade guide](https://github.com/laravel/go-framework/blob/0.x/docs/upgrade.md)
- GitHub: [Laravel Rust model relationships guide](https://github.com/laravel/rust-framework/blob/0.x/docs/model-relationships.md)
- GitHub: [Laravel Go views guide](https://github.com/laravel/go-framework/blob/0.x/docs/views.md)
- GitHub: [laravel/cli](https://github.com/laravel/cli)
- GitHub: [laravel/cli-releases](https://github.com/laravel/cli-releases/releases)
- GitHub: [laravel/laravel-framework-benchmarking-2026](https://github.com/laravel/laravel-framework-benchmarking-2026)
- GitHub: [laravel/framework releases](https://github.com/laravel/framework/releases)
- GitHub: [laravel/framework composer.json](https://github.com/laravel/framework/blob/13.x/composer.json)
- crates.io: [laravel-rust](https://crates.io/crates/laravel-rust)
- crates.io: [Search results for spatie-laravel](https://crates.io/search?q=spatie-laravel)
- pkg.go.dev: [go.laravel.com](https://pkg.go.dev/go.laravel.com)
- GitHub: [spatie/freek.dev](https://github.com/spatie/freek.dev)
- GitHub: [Spatie repositories written in Rust](https://github.com/search?q=org%3Aspatie+language%3ARust&type=repositories)
- GitHub: [Spatie repositories written in Go](https://github.com/search?q=org%3Aspatie+language%3AGo&type=repositories)
- GitHub: [goravel/goravel](https://github.com/goravel/goravel)
- GitHub: [eas4ai/suprnova](https://github.com/eas4ai/suprnova)
