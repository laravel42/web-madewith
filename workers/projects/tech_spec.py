"""What counts as evidence that a repository is built with (or for) a gallery's
technology. Used by classify_tech.py.

Per slug:
  npm / pip / composer / gem / go / cargo / maven / hex
        exact dependency names; a trailing "/" or "*" makes it a prefix
        ("@angular/" matches @angular/core, "langchain-*" matches langchain-openai)
  composer_types  composer.json "type" values (wordpress-plugin, magento2-module…)
  files           config files at the root or in an app sub-directory
                  ("*.info.yml" style globs allowed)
  langs           languages a real project of this kind is written in
                  (empty = any: AI tools are used from every language)
  orgs            official GitHub owners
  text            words that, in README/description, point at real usage
                  (install commands are matched separately from the packages)
  server          back-end framework: a dev-only dependency (test helper) counts little
  ecosystem       which manifest proves membership when present: if a repo has
                  a manifest of this ecosystem but no matching dependency, that
                  is evidence AGAINST it ("npm", "composer", "pip", …)
"""
from __future__ import annotations

JS = ["JavaScript", "TypeScript"]
PY = ["Python", "Jupyter Notebook"]
PHP = ["PHP", "Blade", "Hack"]

SPEC: dict[str, dict] = {
    # ---- back-end frameworks ----
    "laravel": {"composer": ["laravel/framework", "laravel/", "illuminate/"], "files": ["artisan"],
                "langs": PHP + ["Blade"], "orgs": ["laravel"], "ecosystem": "composer"},
    "symfony": {"composer": ["symfony/framework-bundle", "symfony/symfony", "symfony/flex"], "files": ["symfony.lock"],
                "langs": PHP + ["Twig"], "orgs": ["symfony"], "ecosystem": "composer"},
    "django": {"pip": ["django", "djangorestframework", "django-*"], "files": ["manage.py"],
               "langs": PY + ["HTML"], "orgs": ["django"], "ecosystem": "pip"},
    "rails": {"gem": ["rails", "railties"], "files": ["config.ru", "bin/rails"], "langs": ["Ruby", "HTML"],
              "orgs": ["rails"], "ecosystem": "gem"},
    "spring-boot": {"maven": ["spring-boot", "org.springframework.boot"], "langs": ["Java", "Kotlin"],
                    "orgs": ["spring-projects"], "ecosystem": "maven"},
    "aspnet-core": {"files": ["*.sln", "*.csproj", "global.json"], "langs": ["C#", "F#"], "orgs": ["dotnet"],
                    "text": ["asp.net core", "aspnetcore", "dotnet run"]},
    "express": {"server": True, "npm": ["express"], "langs": JS, "orgs": ["expressjs"], "ecosystem": "npm"},
    "nestjs": {"server": True, "npm": ["@nestjs/"], "files": ["nest-cli.json"], "langs": JS, "orgs": ["nestjs"], "ecosystem": "npm"},
    "fastify": {"server": True, "npm": ["fastify", "@fastify/"], "langs": JS, "orgs": ["fastify"], "ecosystem": "npm"},
    "hono": {"server": True, "npm": ["hono", "@hono/"], "langs": JS, "orgs": ["honojs"], "ecosystem": "npm"},
    "koa": {"server": True, "npm": ["koa", "@koa/"], "langs": JS, "orgs": ["koajs"], "ecosystem": "npm"},
    "fastapi": {"pip": ["fastapi"], "langs": PY, "orgs": ["fastapi", "tiangolo"], "ecosystem": "pip"},
    "flask": {"pip": ["flask", "flask-*"], "langs": PY + ["HTML"], "orgs": ["pallets"], "ecosystem": "pip"},
    "gin": {"go": ["github.com/gin-gonic/gin"], "langs": ["Go"], "orgs": ["gin-gonic"], "ecosystem": "go"},
    "fiber": {"go": ["github.com/gofiber/fiber"], "langs": ["Go"], "orgs": ["gofiber"], "ecosystem": "go"},
    "actix-web": {"cargo": ["actix-web", "actix-"], "langs": ["Rust"], "orgs": ["actix"], "ecosystem": "cargo"},
    "rocket": {"cargo": ["rocket", "rocket_"], "langs": ["Rust"], "orgs": ["rwf2", "sergiobenitez"], "ecosystem": "cargo"},
    "phoenix": {"hex": ["phoenix", "phoenix_"], "langs": ["Elixir", "HEEx"], "orgs": ["phoenixframework"], "ecosystem": "hex"},

    # ---- front-end frameworks / meta-frameworks ----
    "next": {"npm": ["next"], "files": ["next.config.js", "next.config.mjs", "next.config.ts"], "langs": JS + ["MDX"],
             "orgs": ["vercel"], "ecosystem": "npm"},
    "nuxt": {"npm": ["nuxt", "nuxt3", "@nuxt/"], "files": ["nuxt.config.ts", "nuxt.config.js", "nuxt.config.mjs"],
             "langs": JS + ["Vue"], "orgs": ["nuxt"], "ecosystem": "npm"},
    "astro": {"npm": ["astro", "@astrojs/"], "files": ["astro.config.mjs", "astro.config.ts", "astro.config.js"],
              "langs": JS + ["Astro", "MDX"], "orgs": ["withastro"], "ecosystem": "npm"},
    "sveltekit": {"npm": ["@sveltejs/kit"], "files": ["svelte.config.js", "svelte.config.ts"],
                  "langs": JS + ["Svelte"], "orgs": ["sveltejs"], "ecosystem": "npm"},
    "react": {"npm": ["react", "react-dom", "react-native", "@types/react"], "langs": JS + ["MDX"],
              "orgs": ["facebook", "reactjs"], "ecosystem": "npm"},
    "vue": {"npm": ["vue", "@vue/", "nuxt"], "langs": JS + ["Vue"], "orgs": ["vuejs"], "ecosystem": "npm"},
    "angular": {"npm": ["@angular/", "angular"], "files": ["angular.json", ".angular-cli.json"],
                "langs": JS + ["HTML", "SCSS"], "orgs": ["angular"], "ecosystem": "npm"},
    "svelte": {"npm": ["svelte", "@sveltejs/"], "langs": JS + ["Svelte"], "orgs": ["sveltejs"], "ecosystem": "npm"},
    "solidjs": {"npm": ["solid-js", "@solidjs/", "solid-start"], "langs": JS, "orgs": ["solidjs"], "ecosystem": "npm"},
    "alpine": {"npm": ["alpinejs", "@alpinejs/"], "langs": JS + ["HTML", "PHP", "Blade", "CSS"],
               "orgs": ["alpinejs"], "text": ["x-data", "alpine.js", "alpinejs"], "ecosystem": "npm"},
    "jquery": {"npm": ["jquery"], "langs": JS + ["HTML", "CSS", "PHP"], "orgs": ["jquery"],
               "text": ["jquery"], "ecosystem": "npm"},
    "ionic": {"npm": ["@ionic/"], "files": ["ionic.config.json"], "langs": JS + ["HTML", "SCSS", "Vue"],
              "orgs": ["ionic-team"], "ecosystem": "npm"},
    "preact": {"npm": ["preact", "@preact/"], "langs": JS, "orgs": ["preactjs"], "ecosystem": "npm"},
    "qwik": {"npm": ["@builder.io/qwik", "@qwik.dev/"], "langs": JS + ["MDX"], "orgs": ["qwikdev", "builderio"],
             "ecosystem": "npm"},
    "lit": {"npm": ["lit", "lit-element", "lit-html", "@lit/", "@lit-labs/"], "langs": JS, "orgs": ["lit"],
            "ecosystem": "npm"},

    # ---- CMS / content platforms ----
    "wordpress": {"composer": ["johnpbloch/wordpress", "roots/wordpress", "wpackagist-plugin/", "wpackagist-theme/"],
                  "composer_types": ["wordpress-plugin", "wordpress-theme", "wordpress-muplugin"],
                  "files": ["wp-config.php", "wp-content/", ".wp-env.json", "functions.php", "readme.txt"],
                  "langs": PHP + ["JavaScript", "CSS", "HTML"],
                  "orgs": ["wordpress", "automattic", "wp-cli", "woocommerce", "humanmade", "10up", "roots",
                           "wpmetabox", "wpbp", "wordpress-mobile"],
                  # The ecosystem's own names: a WooCommerce gateway or a WP-CLI
                  # command is WordPress work even when it never says "WordPress".
                  "text": ["wp", "woocommerce", "gutenberg", "acf", "advanced custom fields", "wpackagist",
                           "elementor", "divi", "bricks builder", "genesis framework", "timber", "cmb2",
                           "buddypress", "bbpress", "multisite", "block theme", "full site editing",
                           "roots/sage", "roots sage", "sage9", "sage 9", "sage 10", "acorn", "bedrock", "mainwp",
                           "gravity forms", "frontity", "contact form 7", "easy digital downloads", "edd",
                           "meta box", "generateblocks", "generatepress", "themosis", "eightshift",
                           "-wp", "wp-", "woo-"],
                  # The "wordpress" topic is stuffed onto hosting scripts, other
                  # CMSs and SEO lists: without a file, dependency or one of the
                  # words above it does not make a repo a WordPress project.
                  "topic_alone": False},
    "drupal": {"composer": ["drupal/"], "composer_types": ["drupal-module", "drupal-theme", "drupal-profile"],
               "files": ["*.info.yml"], "langs": PHP + ["Twig"], "orgs": ["drupal"], "ecosystem": "composer"},
    "joomla": {"composer": ["joomla/"], "composer_types": ["joomla-component", "joomla-module", "joomla-plugin"],
               "langs": PHP, "orgs": ["joomla", "joomla-extensions"], "text": ["joomla"]},
    "strapi": {"npm": ["@strapi/", "strapi"], "langs": JS, "orgs": ["strapi"], "ecosystem": "npm"},
    "directus": {"npm": ["directus", "@directus/"], "langs": JS + ["Vue"], "orgs": ["directus"], "ecosystem": "npm"},
    "ghost": {"npm": ["ghost", "@tryghost/", "gscan"], "files": ["default.hbs", "post.hbs"],
              "langs": JS + ["Handlebars", "CSS"], "orgs": ["tryghost"], "text": ["ghost theme", "ghost cms"]},
    "octobercms": {"composer": ["october/"], "composer_types": ["october-plugin", "october-theme"],
                   "files": ["Plugin.php", "theme.yaml"], "langs": PHP, "orgs": ["octobercms"]},
    "statamic": {"composer": ["statamic/"], "composer_types": ["statamic-addon"], "langs": PHP + ["Vue"],
                 "orgs": ["statamic"], "ecosystem": "composer"},
    "payload": {"npm": ["payload", "@payloadcms/"], "files": ["payload.config.ts", "payload.config.js"],
                "langs": JS, "orgs": ["payloadcms"], "ecosystem": "npm"},
    "twill": {"composer": ["area17/twill"], "langs": PHP + ["Vue"], "orgs": ["area17"], "ecosystem": "composer"},

    # ---- commerce ----
    "magento": {"composer": ["magento/"], "composer_types": ["magento2-module", "magento2-theme", "magento-module"],
                "files": ["registration.php"], "langs": PHP + ["JavaScript", "HTML", "Less"], "orgs": ["magento"]},
    "prestashop": {"composer": ["prestashop/"], "composer_types": ["prestashop-module"], "langs": PHP + ["Smarty"],
                   "orgs": ["prestashop"], "text": ["prestashop"]},
    "woocommerce": {"composer": ["woocommerce/"], "langs": PHP + ["JavaScript"], "orgs": ["woocommerce"],
                    "text": ["woocommerce"]},
    "shopware": {"composer": ["shopware/"], "composer_types": ["shopware-platform-plugin", "shopware-plugin"],
                 "langs": PHP + ["Twig", "JavaScript"], "orgs": ["shopware"], "ecosystem": "composer"},
    "bagisto": {"composer": ["bagisto/", "webkul/"], "langs": PHP + ["Blade", "Vue"], "orgs": ["bagisto"],
                "text": ["bagisto"]},
    "saleor": {"pip": ["saleor"], "npm": ["@saleor/"], "langs": PY + JS, "orgs": ["saleor"], "text": ["saleor"]},
    "medusa": {"npm": ["@medusajs/", "medusa-"], "files": ["medusa-config.js", "medusa-config.ts"], "langs": JS,
               "orgs": ["medusajs"], "ecosystem": "npm"},
    "opencart": {"langs": PHP + ["Twig"], "orgs": ["opencart"], "text": ["opencart"]},

    # ---- business apps ----
    "odoo": {"pip": ["odoo"], "files": ["__manifest__.py", "__openerp__.py"], "langs": PY + ["JavaScript", "XML"],
             "orgs": ["odoo", "oca"], "text": ["odoo"]},
    "erpnext": {"pip": ["frappe", "erpnext"], "files": ["hooks.py"], "langs": PY + ["JavaScript"],
                "orgs": ["frappe"], "text": ["erpnext", "frappe"]},
    "suitecrm": {"langs": PHP, "orgs": ["salesagility"], "text": ["suitecrm"]},
    "espocrm": {"composer": ["espocrm/"], "langs": PHP + ["JavaScript"], "orgs": ["espocrm"], "text": ["espocrm"]},
    "dolibarr": {"langs": PHP, "orgs": ["dolibarr"], "text": ["dolibarr"]},
    "twenty-crm": {"npm": ["twenty-"], "langs": JS, "orgs": ["twentyhq"], "text": ["twenty"]},
    "vtiger": {"langs": PHP, "orgs": ["vtiger"], "text": ["vtiger"]},
    "monica": {"langs": PHP, "orgs": ["monicahq"], "text": ["monica"]},

    # ---- AI tooling (used from any language: no language gate, no ecosystem veto) ----
    "ollama": {"npm": ["ollama", "ollama-ai-provider"], "pip": ["ollama", "langchain-ollama", "llama-index-llms-ollama"],
               "go": ["github.com/ollama/ollama"], "cargo": ["ollama-rs"], "files": ["Modelfile"], "orgs": ["ollama"],
               "text": ["ollama"]},
    "langchain": {"npm": ["langchain", "@langchain/"], "pip": ["langchain", "langchain-*", "langgraph", "langgraph-*"],
                  "go": ["github.com/tmc/langchaingo"], "orgs": ["langchain-ai"], "text": ["langchain", "langgraph"]},
    "llamaindex": {"npm": ["llamaindex", "@llamaindex/"], "pip": ["llama-index", "llama_index", "llama-index-*"],
                   "orgs": ["run-llama"], "text": ["llamaindex", "llama-index", "llama_index"]},
    "flowise": {"npm": ["flowise", "flowise-"], "orgs": ["flowiseai"], "text": ["flowise"]},
    "dify": {"npm": ["dify-client"], "pip": ["dify-client", "dify_client"], "orgs": ["langgenius"], "text": ["dify"]},
    "open-webui": {"pip": ["open-webui"], "orgs": ["open-webui"], "text": ["open webui", "open-webui"]},
    "librechat": {"npm": ["librechat-data-provider", "@librechat/"], "orgs": ["danny-avila", "librechat-ai"],
                  "text": ["librechat"]},
    "anythingllm": {"orgs": ["mintplex-labs"], "text": ["anythingllm", "anything-llm"]},
    "haystack": {"pip": ["haystack-ai", "farm-haystack", "haystack-*"], "orgs": ["deepset-ai"], "text": ["haystack"]},
    "vllm": {"pip": ["vllm"], "orgs": ["vllm-project"], "text": ["vllm"]},
}
