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

## Implementation reference

Moved from `AGENTS.md` on 5 Dec 2026 so that Codex, which reads at most 32 KiB of it, reads it whole. `AGENTS.md` keeps the rules and links here; this is their reference.

`src/model` and `src/domain/schemas.ts`, `prompt.ts` (PR-1): `createModelRoutes({ io, logger, recordedRuns, liveRoutes?, checkSets? })` builds the `ModelAdapter`; `src/index.ts` passes `forgeIo` (Forge's `fetch`, the system clock, `process.env`) and tests a fake `fetch`, clock and env. A check set is `src/model/check-sets/<name>.json`, `{ scenarioId, replies: RecordedReply[] }` with one reply per replay key, listed in `checkSetFiles` in `check-sets/index.ts`; a test fails on a file not listed or not parsing. A replay call with no reply (wrong key, wrong mode, no `ModelCall.replay`, or a `REPLAY_SET` naming no valid set) returns `output: null` on route `replay`, which every parser rejects, so the turn fails after its retry; the log carries the cause as `errorCode`. Replies are read with `replyParsers` (`parsePosition`, `parseReview`, `parseAnswer`) and the tools in `modelTools` (`submit_position`, `submit_review`, `submit_answer`); a parser returns `ParseResult<T>`, `{ ok: true, value }` or `{ ok: false, reason }`, whose reason names the failing path and never quotes the reply. `budgetPrompt(view, protocol)` takes `VisibleView.lens` ordered card first, then memory newest first, then ranked objects best first, and drops ranked objects from the end, then memory from the end. A live call's outcome follows what the provider reported (`classifyReply` in `src/model/providers.ts`): a completion, or a tool call the provider refused as the model's own malformed generation (Groq's HTTP 400 `tool_use_failed`, returned as output null), is `output` and uses up an attempt; a 429 naming a per-day limit (Cloudflare's 3036, Groq's tokens or requests per day, or `x-ratelimit-remaining-requests` 0) spends that route's day; any other Groq 429 is `rate-limited` after the later of `retry-after` and `x-ratelimit-reset-tokens`, however long; anything else, an HTTP 200 without a completion included, is a `provider-error` after `retry-after` (seconds or an HTTP-date) or 60 s. When no route answers, the call is `quota-spent` only when every route that has its secrets spent its day, and otherwise carries the wait of the route that resets last, so a retry after `retryAfterSeconds` reaches no route before its reset. A route whose key or account is unset is absent: a call skips it and sends it nothing, `ping()` lists it as failed with `missing-secret:<VAR>`, and when every route is absent a call is a `provider-error` naming the missing variables, so Cloudflare runs alone until `GROQ_API_KEY` is set. A completion without `usage` reports tokens estimated from the request and response bodies at `promptBudget.charsPerToken`, never 0, and its log line carries `errorCode: usage-estimated`. An error code is built only from the HTTP status and the provider codes the adapter knows, as `http-503`, `http-429:3040` or `http-400:tool_use_failed`, never from provider text. Each tool's JSON schema states every rule its parser checks, so a reply passes both or neither: a citation matches `isObjectId`'s pattern and its description names the form (`jira-comment:10001`), text is non-blank, and a review gap's `domain` and an ask's `gapIndex` may be null or left out, both read as none; only the rule that `gapIndex` names a gap of the same review, which JSON Schema cannot state, is the parser's alone. `schemas.test.ts` fails when the two disagree. Workers AI's reported prompt tokens do not grow with the tool schema, so its model cannot be relied on to read the schema's descriptions: every turn prompt's protocol text states the citation form itself (each id written exactly as it appears before its title, as `jira-comment:10001`, never a bare number). Live, gpt-oss-120b on Workers AI cited a bare number in 3 of 7 first attempts without that line and in 0 of 8 with it (5 Dec 2026).
