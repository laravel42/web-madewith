---
title: "The Ollama ecosystem in 2026: open-source apps built on local LLMs"
description: "See how the Ollama ecosystem breaks down across 1,119 open-source projects, with star distributions, counts, and top picks per category."
seoTitle: "The Ollama Ecosystem: Open-Source Apps in 2026"
seoDescription: "See how the Ollama ecosystem breaks down across 1,119 open-source projects, with star distributions, counts, and top picks per category."
excerpt: "We grouped the 1,119 projects in the MadeWithWhat Ollama gallery by what they do, counted them, and picked the standouts in each group. Every highlighted project was checked against its GitHub repository on 7 December 2026."
slug: "ollama-ecosystem-2026"
date: "2026-12-07"
updated: "2026-12-15"
author: "MWW Editorial Team"
category: "Ecosystem Guide"
primaryTechnology: "Ollama"
searchIntent: "informational"
primaryKeyphrase: "Ollama ecosystem"
secondaryKeyphrases:
  - "Ollama open-source projects"
  - "apps built on Ollama"
  - "Ollama chat UI"
  - "Ollama coding assistant"
  - "Ollama RAG tools"
  - "local LLM apps"
tags:
  - "Ollama"
  - "AI / LLM"
  - "Ecosystem Guide"
  - "Local LLM"
  - "GitHub"
  - "Open Source"
canonical: "https://madewithwhat.net/blog/ollama-ecosystem-2026/"
---

If you already run models with Ollama, navigating the wider Ollama ecosystem is the next step. This guide maps it with data: the [MadeWithWhat Ollama gallery](/ollama/) lists 1,119 open-source projects built with or for Ollama, and we sorted every one of them by what it does. Below are the counts, the star distribution, and two to four projects per group that are worth a look, each linked to its page on this site.

The catalog snapshot is from 7 December 2026. Facts about Ollama and about each highlighted project were checked the same day against Ollama's documentation and the projects' own repositories.

## Ollama in December 2026: what these projects build on

Three facts about the runtime explain most of the catalog: the current stable version, the API shapes a local server exposes, and the platforms it runs on. Together they explain why the Ollama ecosystem looks the way it does.

- **Version.** The latest stable release is v0.40.21, published on 4 December 2026; a v0.40.22 release candidate followed a day later. The repository is MIT-licensed and has about 189.5k GitHub stars.
- **One local server, three API shapes.** A local install serves `http://localhost:11434`. The native API lives under `/api`, with `/api/chat`, `/api/generate` and `/api/embed`. The same server also answers OpenAI-style requests under `/v1`, including `/v1/chat/completions`, `/v1/embeddings` and `/v1/responses`, and Anthropic-style requests at `/v1/messages`.
- **Platforms.** Ollama runs on macOS Sonoma (v14) or newer, Windows 10 22H2 or newer, and Linux, and ships an official `ollama/ollama` Docker image. The hardware page documents Nvidia and AMD Radeon GPUs, Apple GPUs through Metal, and Vulkan on Windows and Linux.

The documentation also covers tool calling, structured outputs, thinking, vision, embeddings and a web search API. Cloud models can be called at `https://ollama.com/api` with an API key, though the docs note that cloud models do not support structured outputs yet. Official client libraries exist for Python and JavaScript, and `ollama launch` starts coding agents such as Claude Code, Codex and OpenCode against Ollama models.

The OpenAI-compatible endpoint matters most for this guide. Any tool that can change its base URL can talk to a local model, which is why so many projects below support Ollama as one provider among several rather than depending on it.

## How the Ollama ecosystem is distributed

Ten functional groups cover the catalog, led by infrastructure and operations at 168 projects and followed closely by agents and chat tools. No single group dominates, and the group with the most stars is not the group with the most projects.

| Group | Projects | Share | Median stars | 1,000+ stars | Most-starred entry |
| --- | --- | --- | --- | --- | --- |
| Infrastructure and operations | 168 | 15.0% | 71 | 12 | Headroom |
| Agents and automation | 150 | 13.4% | 66.5 | 18 | BrowserOS |
| RAG and knowledge tools | 132 | 11.8% | 66 | 14 | paperless-ngx |
| Coding assistants and terminal tools | 126 | 11.3% | 69.5 | 11 | ShellGPT |
| Chat UIs and clients | 123 | 11.0% | 84 | 22 | Open WebUI |
| Other apps | 104 | 9.3% | 51.5 | 5 | go-stock |
| Voice, media and translation | 91 | 8.1% | 50 | 7 | Meetily |
| Developer libraries and SDKs | 79 | 7.1% | 112 | 9 | LangChain4j |
| Bots and platform integrations | 75 | 6.7% | 99 | 6 | LangBot |
| Tutorials and examples | 71 | 6.3% | 63 | 6 | ai-agents-from-zero |

No group holds more than 15% of the catalog. Chat UIs are only the fifth-largest group by count but hold a quarter of all stars (276,907 of 1,101,520), and Open WebUI alone accounts for 14.5%.

### Star distribution

The catalog skews small: six in ten projects have fewer than 100 stars, and only a tenth cross the 1,000-star mark. That shape favors a long tail of narrow, Ollama-specific tools over a handful of breakout hits.

| Stars in the catalog | Projects | Share |
| --- | --- | --- |
| 20 to 49 | 437 | 39.1% |
| 50 to 99 | 233 | 20.8% |
| 100 to 499 | 277 | 24.8% |
| 500 to 999 | 62 | 5.5% |
| 1,000 to 4,999 | 73 | 6.5% |
| 5,000 to 9,999 | 15 | 1.3% |
| 10,000 and up | 22 | 2.0% |

The median project has 68 stars, and 110 projects (9.8%) have 1,000 or more. Python is the primary language of 453 projects (40.5%), followed by TypeScript (210), JavaScript (87), Go (71) and Rust (54). MIT is the most common license (558 projects), then Apache-2.0 (154) and GPL-3.0 (67); 279 entries have no license recorded in the catalog, so check before you reuse code.

## Chat UIs and clients: 123 projects

Chat UIs are the most visible part of the Ollama ecosystem and the group with the most projects above 1,000 stars (22), ranging from self-hosted web interfaces to browser extensions and terminal clients that treat a local model as one provider among several.

- [Open WebUI](/ollama/project/open-webui/) (160.5k stars) is a self-hosted web interface designed to run offline. It connects to local models through Ollama and to OpenAI-compatible APIs, and one of its Docker image tags bundles Ollama. If you run it for a team, see our [Open WebUI performance checklist](/blog/open-webui-performance-checklist/).
- [Chatbox](/ollama/project/chatbox/) (42.7k) is a desktop client for Windows, macOS and Linux whose Community Edition is GPLv3. Ollama is one of its listed providers for local models.
- [Page Assist](/ollama/project/page-assist/) (8.4k) is a browser extension for Chromium-based browsers and Firefox that adds a sidebar and a web UI for your local model on any page, with Ollama as its local provider.
- [oterm](/ollama/project/oterm/) (2.5k) is a terminal client for Ollama that also speaks to OpenAI, Anthropic and other providers. It installs with `uvx oterm`.

## Coding assistants and terminal tools: 126 projects

This group covers editor plugins, terminal coding agents, commit-message generators and shell helpers, most of which support Ollama alongside hosted providers rather than depending on it exclusively.

- [CodeCompanion.nvim](/ollama/project/codecompanion-nvim/) (7.0k) brings chat, inline edits, agents and MCP support to Neovim, with Ollama among its supported LLM adapters.
- [ShellGPT](/ollama/project/shell-gpt/) (12.3k) generates shell commands, code snippets and documentation from the command line. It defaults to OpenAI and documents an Ollama setup, but its README warns that it is not tuned for local models.
- [AIChat](/ollama/project/aichat/) (10.6k) is a single CLI with a shell assistant, a REPL, RAG, tools and agents across more than 20 providers, Ollama included. Its latest tagged release dates from July 2025.
- [little-coder](/ollama/project/little-coder/) (2.8k) is a coding agent tuned for small local models, built on top of the pi agent. Its README shows it launching directly against a local Ollama model.

## RAG and knowledge tools: 132 projects

Document Q&A, knowledge bases, search engines, deep-research agents and note tools make up this group, and several of the largest entries are general products that added Ollama as a backend rather than tools built for it first.

- [paperless-ngx](/ollama/project/paperless-ngx/) (49.1k) is a document management system first, but its configuration reference now includes AI settings: `PAPERLESS_AI_LLM_BACKEND` accepts `ollama` or `openai-like`, and `ollama` is also an embedding backend for its RAG features.
- [WeKnora](/ollama/project/weknora/) (39.1k), from Tencent, combines RAG, an agent and an auto-maintained wiki over the same knowledge bases. Ollama is one of its 31 built-in model vendors.
- [LEANN](/ollama/project/leann/) (13.9k) is a vector index for personal RAG that computes embeddings on demand instead of storing them; its README claims 97% less storage than conventional indexes. It supports Ollama for generation.
- [Local Deep Research](/ollama/project/local-deep-research/) (9.8k) runs agentic research across multiple search engines, including arXiv and PubMed, and writes cited reports. Its quick start begins by starting an Ollama container.

## Agents and automation: 150 projects

Agent runtimes, workflow builders and a large cluster of Model Context Protocol (MCP) tooling sit in this group, which has the second-most projects above 1,000 stars (18) after chat UIs.

- [Open Multi-Agent](/ollama/project/open-multi-agent/) (7.1k) is a self-hosted TypeScript runtime that coordinates agents, adds human approval gates and keeps run records you can inspect offline. It reaches Ollama, vLLM and llama-server through a base URL setting.
- [forge](/ollama/project/forge/) (2.3k) is a Python reliability layer for tool calling on self-hosted models, with rescue parsing, retries and response validation. By its own README's numbers it lifts an 8B local model from single digits to 84% on its 26-scenario eval suite.
- [MCP Client for Ollama](/ollama/project/mcp-client-for-ollama/) (844) is a terminal client that connects Ollama models to MCP servers, with tools, prompts, resources and human-in-the-loop approval.
- [Ollama MCP Bridge](/ollama/project/ollama-mcp-bridge/) (108), by the same author, sits in front of the Ollama API and adds tools from several MCP servers to every request.

## Developer libraries and SDKs: 79 projects

This is the smallest group and the one with the highest median star count (112), reflecting official and community libraries that wrap the Ollama API for a specific language rather than competing on features.

- [ollama-python](/ollama/project/ollama-python/) (10.8k) is the official Python library, for Python 3.10 and newer, installed with `pip install ollama`.
- [ollama-js](/ollama/project/ollama-js/) (4.4k) is the official JavaScript library, installed with `npm i ollama`.
- [LangChain4j](/langchain/project/langchain4j/) (13.5k) is a Java library with one API over more than 20 LLM providers and 40 embedding stores. Ollama is one of the providers, and it integrates with Quarkus and Spring Boot.
- [OllamaSharp](/ollama/project/ollamasharp/) (1.4k) provides .NET bindings that, according to its README, cover every Ollama API endpoint.

The gallery also lists community clients for Java, Swift, C++, PHP, R, Kotlin, Dart and Zig.

## Infrastructure and operations: 168 projects

This is the largest group in the Ollama ecosystem: proxies, routers, Kubernetes tooling, Docker stacks, model managers and benchmarks. Its star total is inflated by two general-purpose projects, [Headroom](/ollama/project/headroom/) (81.7k) and [1Panel](/ollama/project/1panel/) (37.6k), whose READMEs do not mention Ollama. The projects below are squarely about operating it.

- [gollama](/ollama/project/gollama/) (1.9k) is a terminal UI for macOS and Linux that lists, inspects, deletes, copies and pushes Ollama models.
- [KubeAI](/ollama/project/kubeai/) (1.3k) is a Kubernetes operator that deploys and scales model servers, including Ollama and vLLM.
- [ollama-helm](/ollama/project/ollama-helm/) (about 600) is a community Helm chart for deploying Ollama on Kubernetes.
- [Olla](/ollama/project/olla/) (about 350) is a proxy and load balancer that routes requests across self-hosted inference nodes with failover, and supports Ollama natively.

For the API layer in front of Ollama, see our [Ollama and Fastify stack guide](/blog/ollama-fastify-stack-guide/).

## Voice, media and translation: 91 projects

This group turns audio and video into text and back, using Ollama for the language layer while relying on dedicated speech models for transcription.

- [Meetily](/ollama/project/meetily/) (33.3k) records and transcribes meetings on-device with Whisper or Parakeet on Windows, macOS and Linux. Summaries go to a provider you choose, and its README recommends Ollama.
- [Open-LLM-VTuber](/ollama/project/open-llm-vtuber/) (15.2k) offers hands-free voice conversation with interruption and a Live2D avatar, with Ollama among its LLM backends. The README says the team is now focused on a v2 rewrite.
- [SmartSub](/ollama/project/smartsub/) (6.3k) is a desktop app that turns video into subtitles with local Whisper models and translates them. Ollama is one of its translation backends.

## Bots and platform integrations: 75 projects

Messaging bots plus plugins for Obsidian, Home Assistant, browsers and Paperless-ngx fill this group, most using Ollama as a swappable local backend behind an existing platform's chat interface.

- [LangBot](/ollama/project/langbot/) (19.9k) is a platform for building bots on Discord, Telegram, Slack, LINE, QQ, WeChat and more, with Ollama listed as a supported local LLM.
- [Paperless-AI](/ollama/project/paperless-ai/) (6.2k) fills in titles, tags and correspondents for Paperless-ngx documents and answers questions about the archive with cited sources. It can run fully locally on Ollama.
- [llmcord](/ollama/project/llmcord/) (847) makes Discord the chat frontend. The reply chain is the conversation history, so it needs no database, and an `ollama` provider is preconfigured.

## Tutorials and examples: 71 projects

This group teaches Ollama directly, through runnable courses and example apps rather than production tools.

- [handy-ollama](/ollama/project/handy-ollama/) (2.6k) is Datawhale's Chinese-language hands-on course on deploying models with Ollama on CPU, readable online.
- [Agentic RAG for Dummies](/ollama/project/agentic-rag-for-dummies/) (4.4k) teaches agent-driven retrieval with LangGraph. The runnable app uses Ollama by default.

## Other apps: 104 projects

These are finished products for one job, from finance to games, that use a local model as a component rather than as the point of the product.

- [Dayflow](/ollama/project/dayflow/) (7.6k) is a macOS app that turns screen activity into a timeline of your day. Its README says it can run entirely with local AI, and the repository is tagged for Ollama and LM Studio.
- [TaxHacker](/ollama/project/taxhacker/) (6.9k) is a self-hosted accounting app that extracts data from receipts and invoices. It accepts a local OpenAI-compatible endpoint and names Ollama, with a warning that results depend on the model's OCR ability.

## What the map suggests

- **Most projects support Ollama; fewer depend on it.** The catalog marks 338 projects (30.2%) as built with Ollama, 94 as working with it, and 687 as listed without proof in the repository's own files. Expect provider-agnostic tools, and check that the local path is maintained.
- **Stars measure the whole product.** In several groups the most-starred entry is a general tool with an Ollama option. Read the README before treating a star count as a signal about local-model support.
- **The long tail is where Ollama-specific work lives.** Six in ten projects have fewer than 100 stars, and many of them do one narrow thing well: a Helm chart, a model manager, an MCP bridge.

If you are still choosing between a runtime and a framework, our [LlamaIndex vs Ollama comparison](/blog/llamaindex-vs-ollama/) covers how the two fit together.

## How we counted

The numbers come from the Ollama gallery's dataset as scraped on 7 December 2026: 1,119 GitHub repositories, none with fewer than 20 stars. The dataset's own category field files 1,056 of them under "AI & ML", so we regrouped by function. We read the catalog description of every project and assigned it to exactly one of the ten groups above; a script then counted projects, medians and star totals per group. A keyword rule on GitHub topics and descriptions agreed with the hand labels for only 64% of projects, so we did not use it for the published counts.

Group boundaries are judgment calls. An agent framework shipped as a library is counted under agents, and a browser extension that is mainly a chat window is counted as a chat UI. Counts and medians use the stars stored in the catalog, which can lag GitHub. The star figures next to highlighted projects are rounded values read from GitHub on 7 December 2026. Projects with their own gallery on this site, such as [Open WebUI](/open-webui/), may have ecosystems that are not counted here.

## FAQ

**How many projects are in the Ollama ecosystem catalog?**
The MadeWithWhat Ollama gallery lists 1,119 open-source projects built with or for Ollama, snapshotted on 7 December 2026 and none with fewer than 20 stars.

**Which group has the most projects?**
Infrastructure and operations is the largest group at 168 projects (15.0% of the catalog), covering proxies, routers, Kubernetes tooling, Docker stacks, model managers and benchmarks.

**Which group has the most stars?**
Chat UIs and clients hold the most stars despite being only the fifth-largest group by count, with 276,907 stars (a quarter of the catalog's total) and Open WebUI alone accounting for 14.5%.

**Do most of these projects depend on Ollama?**
No. The catalog marks 338 projects (30.2%) as built with Ollama, 94 as working with it, and the remaining 687 as listed without proof of dependency in the repository's own files.

**What is the median star count across the catalog?**
The median project has 68 stars, and only 110 projects (9.8%) have 1,000 or more, reflecting a long tail of small, narrowly focused tools.

## Sources

Ollama:

- [ollama/ollama repository and README](https://github.com/ollama/ollama)
- [Ollama releases](https://github.com/ollama/ollama/releases)
- [API introduction and base URLs](https://docs.ollama.com/api/introduction)
- [OpenAI compatibility](https://docs.ollama.com/api/openai-compatibility)
- [Anthropic compatibility](https://docs.ollama.com/api/anthropic-compatibility)
- [macOS requirements](https://docs.ollama.com/macos)
- [Windows requirements](https://docs.ollama.com/windows)
- [Linux install](https://docs.ollama.com/linux)
- [Hardware support](https://docs.ollama.com/gpu)
- [Tool calling](https://docs.ollama.com/capabilities/tool-calling)
- [Structured outputs](https://docs.ollama.com/capabilities/structured-outputs)
- [Embeddings](https://docs.ollama.com/capabilities/embeddings)
- [Web search](https://docs.ollama.com/capabilities/web-search)
- [Cloud](https://docs.ollama.com/cloud)
- [Integrations overview](https://docs.ollama.com/integrations)

Catalog data:

- [MadeWithWhat Ollama gallery](https://madewithwhat.net/ollama/)

Project repositories:

- [open-webui/open-webui](https://github.com/open-webui/open-webui)
- [chatboxai/chatbox](https://github.com/chatboxai/chatbox)
- [n4ze3m/page-assist](https://github.com/n4ze3m/page-assist)
- [ggozad/oterm](https://github.com/ggozad/oterm)
- [olimorris/codecompanion.nvim](https://github.com/olimorris/codecompanion.nvim)
- [TheR1D/shell_gpt](https://github.com/TheR1D/shell_gpt)
- [sigoden/aichat](https://github.com/sigoden/aichat)
- [itayinbarr/little-coder](https://github.com/itayinbarr/little-coder)
- [paperless-ngx/paperless-ngx](https://github.com/paperless-ngx/paperless-ngx)
- [paperless-ngx configuration reference](https://github.com/paperless-ngx/paperless-ngx/blob/main/docs/configuration.md)
- [Tencent/WeKnora](https://github.com/Tencent/WeKnora)
- [StarTrail-org/LEANN](https://github.com/StarTrail-org/LEANN)
- [LearningCircuit/local-deep-research](https://github.com/LearningCircuit/local-deep-research)
- [open-multi-agent/open-multi-agent](https://github.com/open-multi-agent/open-multi-agent)
- [antoinezambelli/forge](https://github.com/antoinezambelli/forge)
- [jonigl/mcp-client-for-ollama](https://github.com/jonigl/mcp-client-for-ollama)
- [jonigl/ollama-mcp-bridge](https://github.com/jonigl/ollama-mcp-bridge)
- [ollama/ollama-python](https://github.com/ollama/ollama-python)
- [ollama/ollama-js](https://github.com/ollama/ollama-js)
- [langchain4j/langchain4j](https://github.com/langchain4j/langchain4j)
- [awaescher/OllamaSharp](https://github.com/awaescher/OllamaSharp)
- [headroomlabs-ai/headroom](https://github.com/headroomlabs-ai/headroom)
- [1Panel-dev/1Panel](https://github.com/1Panel-dev/1Panel)
- [sammcj/gollama](https://github.com/sammcj/gollama)
- [kubeai-project/kubeai](https://github.com/kubeai-project/kubeai)
- [otwld/ollama-helm](https://github.com/otwld/ollama-helm)
- [thushan/olla](https://github.com/thushan/olla)
- [Zackriya-Solutions/meetily](https://github.com/Zackriya-Solutions/meetily)
- [Open-LLM-VTuber/Open-LLM-VTuber](https://github.com/Open-LLM-VTuber/Open-LLM-VTuber)
- [buxuku/SmartSub](https://github.com/buxuku/SmartSub)
- [langbot-app/LangBot](https://github.com/langbot-app/LangBot)
- [clusterzx/paperless-ai](https://github.com/clusterzx/paperless-ai)
- [jakobdylanc/llmcord](https://github.com/jakobdylanc/llmcord)
- [datawhalechina/handy-ollama](https://github.com/datawhalechina/handy-ollama)
- [GiovanniPasq/agentic-rag-for-dummies](https://github.com/GiovanniPasq/agentic-rag-for-dummies)
- [JerryZLiu/Dayflow](https://github.com/JerryZLiu/Dayflow)
- [vas3k/TaxHacker](https://github.com/vas3k/TaxHacker)
