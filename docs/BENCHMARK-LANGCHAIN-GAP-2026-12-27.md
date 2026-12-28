# SourceA vs LangChain benchmark — gap table (2026-12-27)

Benchmark (public docs, checked 2026-12-27): LangChain = agent framework
(create_agent, model/tool integrations, middleware); LangGraph = low-level
orchestration runtime (durable execution, streaming, human-in-the-loop,
persistence); LangSmith = tracing/evaluation/prompt/deployment platform;
plus Deep Agents harness, LangSmith Fleet templates, install-in-one-line
docs, integrations ecosystem, templates, community, distribution.
Source: langchain-ai/docs LangGraph overview (raw.githubusercontent.com).

Fundamental read: LangChain wins on developer distribution — a developer
installs in one line, follows a quickstart, picks integrations/templates,
then gets observability/eval. SourceA's differentiator is different and
must not be diluted: modular platform + agent identity/trust/discovery
(claimed owner, expiring verification receipt, auditable execution).
Close the distribution gaps; do not clone the framework.

| # | Capability | LangChain | SourceA before | Gap | Action / owner / proof |
|---|---|---|---|---|---|
| 1 | Framework/agent loop | create_agent, middleware | Forge, Kernel/runtime, Chat Unify (platform, not a pip framework) | Partial — different shape | Keep platform shape; expose via docs/quickstart. Owner: SourceA platform. Proof: /docs live |
| 2 | Orchestration runtime | LangGraph durable/stateful/HITL | Cloud Workers & workflows; LangGraph in stack | Partial | Document stack honestly; durable/HITL surface = next build line. Owner: Kernel. Proof: /docs integrations |
| 3 | Observability/eval | LangSmith tracing, datasets, judges | Evaluation & Proof, sourcea-boot PASS/BLOCK, receipts | Partial — no tracing UI/datasets | Eval surface documented; tracing/dataset surface = next build line. Owner: Eval. Proof: /eval, /docs#evaluation |
| 4 | Integrations ecosystem | Hundreds of packages | No catalog page; stack unnamed for developers | **High** | **Built: /docs#integrations catalog, Live/Stack/Roadmap labels** |
| 5 | Docs/quickstart | Install + quickstart in minutes | No /docs, /quickstart page (404-class gap) | **High** | **Built: /docs + /quickstart alias, pip install sourcea-boot** |
| 6 | Templates/examples | Fleet/templates, examples | No templates surface | **High** | **Built: /docs#templates (3 starters) + /templates alias** |
| 7 | Machine-readable distribution | Docs + registries | llms.txt live; no developer index | Medium | **Built: data/developer-index.json + llms/sitemap entries** |
| 8 | Community | Large OSS community | sourcea-boot MIT on GitHub/PyPI; no community surface | High, slow | Next: GitHub Discussions/examples repo; no fabricated counts. Owner: DevRel (founder-gated) |
| 9 | Deployment platform | LangSmith deployment | Cloud Workers; no self-serve deploy docs | Medium | Next: deploy guide from existing Workers surface. Owner: Cloud Workers |
| 10 | Identity/trust/discovery | Not their seat | Agent Atlas 60 entries/24 domains/30 lessons, expiring receipts | **SourceA ahead** | Amplify in docs/llms; claim flow = next build line. Owner: Atlas |

Honest limits: no verified revenue/customers/users claimed anywhere.
Roadmap items (public MCP, API/SDKs) are labelled Roadmap, not Live.
