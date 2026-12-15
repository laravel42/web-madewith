---
title: "Alternative PHP Cache (APC): What It Was, What Replaced It"
description: "Alternative PHP Cache (APC) was last released in 2012. See what replaced it, how OPcache and APCu differ, and what 52 open-source PHP projects use."
excerpt: "Alternative PHP Cache (APC) did two jobs: opcode caching and a user data cache. PHP now splits them between OPcache and APCu. We checked the official docs and scanned the 52 projects in our PHP gallery to see which cache backends real code calls."
slug: "alternative-php-cache"
date: "2026-12-15"
updated: "2026-12-15"
publishAt: "2026-12-15T16:24-06:00"
author: "MWW Editorial Team"
category: "Ecosystem Guide"
primaryTechnology: "PHP"
searchIntent: "informational"
primaryKeyphrase: "alternative php cache"
secondaryKeyphrases:
  - "APC PHP"
  - "APC vs APCu"
  - "APCu vs OPcache"
  - "PHP opcode cache"
  - "APC replacement PHP 8"
  - "apcu_fetch"
  - "PHP cache extension"
tags:
  - "PHP"
  - "Caching"
  - "APCu"
  - "OPcache"
  - "Performance"
  - "Open Source"
canonical: "https://madewithwhat.net/blog/alternative-php-cache/"
---
Alternative PHP Cache, usually shortened to APC, is a discontinued PHP extension that did two jobs at once: it cached compiled PHP code, and it gave scripts a shared-memory key-value store. Its last release is dated 3 September 2012, and its PECL page now says: "This package is not maintained anymore and has been superseded by APCu." If you searched for "alternative php cache" because a tutorial, a hosting panel or an old config file mentions APC, the practical answer is that PHP now splits those two jobs between OPcache and APCu.

Most pages about APC stop at that history. MadeWithWhat catalogs open-source projects by technology, so on 15 December 2026 we also read the source of all 52 projects in our [PHP gallery](/php/) to see which cache backends real PHP code calls today. Every version, date and default below was checked against php.net, PECL and GitHub the same day.

## The short answer

- **APC is gone, but both jobs survive.** Opcode caching moved to OPcache, bundled since PHP 5.5.0 (20 June 2013) and always built in as of PHP 8.5.0. User data caching moved to APCu, latest release 5.1.28 (7 December 2025).
- **The `apc_` functions do not exist on PHP 8.** APCu provides `apcu_` functions, and the apcu-bc module that mapped the old names is no longer supported as of PHP 8.0.0.
- **In our PHP gallery, 13 of 52 projects contain cache-backend code.** Redis (8 projects) and Memcached (7) appear more often than APCu (4), and the 2 projects with legacy `apc_` calls do not depend on them.
- **Choose by scope.** Keep OPcache on everywhere, use APCu for data one server can rebuild, and use Redis or Memcached when several servers must see the same value.

## What is Alternative PHP Cache (APC)?

Alternative PHP Cache (APC) is a PHP extension distributed through PECL, PHP's extension repository, which describes it as "a free, open, and robust framework for caching and optimizing PHP intermediate code". It combined two caches:

- **An opcode cache.** PHP compiles each script to intermediate code before running it. APC kept that compiled code in shared memory so later requests could skip the compile step.
- **A user cache.** Functions such as `apc_store()` and `apc_fetch()` let application code keep its own values in the same shared memory between requests.

The release dates tell the rest of the story.

| Date | What happened |
|---|---|
| 1 July 2003 | Oldest APC release listed on PECL (2.0) |
| 14 May 2011 | Last stable APC release (3.1.9) |
| 3 September 2012 | Last APC release of any kind (3.1.13, beta) |
| 20 June 2013 | PHP 5.5.0 ships with OPcache bundled |
| 20 November 2025 | PHP 8.5.0 makes OPcache a fixed part of every PHP build |
| 7 December 2025 | APCu 5.1.28, the latest release at the time of writing |

APCu started as a fork: the PHP manual says its first codebase, version 4.0.0, was forked from the head of the APC master branch, and the PECL changelog entry for 4.0.0 reads "All opcode caching abilities removed".

## Is Alternative PHP Cache still supported?

No. Three primary sources agree:

- **PECL.** The APC page carries the notice quoted above, and nothing has been released since 2012.
- **The PHP manual.** The old APC chapter at `php.net/manual/en/book.apc.php` returns a 404, while the APCu chapter is live.
- **The compatibility module.** apcu-bc let PHP 7 code keep calling `apc_` names on top of APCu, but the manual now warns: "As of PHP 8.0.0, apcu-bc is no longer supported."

That matters because every PHP branch supported today is PHP 8: php.net lists 8.2 (security fixes until 31 December 2026) through 8.6 (released 19 November 2026). Code that calls `apc_fetch()` has no supported extension behind it on any of them. APCu itself needs PHP 7.0.0 or newer and supports PHP 8 as of version 5.1.19.

## What replaced Alternative PHP Cache: OPcache and APCu

| Feature | APC | OPcache | APCu |
|---|---|---|---|
| Job | Opcode cache and user cache | Opcode cache | User cache |
| Status | Unmaintained, last release in 2012 | Part of PHP itself | Maintained, 5.1.28 released in December 2025 |
| How you get it | PECL package | Bundled since PHP 5.5.0, always built in as of 8.5.0 | Separate extension, package `apcu/apcu` |
| Function prefix | `apc_` | `opcache_` | `apcu_` |
| php.ini prefix | `apc.` | `opcache.` | `apc.` |
| License | PHP License 3.01 | Part of PHP | PHP License 3.01 |

### OPcache, the opcode half

The PHP manual describes OPcache in one sentence: "OPcache improves PHP performance by storing precompiled script bytecode in shared memory, thereby removing the need for PHP to load and parse scripts on each request." Since PHP 8.5.0 there is nothing to install: OPcache is always built into the PHP binary, and an old `zend_extension=opcache.so` line in php.ini now emits a warning. The `opcache.enable` and `opcache.enable_cli` settings still decide whether it is active. The defaults that matter:

- `opcache.enable=1` and `opcache.enable_cli=0`: on for web requests, off for the command line.
- `opcache.memory_consumption=128` (megabytes) and `opcache.max_accelerated_files=10000`.
- `opcache.validate_timestamps=1` with `opcache.revalidate_freq=2`: scripts are checked for changes every 2 seconds. With validation off, the manual says you must call `opcache_reset()` or `opcache_invalidate()`, or restart the web server, before file changes take effect.

### APCu, the user cache half

The manual's definition: "APCu is an in-memory key-value store for PHP. Keys are of type string and values can be any PHP variables." It has 14 functions. The core ones are `apcu_fetch()`, `apcu_store()` and `apcu_delete()`, plus `apcu_entry()`, which atomically fetches a key or runs a callback to generate and cache it (APCu 5.1.0 and later). The settings kept the old prefix: APCu is configured with `apc.` directives, and the defaults are `apc.enabled=1`, `apc.shm_size=32M`, `apc.ttl=0` and `apc.enable_cli=0`.

Three documented limits:

- **The command line is off by default.** The manual calls `apc.enable_cli` "Mostly for testing and debugging", and Symfony's docs note that APCu operations are specific to the PHP SAPI they run under, so a value stored from the CLI is not available to PHP-FPM.
- **Windows is per-process.** With a process-based SAPI the cache "will not be shared between different processes", the manual says.
- **Heavy write loads hurt it.** Symfony's APCu adapter page says: "Use of this adapter is discouraged in write/delete heavy workloads".

PECL now shows a "PECL is deprecated" banner pointing to PIE, the PHP Installer for Extensions. PIE installs extensions by Packagist name, and APCu is published as `apcu/apcu`, so the install command is `pie install apcu/apcu`.

### From APC calls to their modern equivalents

| Old APC call | Use today | Note |
|---|---|---|
| `apc_fetch()`, `apc_store()`, `apc_delete()`, `apc_inc()`, `apc_dec()`, `apc_cache_info()` | The same names with the `apcu_` prefix | User cache |
| `apc_clear_cache('user')` | `apcu_clear_cache()` | Takes no arguments |
| `apc_clear_cache()` | `opcache_reset()` | Resets the entire opcode cache |
| `apc_delete_file($file)` | `opcache_invalidate($file, true)` | Invalidates one script, and `true` forces it |

Every call in the left column still exists in code inside our gallery. The last two rows mirror SuiteCRM's `SugarCache` class, which calls the APC and OPcache functions side by side.

## What the 52 projects in our PHP gallery use

The [PHP gallery](/php/) lists 52 open-source PHP projects. We downloaded the default branch of each and searched every text file outside `vendor`, `node_modules` and `bower_components` for the cache APIs above. 13 projects matched at least one pattern, and 39 matched none.

| Cache API found in the project's own files | Projects (of 52) |
|---|---|
| Redis client | 8 |
| Memcache or Memcached client | 7 |
| OPcache functions | 5 |
| APCu functions | 4 |
| WinCache or XCache functions | 3 |
| Legacy APC functions | 2 |

What the matching code does, with star counts as stored in our catalog on 10 December 2026:

| Project | Stars | What its code does |
|---|---|---|
| [OpenCart](/php/project/opencart/) | 8,247 | Five cache drivers: APCu, file, Memcache, Memcached and Redis. The default `cache_engine` is `file`. |
| [SuiteCRM](/php/project/suitecrm/) | 5,895 | Nine cache backends, including APC, Memcached, Redis and WinCache. The APC one still calls `apc_store()`. |
| [Aimeos TYPO3](/php/project/aimeos-typo3/) | 1,571 | Calls `apcu_clear_cache()` when TYPO3 flushes its caches, if the `useAPC` setting is on. |
| [LikeShop](/php/project/likeshop/) | 1,558 | Bundles eight ThinkPHP cache drivers, including Redis, WinCache and XCache. The default type is `File`. |
| [LUYA](/php/project/luya/) | 800 | Its health command calls `opcache_reset()`. |
| [hyperf-admin](/php/project/hyperf-admin/) | 429 | Caches user records in Redis. |
| [Aisel](/php/project/aisel/) | 275 | Commits a generated Symfony bootstrap file whose class loader calls `apcu_fetch()`. |
| [AtroCore](/php/project/atrocore/) | 252 | Calls `opcache_invalidate()` after rewriting its config file, and has a Memcached storage. |
| [ClicShopping](/php/project/clicshopping/) | 65 | APCu for rate limiting and query caching, with file and Memcached alternatives. Also Redis and an OPcache reset. |
| [ddless-engine](/php/project/ddless-engine/) | 45 | Calls `opcache_invalidate()` after instrumenting a PHP file. |
| [Koreksubs-Makina](/php/project/koreksubs-makina/) | 24 | Bundles CodeIgniter 3.1.11, whose APC driver calls `apc_fetch()` and `apc_store()`. |

The other two matches are closer to documentation: [apostilas](/php/project/apostilas/) is a tutorial collection whose Laravel 8 sample apps carry the framework's stock cache config, and [webman-coroutine](/php/project/webman-coroutine/) only names Redis in its docs.

### Nothing in the gallery depends on APC

Two projects still contain `apc_` calls, and both are leftovers. [SuiteCRM](/php/project/suitecrm/) keeps a `SugarCacheAPC` backend that only activates when `function_exists("apc_store")` is true. Its composer.json requires PHP 8.1 or newer, where no supported extension defines that function, so the backend reports itself unusable. [Koreksubs-Makina](/php/project/koreksubs-makina/) simply commits CodeIgniter's `system` folder, APC driver included. The guard is why nothing breaks, and also why nobody notices that the cache is not running.

### APCu is always optional

The three applications that call APCu on purpose all check for it first. OpenCart tests `function_exists('apcu_cache_info')` and `ini_get('apc.enabled')`, ClicShopping's rate limiter falls back to a file when `apcu_fetch` is missing, and Aimeos checks `function_exists('apcu_clear_cache')`. OpenCart also shows how long the old name lingers: the comment beside `cache_engine` in its default config still lists `apc`, while the driver file is `apcu.php`.

### OPcache calls appear where code rewrites PHP files

Five projects call OPcache functions, and all five use them to drop stale code, not to tune performance. AtroCore invalidates a config file right after rewriting it atomically, ddless-engine invalidates each file it instruments, SuiteCRM has helpers that invalidate one file or reset everything, and LUYA and ClicShopping trigger a reset. The reason is the validation setting above: with `opcache.validate_timestamps` off, or inside the default 2-second window, PHP can keep serving the old compiled file. If your application writes PHP files at runtime, call `opcache_invalidate($path, true)` after the write, as AtroCore does.

### Applications reach for shared stores first

Redis (8 projects) and Memcached (7) outnumber APCu (4). Cache code also concentrates in applications: 5 of the 9 e-commerce projects in the gallery have it, against 2 of 17 libraries. [MineAdmin](/php/project/mineadmin/) matches none of our patterns, yet its composer.json requires `ext-redis` outright. Framework docs show the same drift: the Laravel 13 cache documentation covers Memcached, Redis, DynamoDB and database stores and no longer mentions APC, while the Laravel 8 sample apps inside apostilas still list `apc` as a supported driver.

More PHP applications live in the [OpenCart](/opencart/), [SuiteCRM](/suitecrm/), [Symfony](/symfony/) and [Laravel](/laravel/) galleries, and our [Symfony ecosystem map](/blog/symfony-ecosystem-map/) and [React and SuiteCRM stack guide](/blog/react-suitecrm-stack-guide/) cover two of those stacks in depth.

## How to choose a PHP cache today

| Situation | Use | Why |
|---|---|---|
| Any PHP site | OPcache | Part of PHP and on by default for web requests |
| One server, data that is cheap to rebuild | APCu | In-memory store inside PHP, with no extra service to run |
| Several servers or containers that must agree | Redis or Memcached | APCu memory belongs to one machine |
| Many writes and deletes, or CLI workers sharing data with the web | Redis or Memcached | The APCu limits listed above |
| No way to install extensions | File cache | What OpenCart and LikeShop ship as their default |

The PHP manual describes memcached as "a high-performance, distributed memory object caching system", and phpredis is the PHP extension behind the `ext-redis` requirement.

## Migrating away from APC: a checklist

- Search the codebase for `apc_` and rename user cache calls to `apcu_`.
- Replace opcode calls with `opcache_reset()` or `opcache_invalidate($file, true)`.
- Guard every APCu call with `function_exists()` or `apcu_enabled()`, and keep a fallback such as a file cache.
- Keep the `apc.` setting names in php.ini, and review `apc.shm_size`, which defaults to 32M.
- On PHP 8.5 or newer, delete any `zend_extension=opcache.so` line, and install APCu with `pie install apcu/apcu`. Do not add apcu-bc on PHP 8.
- Optionally let Composer cache class lookups in APCu with `composer dump-autoload --apcu`, which adds an APCu cache as a fallback for the class map.

## FAQ

### Is APC the same as APCu?

No. APC was an opcode cache and a user cache in one extension. APCu is the user cache only: its README says "APCu is APC stripped of opcode caching." Function names changed from `apc_` to `apcu_`, and the php.ini settings kept the `apc.` prefix.

### Do I still need APCu if OPcache is enabled?

They solve different problems: OPcache stores compiled scripts, and APCu stores your application's own values. OPcache is always present from PHP 8.5.0, while APCu is an extension that every project in our gallery treats as optional.

### Does Alternative PHP Cache work on PHP 8?

No supported version does. The last APC release dates from 2012, and the apcu-bc module that emulated its functions on PHP 7 is no longer supported as of PHP 8.0.0. Use APCu 5.1.19 or newer instead.

### How do I check whether OPcache and APCu are active?

Call `apcu_enabled()`, which returns whether APCu is usable in the current environment, and `opcache_get_status()`, which returns status information or false. Both caches are off on the command line by default, so test through the web server.

## How we counted

- **Data.** The 52 entries of our PHP gallery in the catalog snapshot of 10 December 2026, with stored star counts. Two entries resolve to the same GitHub repository, so 51 distinct repositories were scanned.
- **Scan.** On 15 December 2026 a python3 script streamed each default-branch tarball from the GitHub API and searched every text file up to 3 MB with regular expressions, without running any code.
- **Patterns.** Calls to `apcu_`, `apc_`, `opcache_`, WinCache and XCache functions, plus Redis and Memcached client usage such as `new Redis`, the Predis namespace and `new Memcached`.
- **Own files only.** Matches inside `vendor`, `node_modules` and `bower_components` are excluded. Framework code committed elsewhere, such as CodeIgniter's `system` folder, counts.
- **Limits.** A match means the code is present, not that the backend is enabled in production. Projects that reach a cache only through a framework abstraction, as MineAdmin does, are not counted, and 52 projects is a small sample of PHP.

## Sources

- PECL, APC package: [APC](https://pecl.php.net/package/APC)
- PECL, APCu package: [APCu](https://pecl.php.net/package/APCu)
- PECL, APCu changelog: [APCu Changelog](https://pecl.php.net/package-changelog.php?package=APCu)
- PECL, apcu_bc package: [apcu_bc](https://pecl.php.net/package/apcu_bc)
- PHP manual, APCu introduction: [APC User Cache](https://www.php.net/manual/en/book.apcu.php)
- PHP manual, APCu installation: [APCu Installation](https://www.php.net/manual/en/apcu.installation.php)
- PHP manual, APCu settings: [APCu Runtime Configuration](https://www.php.net/manual/en/apcu.configuration.php)
- PHP manual, APCu functions: [APCu Functions](https://www.php.net/manual/en/ref.apcu.php)
- PHP manual, OPcache introduction: [OPcache](https://www.php.net/manual/en/book.opcache.php)
- PHP manual, OPcache installation: [OPcache Installation](https://www.php.net/manual/en/opcache.installation.php)
- PHP manual, OPcache settings: [OPcache Runtime Configuration](https://www.php.net/manual/en/opcache.configuration.php)
- PHP manual, invalidating one script: [opcache_invalidate](https://www.php.net/manual/en/function.opcache-invalidate.php)
- PHP manual, Memcached: [Memcached](https://www.php.net/manual/en/book.memcached.php)
- php.net, PHP 5.5.0 release date: [PHP 5 ChangeLog](https://www.php.net/ChangeLog-5.php)
- php.net, branch support dates: [Supported Versions](https://www.php.net/supported-versions.php)
- APCu on GitHub: [krakjoe/apcu](https://github.com/krakjoe/apcu)
- APCu on Packagist: [apcu/apcu](https://packagist.org/packages/apcu/apcu)
- PIE on GitHub: [php/pie](https://github.com/php/pie)
- phpredis on GitHub: [phpredis/phpredis](https://github.com/phpredis/phpredis)
- Composer docs: [Autoloader optimization](https://getcomposer.org/doc/articles/autoloader-optimization.md)
- Symfony docs: [APCu Cache Adapter](https://symfony.com/doc/current/components/cache/adapters/apcu_adapter.html)
- Laravel docs: [Cache](https://laravel.com/docs/13.x/cache)
- OpenCart source, APCu driver: [upload/system/library/cache/apcu.php](https://github.com/opencart/opencart/blob/68eab1933d3181f0155940821e866f594babc8f2/upload/system/library/cache/apcu.php)
- OpenCart source, default config: [upload/system/config/default.php](https://github.com/opencart/opencart/blob/68eab1933d3181f0155940821e866f594babc8f2/upload/system/config/default.php)
- SuiteCRM source, APC backend: [include/SugarCache/SugarCacheAPC.php](https://github.com/SuiteCRM/SuiteCRM/blob/2da3c4684c4a7209522f4065b15296e84fb9f150/include/SugarCache/SugarCacheAPC.php)
- SuiteCRM source, opcode cache helpers: [include/SugarCache/SugarCache.php](https://github.com/SuiteCRM/SuiteCRM/blob/2da3c4684c4a7209522f4065b15296e84fb9f150/include/SugarCache/SugarCache.php)
- Aimeos TYPO3 source: [Classes/Base.php](https://github.com/aimeos/aimeos-typo3/blob/238f543890f8a50b0b0de4f5b39793a743b78558/Classes/Base.php)
- LikeShop source, ThinkPHP cache drivers: [server/thinkphp/library/think/cache/driver](https://github.com/likeadmin-likeshop/likeshop/tree/7536930c211da0cd9b3e88eb656ed13e4ee2c007/server/thinkphp/library/think/cache/driver)
- LUYA source: [core/console/commands/HealthController.php](https://github.com/luyadev/luya/blob/7602cf504e161dd1c75b2f3cd083901ad66b7638/core/console/commands/HealthController.php)
- AtroCore source: [app/Atro/Core/Utils/Config.php](https://github.com/atrocore/atrocore/blob/0d6655410821df1d612163a13140ddb3774023ae/app/Atro/Core/Utils/Config.php)
- ClicShopping source: [Core/ClicShopping/AI/Security/RateLimit.php](https://github.com/ClicShopping/ClicShopping/blob/282dc37889b254c0374d8fc05a08bc762b12e5ed/Core/ClicShopping/AI/Security/RateLimit.php)
- ddless-engine source: [src/debug.php](https://github.com/behindSolution/ddless-engine/blob/4c57515415e4bac6d58ef5046fb42b961fe5240f/src/debug.php)
- Koreksubs-Makina source, CodeIgniter APC driver: [system/libraries/Cache/drivers/Cache_apc.php](https://github.com/widibaka/Koreksubs-Makina/blob/d816d6e714c8647571880cc1c79f014a8b744a81/system/libraries/Cache/drivers/Cache_apc.php)
- MineAdmin source: [composer.json](https://github.com/mineadmin/MineAdmin/blob/8994428a0a72781c1782ebfda9511b296c3b9fa0/composer.json)
