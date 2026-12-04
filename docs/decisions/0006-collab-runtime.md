# 0006. Run each agent turn as one async event and notify screens with a content-free Realtime message they answer by re-reading

- Status: Accepted (the recommendation)
- Area: Background jobs and live updates · Reversibility: medium · Call: technical
- Date: 2026-12-04

## Context

Model calls are slow and a collab needs several; it must run with nobody watching. UI-invoked functions stop at 25 s; async consumers run up to 900 s with at-least-once delivery; background functions can only use publishGlobal, which does not enforce product permissions unless the channel is token-locked.

## Options

| Option | Tradeoff |
|---|---|
| **Event per turn, notify then pull** (chosen, recommended) | Runs unattended, parallel sealed round, one place for sharing rules; needs idempotent turns and token-locked channels. |
| One long job per collab | Simple orchestration; one failure loses the run, no parallel seal, no pause for human steps, 900 s cap. |
| Driven from the screen | No queue; 25 s per model call and the collab stops when the tab closes. |

## Decision

Event per turn, notify then pull. Only this option runs a collab with nobody watching, seals both positions in parallel and keeps every sharing decision inside the resolver that serves each viewer.

Prototype to settle it: not needed

## Consequences

- Each agent turn (position, review, ask answer, devil's-advocate round) is one queue event carrying a turn id; a repeated delivery of a finished turn re-runs only the idempotent follow-up step, never the model call.
- The consumer calls the model, then the engine command, which validates, writes, logs and publishes.
- Notices go out with publishGlobal on a channel locked by signRealtimeToken claims (collab id, participants); the panel gets a subscribe-only token from a resolver that checks the viewer belongs to the collab.
- Notices carry only the collab id, phase and version; the panel re-reads through a resolver that applies the sharing rules for that viewer.
- A concurrency key per model provider bounds parallel calls to its free-tier rate limit; a rate-limited turn is re-queued with a delay; a turn that fails twice is marked failed with a Retry action.
- Consumers declare timeoutSeconds high enough for the slowest model call, at most 900.
- Refined 4 Dec 2026 in architecture.md (Flows 9 and 10): one concurrency key of 2 per install, since a turn's route is chosen when it calls; a rate-limit or provider error gives its attempt back, so only replies with output count toward the two attempts; every write after a claim is fenced by a lease token; a turn waiting for quota resumes after 00:00 UTC.
- Refined 4 Dec 2026 after the Claude review: the publish turn is idempotent (a fixed page title looked up before create, a remote link keyed by the collab id, a version-checked page update, and a turn id carrying the collab version at which recording began); a turn whose result is stored when its second attempt's lease expires is taken over without spending an attempt; and decisions are inserted only while the collab is reviewing, with no move to recording while a decision is open.
