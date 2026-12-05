# 0008. Run agent turns on free open-weight models through Forge egress: Cloudflare Workers AI first, Groq as fallback; Rovo is the chat front door

- Status: Accepted (the recommendation)
- Area: AI engine · Reversibility: medium · Call: technical
- Date: 2026-12-04

## Context

The budget is $0: Forge LLMs bill the developer for every token. A 4 Dec 2026 lookup (docs/research/free-ai-routes-2026-12-04.md) found only Cloudflare Workers AI and Groq still offer cardless free APIs permitted in apps others use, with no training on prompts and with tool calling and JSON output. Forge apps cannot create automation rules, and agents started by automation may only call GET actions. Codegeist rules permit third-party APIs.

## Options

| Option | Tradeoff |
|---|---|
| **Free open models via egress** (chosen, recommended) | $0 and unattended; one shared daily quota across all judges, and free tiers changed often in 2026. |
| Rovo via Jira Automation | Each site pays its own credits; each judge's admin builds a rule by hand, results return by web request, identity undocumented. |
| Forge LLMs (Claude Haiku) | Simplest and most reliable; about 3 cents per collab billed to the developer. |

## Decision

Free open models via egress. It is the only route that costs nothing and works on a fresh judge site without setup by the team or the judge.

Prototype to settle it: Day 1: from a Forge async consumer, call Cloudflare Workers AI gpt-oss-120b and Groq gpt-oss-120b with a tool-call schema for a position, and measure latency and tokens per turn.

## Consequences

- The model adapter calls Cloudflare Workers AI (gpt-oss-120b) first and Groq (gpt-oss-120b or qwen3.8-27b) on failure or quota; switching provider or model is configuration.
- Both seats use the same model; diversity comes from context and protocol, and the write-up says so.
- API keys are encrypted Forge environment variables; the manifest declares both providers as backend egress.
- Prompts stay compact: lens excerpts are capped so one call fits Groq's 8,000 tokens per minute.
- A per-site daily model budget is enforced, with a plain message when the shared free quota is used up.
- Demo collabs for the video are recorded early; the baseline harness's many runs must not exhaust the shared quota (settled in the architecture).
- Structured output uses tool calling with a JSON schema, validated by the domain core; output that fails validation is retried once.
- Refined 4 Dec 2026 after the Claude review: a Retry takes one of the site's daily breakout starts, so the cap of 3 a day also bounds retried turns, and one site takes at most about 228k tokens a day.
- Refined 5 Dec 2026 when building PR-1: Cloudflare runs alone until a Groq key exists. A route whose key is unset is absent: calls skip it and send it nothing, the setup report lists it as not configured, and Cloudflare's daily quota spent alone moves a turn to waiting_quota. Setting GROQ_API_KEY turns the fallback on with no code change.
