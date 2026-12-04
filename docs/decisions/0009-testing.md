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
