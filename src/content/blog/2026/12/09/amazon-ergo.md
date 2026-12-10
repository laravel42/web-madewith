---
title: "Amazon Ergo: Benchmarks, Pricing and How to Run It"
description: "Amazon Ergo is a 1.1T open-weight model for coding agents. See specs, vendor and independent benchmarks, Bedrock pricing, license terms and how to run it."
seoTitle: "Amazon Ergo: Benchmarks, Pricing and How to Run It"
seoDescription: "Amazon Ergo is a 1.1T open-weight model for coding agents. See specs, vendor and independent benchmarks, Bedrock pricing, license terms and how to run it."
excerpt: "Amazon's first in-house open-weight model is cheap per token and fast, but independent tests place it well behind the leading closed models. Here is what is verified, what is a vendor claim and how to try it."
slug: "amazon-ergo"
date: "2026-12-09"
updated: "2026-12-09"
publishAt: "2026-12-09T21:41-06:00"
author: "MWW Editorial Team"
category: "Adoption Analysis"
searchIntent: "informational"
primaryKeyphrase: "Amazon Ergo"
secondaryKeyphrases:
  - "Amazon Ergo benchmarks"
  - "Amazon Ergo pricing"
  - "Amazon Ergo Bedrock"
  - "Amazon open-weight model"
  - "Amazon Ergo license"
  - "self-host Amazon Ergo"
tags:
  - "Amazon Ergo"
  - "AI Models"
  - "Amazon Bedrock"
  - "vLLM"
  - "Coding Agents"
  - "Open Weights"
canonical: "https://madewithwhat.net/blog/amazon-ergo/"
primaryTechnology: "AWS"
---

Amazon Ergo is a 1.1-trillion-parameter, open-weight reasoning model for coding and agent work, released on 1 December 2026. You can call it on Amazon Bedrock for $1 per million input tokens and $3 per million output tokens, or download the weights and serve them yourself. It is text-only, and independent testing puts it well behind the strongest closed models.

That makes Ergo a price, control and supply-chain story more than a new performance leader. This article separates what Amazon claims from what others have measured, as of 9 December 2026.

## What is Amazon Ergo?

[Amazon's announcement](https://www.aboutamazon.com/amazon-ergo) describes a model built by its Frontier Model Research team and designed for enterprise agent and software development work. TechCrunch [reports](https://techcrunch.com/2026/12/01/amazon-releases-its-first-open-weight-model-ergo-to-protect-enterprise-exhaust/) that it is Amazon's first internally developed open-weight model. The weights are on Hugging Face, and the hosted version runs on AWS Trainium3 chips.

### Why Amazon built it

Amazon's stated reason is control: customers want to customize a model and choose where it runs. Press coverage adds a political one. CNBC [reports](https://www.cnbc.com/2026/12/01/aws-ergo-open-weight-ai-model.html) that businesses face a possible US crackdown on Chinese open models. It quotes Peter DeSantis, the Amazon senior vice president who leads its AGI unit, asking on behalf of customers: "Will I even have access if I use a non-U.S. open-weight model in three months, six months?"

CNBC also notes that Amazon's earlier Nova models have not been at the top of public leaderboards. Ergo is a more direct attempt to compete there.

## Amazon Ergo specs

| Specification | Amazon Ergo |
| --- | --- |
| Release date | 1 December 2026 |
| Architecture | Mixture-of-experts transformer |
| Parameters | 1.1 trillion total, 55 billion active per token |
| Experts | 256 routed (8 active per token) plus 1 shared |
| Context window | 1,048,576 tokens |
| Maximum output | 131,072 tokens |
| Modalities | Text in, text out |
| Reasoning | Always on, effort from low to max |
| Knowledge cutoff | June 2026 on Hugging Face, May 2026 on Bedrock |
| Weight formats | MXFP4 (626 GB), MXFP8 (1.17 TB), BF16 (2.22 TB) |
| Bedrock model ID | `amazon.ergo-1.0` |

The [vLLM serving recipe](https://github.com/vllm-project/vllm/blob/main/recipes/models/Amazon-FMR/Ergo.yaml) adds detail: 64 layers, a hidden size of 8,192, and grouped-query attention in which three of every four layers use a 512-token sliding window while every fourth layer attends globally. In practice, only 55B parameters work on each token, but the whole 1.1T still has to sit in memory.

Amazon's two pages disagree on the knowledge cutoff, so do not rely on the model knowing anything from June 2026.

### Speed

Amazon claims more than 400 output tokens per second on Bedrock. [Artificial Analysis](https://artificialanalysis.ai/models/amazon-ergo) showed 341 tokens per second when we checked, with 14.4 seconds to the first answer token. A Turbo mode advertised at 2,200 tokens per second is in limited preview, with no published price.

## Amazon Ergo benchmarks

### What Amazon reports

These figures come from Amazon's [announcement](https://www.aboutamazon.com/amazon-ergo). Higher is better. "Public" marks a score Amazon attributes to an independently run leaderboard; the rest are Amazon's own runs.

| Benchmark | Ergo | Kimi K3.1 Pro | Claude Opus 5.5 | GPT-6 Astra |
| --- | --- | --- | --- | --- |
| AI SWE (Amazon internal) | 65.4 | 58.6 | 85.3 | 80.8 |
| DeepSWE | 74.2 | 77.9 | 71.3 | 71.2 |
| FrontierSWE v2 | 31.5 | 29.3 | 62.3 (public) | 65.5 (public) |
| Terminal-Bench 4.0 | 46.2 | 63.3 | 65.2 (public) | 58.3 |
| GDPval-AA 1.0 | 86.2 | 89.0 | 90.8 | 87.5 |
| AutomationBench-AA | 70.0 (public) | 73.3 (public) | 69.5 (public) | 68.5 (public) |

The favorable reading is that Ergo beats Opus 5.5 and GPT-6 Astra on DeepSWE and AutomationBench-AA. The less favorable one comes from Amazon's full table of 12 benchmarks: Kimi K3.1 Pro, an open-weight model from China's Moonshot AI, scores higher than Ergo on eight. Of Ergo's four wins over Kimi, three are on Amazon's internal tests, which outsiders cannot reproduce.

Long unattended runs are a clear gap. On Amazon's internal Ultra Long Horizon test, Ergo scores 20.5, ahead of Kimi's 13.1 but far behind Opus 5.5 at 60.1 and Claude Fable 5.2 at 72.6.

The table also includes no Google model, and its OpenAI entries stop at GPT-6 Astra even though GPT-6.2 was already out.

### Independent results and prices

This comparison uses outside measurements: the Artificial Analysis Intelligence Index (v5.0.2), its measured cost to run one index task, and the public [Terminal-Bench 4.1 leaderboard](https://www.tbench.ai/leaderboard). Prices are standard list prices per million tokens from each vendor, except Kimi's, which is as reported by Artificial Analysis. Index figures are for each model's highest listed effort.

| Model | Intelligence Index | Input / output price | Cost per index task | Terminal-Bench 4.1 (agent used) | Weights |
| --- | --- | --- | --- | --- | --- |
| Amazon Ergo | 38 | $1 / $3 | $1.67 | 33.9% (mini-swe-agent) | Open |
| Kimi K3.1 Pro | 47 | $2 / $10 | $3.68 | 59.7% (Claude Code) | Open |
| GPT-6.2 Sol | 57 | $2 / $10 | $1.01 | 61.5% (Codex) | Closed |
| GPT-6.2 Astra | 62 | $8 / $40 | $4.00 | 62.1% (Codex) | Closed |
| Gemini 4 Neon | 62 | $3 / $15 | $6.44 | 61.2% (Antigravity CLI) | Closed |
| Claude Opus 5.5 | 59 | $4 / $20 | $10.04 | 65.8% (Claude Code) | Closed |
| Claude Fable 5.2 | 65 | $8 / $40 | $26.54 | 65.8% (Claude Code) | Closed |

Three things stand out.

- **Cheap tokens are not the same as cheap tasks.** Ergo wrote about 141,000 output tokens per index task, against a 78,100 median for comparable open models. GPT-6.2 Sol has higher list prices but scored higher and cost less per task.
- **The agent harness matters.** The Terminal-Bench rows use different agents, so they compare model-plus-tool combinations. Ergo's 33.9% (plus or minus 3.8) ranked 30th, while Artificial Analysis lists 49.0% from its own Terminal-Bench 4.1 run.
- **Ergo is less knowledgeable but more willing to abstain.** On AA-Omniscience it answered 34% of questions correctly with a 77% non-hallucination rate. Opus 5.5 scored 66% and 50%, while Gemini 4 Neon did better than Ergo on both at 60% and 86%.

None of these numbers predicts how a model will do on your repository. Run your own tasks and record pass rate, wall-clock time and total cost.

## Amazon Ergo pricing, availability and license

### Bedrock pricing

| Inference profile | Input | Output | Cache read | Cache write |
| --- | --- | --- | --- | --- |
| Global cross-Region | $1.00 | $3.00 | $0.03 | $1.25 |
| US cross-Region | $1.10 | $3.30 | $0.033 | $1.375 |

Prices are per million tokens from the [AWS pricing page](https://aws.amazon.com/products/ergo/pricing/). Standard, Flex and Batch are all listed at the same rate, so batching does not earn a discount here. For example, 1 million uncached input tokens plus 100,000 output tokens cost $1.30 on the global profile, compared with $6.00 at Claude Opus 5.5 list prices. That calculation ignores that models use different numbers of tokens for the same job.

### Regions and data residency

The [Bedrock model card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0.html) lists no in-Region inference anywhere. The US profile keeps processing in the United States. The global profile can be called from many Regions, including European and Asia Pacific ones, but may route requests to any enabled Region. There is no EU-only profile at launch, and [AWS states](https://aws.amazon.com/about-aws/whats-new/2026/11/amazon-ergo-open-weight-foundation-model-amazon-bedrock/) that Ergo is not available in China.

### License terms

The weights use the custom [Amazon Ergo Open-Weights License](https://huggingface.co/Amazon-FMR/Ergo/blob/main/LICENSE.md), not Apache 2.0 or MIT. It permits use, modification, distribution and sale free of charge, subject to an acceptable use policy. Have these points reviewed:

- **Model-as-a-service threshold:** if you or an affiliate run a business that gives third parties inference or fine-tuning access to AI models, and your group's combined gross revenue exceeds $20 million in any consecutive 12 months, you need a separate agreement before offering Ergo that way.
- **Internal and embedded use:** the threshold clause does not apply to internal use, research or commercial activity outside a model-as-a-service business.
- **High-risk uses:** the policy says Ergo is not intended, designed or validated for uses classed as high-risk under Article 6 of the EU AI Act.
- **Consequential decisions:** decisions affecting rights, health or safety require appropriate human oversight and testing.

## How to use Amazon Ergo as a developer

### Call it on Bedrock

You must use an inference profile ID, `us.amazon.ergo-1.0` or `global.amazon.ergo-1.0`, not the base model ID. Bedrock exposes Ergo through the Responses, Chat Completions, Converse and InvokeModel APIs on the `bedrock-runtime` endpoint. With the OpenAI Python SDK and a Bedrock API key:

```python
import os
from openai import OpenAI

client = OpenAI(
    base_url="https://bedrock-runtime.us-west-2.amazonaws.com/openai/v1",
    api_key=os.environ["AWS_BEARER_TOKEN_BEDROCK"],
)
response = client.chat.completions.create(
    model="global.amazon.ergo-1.0",
    messages=[{"role": "user", "content": "Write a unit test for a slugify function."}],
    reasoning_effort="medium",
    max_completion_tokens=8192,
)
print(response.choices[0].message.content)
```

Reasoning cannot be switched off: passing `none` returns a 400 error. Reasoning tokens also use up part of the output limit, which is why AWS advises keeping it at 8,192 or higher.

The same model works with boto3 through Converse:

```python
import boto3

client = boto3.client("bedrock-runtime", region_name="us-west-2")
response = client.converse(
    modelId="global.amazon.ergo-1.0",
    messages=[{"role": "user", "content": [{"text": "Review this plan for a database migration: add column, backfill, drop old column."}]}],
)
print(response["output"]["message"]["content"])
```

Streaming, tool use, structured outputs, prompt caching and Guardrails are supported. Knowledge Bases, intelligent prompt routing and token counting are not.

### Coding agents and frameworks

AWS publishes [setup instructions](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0-coding-tools.html) for these tools:

- **Codex CLI:** add Bedrock as a custom provider with `wire_api = "responses"`; the AWS configuration also disables web search.
- **OpenCode:** configure it through the `@ai-sdk/openai-compatible` package.
- **Claude Code:** needs a local LiteLLM proxy that translates requests to Bedrock's OpenAI-style endpoint.
- **Kiro:** Ergo is available there, according to Amazon.
- **Amazon Bedrock AgentCore:** its [agent harness supports Ergo](https://aws.amazon.com/about-aws/whats-new/2026/12/agentcore-harness-amazon-ergo/).

If you route through [LiteLLM](/fastapi/project/litellm/) using Converse, update it. A [reported bug](https://github.com/BerriAI/litellm/issues/55752) meant every reasoning effort level was ignored; the fix was merged to the main branch on 7 December, so confirm your installed version includes it. The launch pages we read do not mention LangChain or Strands Agents, so test those integrations, including [langchain-aws](/langchain/project/langchain-aws/), before depending on them.

### Self-host it with vLLM or SGLang

Amazon says vLLM and SGLang supported Ergo from day one, but this is not laptop territory. The vLLM recipe estimates at least 980 GB of GPU memory for the MXFP4 weights and 1,627 GB for MXFP8. Its tested configurations use multi-GPU data center hardware, such as an eight-GPU H200 or B300 node.

Ergo support was merged into vLLM on 4 December but was not listed in the [v0.35.0 release](https://github.com/vllm-project/vllm/releases/tag/v0.35.0). Until it ships in a release, the recipe says to use the `vllm/vllm-openai:amazon-fmr-ergo` Docker image. For agents, enable the parsers with `--enable-auto-tool-choice`, `--tool-call-parser ergo` and `--reasoning-parser ergo`. Pull requests fixing streamed tool-call handling were still open when we checked, so test that path carefully.

For teams without that hardware, managed hosting is the realistic route. For fine-tuning, AWS points to SageMaker AI. Our [vLLM ecosystem guide](/blog/vllm-ecosystem-guide/) covers the wider serving stack.

## Where Amazon Ergo fits

These are our recommendations from the evidence above, not tested results.

- **Coding agents with a test suite:** the best fit. Amazon itself advises letting the agent verify its own changes because first-attempt accuracy trails the strongest closed models.
- **High-volume engineering chores:** dependency updates, test generation and log triage suit a low token price, provided you cap output and measure cost per accepted change.
- **Enterprise automation:** the 70.0 AutomationBench-AA score is competitive. Keep approvals in front of anything that writes, deletes or pays.
- **Private or regulated deployments:** open weights let you keep prompts and code on your own infrastructure, within the license limits on high-risk use.
- **Content generation:** usable for text drafts, but this release focuses on code and agents. Check facts, and choose another model for work involving images.
- **Overnight autonomous projects:** not yet the first choice, given the long-horizon gap.

## What the release means for developers and businesses

What is verifiable is that AWS now sells its own open-weight model next to other vendors' models, and that US teams have a large downloadable option with a domestic supplier. It scores below Kimi K3.1 Pro on the independent index, but ahead of Inkling 2 Small (31), another US open-weight model in Amazon's comparison.

Our assessment, which is opinion rather than fact: Ergo will matter most as a routing option. A team could send routine agent steps to Ergo and escalate hard ones to a stronger model. That only pays off if Ergo's extra tokens and retries do not erase the lower price, and the GPT-6.2 Sol comparison shows that low-cost closed models are serious competition.

## Limitations and open questions

- **Text only:** no screenshots, diagrams or other images.
- **Verbose and always reasoning:** simple requests still spend reasoning tokens.
- **Weaker general knowledge:** Amazon says to expect lower relative scores on general-knowledge and scientific benchmarks.
- **Confident mistakes:** the model card warns it can produce code that looks right and fails.
- **Heavy to host:** roughly a full multi-GPU node before you serve real traffic.
- **Young tooling:** parsers, proxies and serving code changed during the first week.
- **Unanswered:** Turbo pricing and general availability, and EU data residency on Bedrock. Hugging Face links a training-content summary, which we did not review, and refers to a safety report that is still forthcoming.

## Open-source tools around Ergo in our catalog

Ergo reaches your stack through serving engines, gateways and OpenAI-style APIs, so existing open-source projects matter. Among 38,260 unique repositories listed on MadeWithWhat, 287 mention vLLM in their description, 223 mention an OpenAI-compatible interface, 37 mention SGLang, 26 mention Amazon Bedrock and 24 mention LiteLLM. These groups overlap, and a mention does not mean the project has been tested with Ergo.

| Project | Role | Stars in our data |
| --- | --- | --- |
| [LiteLLM](/fastapi/project/litellm/) | Gateway and SDK across model providers | 64,845 |
| [Dynamo](/vllm/project/dynamo/) | Distributed inference with vLLM and SGLang backends | 8,625 |
| [GPUStack](/fastapi/project/gpustack/) | GPU cluster manager for vLLM and SGLang | 6,159 |
| [llama-swap](/gin/project/llama-swap/) | Switches models behind one OpenAI-compatible API | 5,268 |
| [Bedrock Chat](/react/project/bedrock-chat/) | Chat and agent application built on Amazon Bedrock | 1,323 |

Browse the [vLLM gallery](/vllm/) for serving tools, or our [Ollama ecosystem overview](/blog/ollama-ecosystem-2026/) if you want models that run on far smaller machines.

**How we counted:** on 9 December 2026 we read the project files for all 82 galleries, removed duplicates by repository name, and matched each project's description text for the terms above. Descriptions are short summaries, so the counts will miss projects that support a tool without saying so.

## FAQ

### Is Amazon Ergo open source?

It is open-weight. You can download and modify the weights under Amazon's own license, which has an acceptable use policy and a revenue condition for model-as-a-service businesses. Open weights do not mean the training data is available.

### How much does Amazon Ergo cost?

On Amazon Bedrock's global profile it costs $1 per million input tokens, $3 per million output tokens and $0.03 per million cached input tokens read. The US profile costs 10% more. The weights are free to download, but you pay for the hardware.

### Can I run Amazon Ergo locally?

Only on very large hardware. The smallest published checkpoint is 626 GB, and the vLLM recipe estimates a 980 GB minimum of GPU memory.

### Is Amazon Ergo better than Claude, GPT or Gemini?

Not overall. It scores 38 on the Artificial Analysis Intelligence Index, below Claude Opus 5.5 (59), GPT-6.2 Astra (62) and Gemini 4 Neon (62). It is cheaper per token than all three and beats some of them on individual benchmarks Amazon reports.

### Does Amazon Ergo support images?

No. Input and output are text only in this release.

## Sources

- Announcement and vendor benchmarks: [Introducing Amazon Ergo](https://www.aboutamazon.com/amazon-ergo)
- Bedrock specifications, APIs and Regions: [Amazon Ergo 1.0 model card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0.html)
- Coding tool setup: [Amazon Ergo coding tools](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0-coding-tools.html)
- Bedrock availability: [Amazon Ergo is now available on Amazon Bedrock](https://aws.amazon.com/about-aws/whats-new/2026/11/amazon-ergo-open-weight-foundation-model-amazon-bedrock/)
- AgentCore support: [AgentCore harness supports Amazon Ergo](https://aws.amazon.com/about-aws/whats-new/2026/12/agentcore-harness-amazon-ergo/)
- Pricing: [Amazon Ergo pricing](https://aws.amazon.com/products/ergo/pricing/)
- Weights and limitations: [Amazon-FMR/Ergo on Hugging Face](https://huggingface.co/Amazon-FMR/Ergo)
- License: [Amazon Ergo Open-Weights License](https://huggingface.co/Amazon-FMR/Ergo/blob/main/LICENSE.md)
- Serving requirements: [vLLM recipe for Ergo](https://github.com/vllm-project/vllm/blob/main/recipes/models/Amazon-FMR/Ergo.yaml)
- vLLM model support: [Add Ergo support, pull request 71117](https://github.com/vllm-project/vllm/pull/71117)
- LiteLLM bug: [Ergo reasoning effort ignored on Converse](https://github.com/BerriAI/litellm/issues/55752)
- Independent evaluation of Ergo: [Artificial Analysis: Amazon Ergo](https://artificialanalysis.ai/models/amazon-ergo)
- Comparison scores: [Artificial Analysis model leaderboard](https://artificialanalysis.ai/leaderboards/models)
- GPT-6.2 Sol results: [Artificial Analysis: GPT-6.2 Sol](https://artificialanalysis.ai/models/gpt-6-2-sol)
- Agent benchmark: [Terminal-Bench leaderboard](https://www.tbench.ai/leaderboard)
- Claude prices: [Anthropic API pricing](https://platform.claude.com/docs/en/about-claude/pricing)
- OpenAI prices: [OpenAI API pricing](https://developers.openai.com/api/docs/pricing)
- Gemini prices: [Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing)
- Release context: [TechCrunch on Amazon's first open-weight model](https://techcrunch.com/2026/12/01/amazon-releases-its-first-open-weight-model-ergo-to-protect-enterprise-exhaust/)
- Policy context: [CNBC on the Ergo release](https://www.cnbc.com/2026/12/01/aws-ergo-open-weight-ai-model.html)
