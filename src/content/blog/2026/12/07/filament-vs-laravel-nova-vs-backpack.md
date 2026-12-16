---
title: "Filament vs Laravel Nova vs Backpack: Choosing a Laravel Admin Panel in 2026"
seoTitle: "Filament vs Nova vs Backpack: Laravel Admin Panels in 2026"
description: "Filament, Laravel Nova and Backpack compared on license, price, resources, customisation and multi-tenancy, with real open-source examples from our catalog."
excerpt: "Three Laravel admin panels checked against their docs and pricing pages on 7 December 2026, then measured against 2,574 open-source Laravel projects: which is free, which is paid, and which one open-source apps actually ship."
slug: "filament-vs-laravel-nova-vs-backpack"
date: "2026-12-07"
updated: "2026-12-07"
author: "MWW Editorial Team"
category: "Comparison"
primaryTechnology: "Laravel"
searchIntent: "commercial-investigation"
primaryKeyphrase: "Filament vs Laravel Nova vs Backpack"
secondaryKeyphrases:
  - "Laravel admin panel"
  - "Filament vs Nova"
  - "Backpack for Laravel pricing"
  - "Laravel Nova license"
  - "Filament multi-tenancy"
  - "open-source Laravel admin panel"
tags:
  - "Laravel"
  - "Comparison"
  - "Filament"
  - "Laravel Nova"
  - "Backpack"
  - "Admin Panels"
  - "Open Source"
canonical: "https://madewithwhat.net/blog/filament-vs-laravel-nova-vs-backpack/"
---
This comparison covers three Laravel admin panels: Filament, Laravel Nova and Backpack. They differ less in what they can put on screen than in what they cost, what you write when you extend them, and whether you are allowed to ship them inside your own product. We checked each product's documentation, pricing page and repository on 7 December 2026, then looked at how the three show up among the 2,574 open-source projects in our [Laravel catalog](/laravel/).

## The short answer

- **Filament** is free, MIT licensed, written in PHP on top of Livewire, and has multi-tenancy built in. It is the only one of the three that larger open-source applications in our catalog depend on.
- **Laravel Nova** is a paid, closed-source product from the Laravel team, extended with Vue. It fits a private back office where $99 per project is a small line item.
- **Backpack** is plain controllers, Blade views and Bootstrap, with an MIT core and paid add-ons. It suits teams who want the admin panel to look like the rest of their Laravel code.

## Comparison at a glance

| Criterion | Filament | Laravel Nova | Backpack for Laravel |
|---|---|---|---|
| Current major | 5 (v5.12.5, 6 December 2026) | 5 | 7 (7.1.27, 30 November 2026) |
| License | MIT | Commercial, closed source | MIT core, paid closed-source PRO add-on |
| Price | Free | $99 one project, $299 unlimited | Free core, bundles from €89 per project, PRO alone €449 |
| Laravel | 11.28 or later, 12, 13 | 10.x to 13.x | 12.x or 13.x |
| PHP | 8.2 or later | 8.1 or later | Nothing beyond what Laravel needs |
| UI stack | Livewire 4, Alpine.js, Tailwind CSS | Vue 3.5, Inertia.js 2 | Blade, Bootstrap themes (Tabler, CoreUI) |
| Unit of work | Resource class with schema and table classes | Resource class with a `fields` method | CrudController with operation traits |
| Multi-tenancy | Built into the panel | No docs page, use a package | No docs page, use scopes and middleware |
| Install | Public Composer package | Private Composer repository and license key | Public Composer package |

## Licensing and price

### Filament: MIT and free

Filament is MIT licensed and installs from a public Composer package with no license key. Its docs say hundreds of community plugins exist, most of them free and some premium ones for sale. Version 5.0.0 was tagged on 16 January 2026, five months after 4.0.0, and the v3, v4 and v5 lines all received releases on 6 December 2026. The support policy gives the previous major one year of bug fixes, with security fixes planned for at least two years.

### Laravel Nova: paid, per project

Nova costs $99 for a single-project license and $299 for unlimited projects. Both are one-time purchases with a year of updates; renewing costs $79 or $249 per year, and an unrenewed license keeps working on the version you have. There is no free trial, only a hosted demo and a 15-day refund policy.

Three terms in the docs and FAQ decide whether Nova fits:

- Nova is installed from a private Composer repository using your account email and license key, and production use needs a license key plus a registered production URL. Local domains such as `.test` and common staging subdomains are not checked.
- A project is one installed instance of Nova. The FAQ says a single license does not cover multi-tenant sites that run several copies of Nova, and that an unlimited license does not extend to your clients, who need their own.
- Nova is not meant to be bundled with another product or service. Code you write for Nova, such as tools, cards and fields, is yours to share or sell.

### Backpack: MIT core, paid add-ons

In v5 Backpack open-sourced its CRUD package and moved the advanced features to a paid add-on. The v7 docs call the result open-core: `backpack/crud` is MIT licensed, and `backpack/pro` is closed source under a EULA.

The pricing page lists the free tier (the core plus more than 20 free add-ons) and three paid bundles for one project: Silver at €89 plus tax with PRO, Gold at €199 plus tax with every premium add-on, and Diamond from €999. Unlimited-project versions cost more. Bundles renew yearly, and cancelling keeps your access to the versions released while you paid. PRO can also be bought alone for €449, covering unlimited projects with 12 months of updates.

List filters, export buttons, the details row and the Clone, BulkClone, BulkDelete, Fetch and InlineCreate operations all need PRO. The free core covers List, Create, Update, Show, Delete, Reorder and Revise with 28 field types and 28 column types.

## How each one builds resources and forms

**Filament.** Running `php artisan make:filament-resource Customer` generates a resource class, page classes for list, create and edit, a form schema class and a table class. Adding `--generate` fills the form and table from the model's database columns. Those pages are full-page Livewire components, and the interface is declared as PHP configuration objects, an approach Filament calls server-driven UI.

**Nova.** Running `php artisan nova:resource Post` creates a class in `app/Nova` that points at an Eloquent model and returns its fields from a `fields` method. Actions, filters, lenses and metrics are separate classes registered on the resource. Nova 5 added tab panels on detail and form pages, plus optional policy classes used only for Nova, generated with `php artisan nova:policy`.

**Backpack.** Running `php artisan backpack:crud tag` generates a controller, a request class, a route and a sidebar item for an existing model, and `php artisan backpack:build` does the same for every model. The controller extends `CrudController` and pulls in each operation as a trait, so overriding one means defining a method with the same name. Version 7 added datatable and dataform components that can be placed in any custom view, and lifecycle hooks around each operation.

## Customisation: Livewire, Vue or Blade

**Filament** keeps you in PHP and Blade. A custom page is a class and a Blade view created with `make:filament-page`, styling is done by overriding Filament's CSS classes with Tailwind, and the form and table builders also work in Livewire components outside a panel. The cost is the dependency: Filament 5 requires Livewire 4, so the panel version and your Livewire version move together.

**Nova** extends through Vue. A custom tool is a single-file Vue component scaffolded by `nova:tool`, and a custom field is three Vue components scaffolded by `nova:field`. Both are generated as local Composer packages with their own NPM dependencies and compiled assets, and Nova's requirements list Node.js 18 or later, NPM 9 and Laravel Mix 6. The docs describe the interface as an isolated part of your application, with built-in branding options for the logo and colour.

**Backpack** is the most conventional. Each theme is a Composer package of Blade files, and a view-namespace fallback in `config/backpack/ui.php` lets you override one Blade file at a time in a child theme. Three official themes exist: Tabler on Bootstrap 5, CoreUI v4 and CoreUI v2.

## Ecosystem and plugins

We counted catalog repositories named after each panel and read each `composer.json` for the major version it supports.

| Measure | Filament | Laravel Nova | Backpack |
|---|---|---|---|
| Catalog records that mention it | 133 | 63 | 5 |
| Repositories named after it | 58, plus the framework | 38 | 0, plus 2 official repositories |
| Declare support for the current major | 43 of 58 | 18 of 38 | 1 of 1 add-on |
| Stop at an older major | 14 | 8 | 0 |
| No usable version constraint | 1 | 12 | 0 |

Filament's package ecosystem is larger and more current. The best-known entry is [Filament Shield](/laravel/project/filament-shield/) (2,824 stars in the catalog), which accepts Filament 4 or 5. Of the 14 Filament-named repositories that have fallen behind, 11 stop at v3 and 3 at v2.

Nova's packages are older. The most-starred Nova-named package in the catalog, [nova-tabs](/laravel/project/nova-tabs/) (464 stars), still requires Nova `^4.12`, while Nova 5 now ships tab panels itself. Packages that have kept up include [Laravel Nova Excel](/laravel/project/laravel-nova-excel/), which accepts Nova 4 or 5, and Spatie's [nova-backup-tool](/laravel/project/nova-backup-tool/), which requires Nova 5. Tighten's [Nova Packages](/laravel/project/novapackages/) directory is also listed.

Backpack's ecosystem is mostly first-party. The catalog holds the [CRUD core](/laravel/project/crud/) (3,374 stars) and the official [PermissionManager](/laravel/project/permissionmanager/) add-on (565 stars), which supports Backpack 6 and 7. The documentation lists further free add-ons for settings, pages, menus, files, logs and backups.

## Multi-tenancy

**Filament** is the only one with tenancy in the panel itself. You pass a tenant model to the panel with `->tenant(Team::class)` and implement `HasTenants` on the user model. From that you get a tenant switcher, registration and profile pages, tenant-aware URLs by path prefix or by domain through `tenantDomain()`, and billing through an official Laravel Spark provider. The docs state the limits: the feature assumes users belong to many tenants (for one tenant per user they recommend plain global scopes and observers), automatic scoping covers only models with a tenant-aware resource in the panel, and security remains your responsibility.

**Nova** has no tenancy page in its documentation index. The docs only say that a wildcard subdomain can be registered as the production URL for multi-tenant setups, and that one license does not cover several running copies of Nova. Tenancy itself comes from a package: Tenancy for Laravel, in the catalog as [archtechx/tenancy](/laravel/project/tenancy/) (4,389 stars), documents how to run Nova in either the central or the tenant part of an application.

**Backpack** has no tenancy page in its v7 documentation menu either. Since a CRUD panel is a controller over an Eloquent model, our reading is that tenancy is whatever your global scopes and middleware enforce. The one third-party Backpack application in the catalog, a [school management system](/laravel/project/school-management-system-tayyibyasin7860/) last pushed in 2020, describes itself as multi-tenant and runs on `backpack/crud ^3.6`.

## What open-source projects actually ship

Text search misses projects that never name their admin panel, so we also read the root `composer.json` of every catalog project with 500 or more stars. Of 584 such projects, 563 have one. The result is lopsided:

- 19 require `filament/filament`.
- 0 require `laravel/nova`.
- 2 require a `backpack/*` package, and both belong to Backpack itself.

Nova's zero is a licensing result, not a quality one. An open-source application cannot bundle Nova, and anyone installing it would need their own license key, so Nova lives in private repositories that a catalog like ours cannot see.

Filament shows up in three ways. In the first, the whole product is a set of Filament panels: [Aureus ERP](/laravel/project/aureuserp/) (12,337 stars) registers admin, customer and point-of-sale panels, the [Pelican](/laravel/project/panel-pelican-dev/) game server panel registers admin, app and server panels, and the CRM [Relaticle](/laravel/project/relaticle/) follows the same pattern. In the second, Filament is the back office behind a separate front end: [solidtime](/laravel/project/solidtime/) (9,163 stars) has about 450 Vue components and one Filament admin panel, while [laravel.io](/laravel/project/laravel-io/), [Pinkary](/laravel/project/pinkary-com/) and [Paymenter](/laravel/project/paymenter/) each keep an admin panel beside their own front end. In the third, Filament is the admin layer of a package or starter kit, as in the e-commerce package [Lunar](/laravel/project/lunar/) and the SaaS starter kit [Wave](/laravel/project/wave/).

The same 19 projects show what Filament's release pace costs:

| Filament major required | Catalog projects with 500 or more stars |
|---|---|
| 5 | Aureus ERP, solidtime, Wave, [Speedtest Tracker](/laravel/project/speedtest-tracker/), laravel.io, Pelican, Paymenter, Pinkary, Relaticle, [Simple CMS](/laravel/project/simple-cms/), [Ploi Roadmap](/laravel/project/roadmap/) |
| 4 or 5 | Filament Shield |
| 4 | Lunar, [Shopper](/laravel/project/shopper/), [Discount Bandit](/laravel/project/discount-bandit/) |
| 3 | [ERPSAAS](/laravel/project/erpsaas/), [Lakasir](/laravel/project/lakasir/), [Filament Starter](/laravel/project/filament-starter/) |
| 2 | [Project Management](/laravel/project/project-management/) |

Eleven of the 19 are on v5 less than a year after its release, which suggests the upgrade path works; Filament ships an automated upgrade script for v5. Seven are one to three majors behind, so plan upgrade time into any Filament project.

## Who each panel fits

**Choose Filament** if you are building something you will distribute or open-source, a SaaS where users belong to teams, or an internal tool in a team that already uses Livewire. Check that the plugins you depend on support the major you install.

**Choose Nova** if the panel is a private back office, your developers are comfortable in Vue, and you value a product maintained by the Laravel team. Budget for a license per project and per client, and rule it out for anything you plan to redistribute.

**Choose Backpack** if you want admin code that reads like standard Laravel MVC with Blade and Bootstrap, and you would rather override a controller method than learn a component model. Confirm early whether you need PRO, because list filters and exports are on the paid side.

## How we found the examples

We used the Laravel catalog snapshot of 7 December 2026 (2,574 project records) and two scripts.

1. **Text search.** A case-insensitive, whole-word search for `filament` or `filamentphp`, `nova` and `backpack` across every field of every record gave 133, 63 and 5 matches. Read by hand: one Filament match is a false positive about 3D-printing filament, all 63 Nova matches mean Laravel Nova, and the five Backpack matches are two official repositories, one application, one repository with a `laravel-backpack` topic that does not require the package, and one passing mention.
2. **Dependency check.** We read the root `composer.json` on the default branch of the 584 records with 500 or more stars, and of the 97 repositories named after Filament or Nova, looking for `filament/*`, `laravel/nova` and `backpack/*`.
3. **Limits.** Eight of the 19 Filament dependents never mention Filament in their catalog fields, so text counts understate real use. The dependency check skips projects under 500 stars and dependencies declared outside the root `composer.json`. Star counts are the catalog's and can lag GitHub.

## Sources

- Filament docs: [Installation](https://filamentphp.com/docs/5.x/introduction/installation)
- Filament docs: [Overview](https://filamentphp.com/docs/5.x/introduction/overview)
- Filament docs: [Version support policy](https://filamentphp.com/docs/5.x/introduction/version-support-policy)
- Filament docs: [Resources](https://filamentphp.com/docs/5.x/resources/overview)
- Filament docs: [Custom resource pages](https://filamentphp.com/docs/5.x/resources/custom-pages)
- Filament docs: [Multi-tenancy](https://filamentphp.com/docs/5.x/users/tenancy)
- Filament docs: [Upgrade guide](https://filamentphp.com/docs/5.x/upgrade-guide)
- Filament GitHub: [Releases](https://github.com/filamentphp/filament/releases)
- Filament GitHub: [License](https://github.com/filamentphp/filament/blob/5.x/LICENSE.md)
- Filament GitHub: [Support package composer.json](https://github.com/filamentphp/filament/blob/5.x/packages/support/composer.json)
- Laravel Nova: [Product and pricing page](https://nova.laravel.com/)
- Nova docs: [Installation and license keys](https://nova.laravel.com/docs/v5/installation)
- Nova docs: [Release notes](https://nova.laravel.com/docs/v5/releases)
- Nova docs: [Licensing FAQ](https://nova.laravel.com/docs/kb/faq)
- Nova docs: [Resources](https://nova.laravel.com/docs/v5/resources/the-basics)
- Nova docs: [Custom tools](https://nova.laravel.com/docs/v5/customization/tools)
- Nova docs: [Custom fields](https://nova.laravel.com/docs/v5/customization/fields)
- Nova docs: [Documentation index](https://nova.laravel.com/docs/llms.txt)
- Backpack: [Pricing](https://backpackforlaravel.com/pricing)
- Backpack docs: [Introduction and license](https://backpackforlaravel.com/docs/7.x/introduction)
- Backpack docs: [Installation](https://backpackforlaravel.com/docs/7.x/installation)
- Backpack docs: [Free vs paid features](https://backpackforlaravel.com/docs/7.x/features-free-vs-paid)
- Backpack docs: [CRUD basics](https://backpackforlaravel.com/docs/7.x/crud-basics)
- Backpack docs: [Themes](https://backpackforlaravel.com/docs/7.x/base-themes)
- Backpack docs: [Release notes](https://backpackforlaravel.com/docs/7.x/release-notes)
- Backpack GitHub: [CRUD releases](https://github.com/Laravel-Backpack/CRUD/releases)
- Backpack GitHub: [CRUD license](https://github.com/Laravel-Backpack/CRUD/blob/main/LICENSE.md)
- Backpack GitHub: [CRUD composer.json](https://github.com/Laravel-Backpack/CRUD/blob/main/composer.json)
- Backpack GitHub: [PermissionManager composer.json](https://github.com/Laravel-Backpack/PermissionManager/blob/main/composer.json)
- Tenancy for Laravel docs: [Nova integration](https://tenancyforlaravel.com/docs/v3/integrations/nova)
- Example: [Aureus ERP composer.json](https://github.com/aureuserp/aureuserp/blob/master/composer.json)
- Example: [Pelican composer.json](https://github.com/pelican-dev/panel/blob/main/composer.json)
- Example: [solidtime composer.json](https://github.com/solidtime-io/solidtime/blob/main/composer.json)
- Example: [nova-tabs composer.json](https://github.com/eminiarts/nova-tabs/blob/master/composer.json)
- Example: [School Management System composer.json](https://github.com/Tayyibyasin7860/School-Management-System/blob/master/composer.json)
