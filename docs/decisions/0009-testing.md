# 0009. Test the engine through ports with fakes and a scripted model, prove the rules on the domain core, and verify end to end on the developer site

- Status: Accepted (the recommendation)
- Area: Testing · Reversibility: medium · Call: technical
- Date: 2026-12-04

## Context

Model output varies between runs and real calls spend the shared free quota; the guarantees must be proven in code; two developers merge often over two weeks.

## Options

| Option | Tradeoff |
|---|---|
| **Ports and fakes** (chosen, recommended) | Fast, repeatable tests with no network; needs the engine written against interfaces from the start. |
| Mostly on the developer site | Most realistic; slow, flaky and spends quota. |
| Mock Forge modules | Familiar; tests bind to Forge call shapes and break on refactors. |

## Decision

Ports and fakes. Most tests run in seconds without network or quota, and the delete-the-AI guarantees are proven by tests on pure functions rather than by model behaviour.

Prototype to settle it: not needed

## Consequences

- The engine depends on ports: CollabStore, LensSource, ModelAdapter, Notifier, DecisionPublisher; Forge-backed adapters live in store, lens, model, notify and confluence.
- Tests use an in-memory store, a scripted model that replays recorded replies and seeded lenses.
- The domain core gets unit tests and generated-input property tests for the rules (no citation outside the visible set passes; nothing crosses without both readers; the reveal happens once).
- A live smoke test against the real providers runs by hand, not in CI.
- End-to-end checks run on the developer site through the project's verification skill.
- Test runner: Vitest.

## The fakes

Moved from `AGENTS.md` on 5 Dec 2026 so that Codex, which reads at most 32 KiB of it, reads it whole. `AGENTS.md` keeps the rules and links here; this is their reference.

`src/testing`: `FakeEngine` (a scripted `PanelView` for every phase and a replayed run, a scripted `SetupView` from `setup()` with both routes answering and the check set `held-answer` active, each demo seat with one agent card and two memory items; the revealed scripts follow the flows: gaps, asks and answer turns come only from a review that is done, so the reviewing script's failed review B has none, the escalated and recording scripts hold one answer of A's, a closed breakout's holds are `expired` with no share or decline, and the replayed run is an echo because its two positions share a stance and their citations; every `can*` flag and every visibility follows the seat the viewer acts for, as the real engine's will: on a real breakout (invited, declined, withdrawn) the seat comes from `actor.accountId`, A for `scriptedAccounts.A` and B for `scriptedAccounts.B`, and `actAs` is ignored, while on a demo breakout it is `actor.actAs`, so one account plays both personas and the panel shows the "Act as" switch only on a demo breakout; seat A is the initiator and alone withdraws, edits and approves the brief, seat B alone accepts or declines, a held item's owner sees its text with share and decline while the other seat sees it withheld without them, each decision's owner decides and the other participant reopens, and a viewer acting as no seat may do nothing; every command checks the viewer's own view and returns `not-allowed` for what that view does not offer, `wrong-phase` for an action the phase lacks and `not-found` for an unknown breakout or item; a turn id carries the collab and the work item the view was read on, so `agentView` reports that turn's own seat, kind and route on that work item, with the post-trim prompt of its seat, the card and memory first, then the work item, the seat's own lens and the approved brief, a removed brief item in neither seat's prompt; each object passes its readers, so the other seat sees a card, a private memory item and a private page as `{ kind: 'private' }` under their own kind while a shared memory item stays a normal reference; `agentView` and `log` return `not-allowed` where the view's `canSeeInputs` or `canSeeLog` is false; and the log follows the phase: the reads and the invitation before acceptance, the reveal, holds, asks and answers only once revealed, each decision when decided, and an `expire` for every hold left at close), `InMemoryStore` (every unique key in `uniqueKeys`; an update that would repeat one changes nothing and rejects with `DuplicateKeyError`, code `SQL_EXECUTION_ERROR` and MySQL's "Duplicate entry" message, as Forge SQL does, and an update returns only the rows whose values changed, as affected rows do), `FaultyStore` (numbers each statement as it starts and crashes once, before or after that statement, even when statements overlap), `InlineQueue` (drops pushes, repeats and parallelises deliveries, redelivers at once after a crash and after `afterSeconds` on a retry, waiting on its timer: real time by default, so the baseline's live routes wait for a rate-limit reset, and a `FixedClock`, whose `sleep` moves the clock, in tests), `ScriptedModel`, `FixtureLensSource`, `FixedClock` and recording fakes for the notifier and publisher. `src/index.ts` wires `FakeEngine` until the PR that wires the real engine removes it and adds the rule that `src/index.ts` never imports `src/testing`.
