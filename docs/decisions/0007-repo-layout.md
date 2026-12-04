# 0007. Keep the code outside OneDrive as one Forge app split into module folders with CI-checked import rules

- Status: Accepted (the recommendation)
- Area: Repo layout · Reversibility: medium · Call: technical
- Date: 2026-12-04

## Context

The planning folder syncs to OneDrive, whose file locks break npm installs. Two developers, one working through coding agents, need modules with typed contracts that do not collide.

## Options

| Option | Tradeoff |
|---|---|
| **Module folders with import rules** (chosen, recommended) | Small typed contracts and one build; boundaries rely on a CI import check. |
| npm workspaces | Stronger package boundaries; more build setup and Forge bundling risk. |
| Layered folders | Familiar; each feature spans three folders and the developers collide. |

## Decision

Module folders with import rules. Each module has one owner and one public entry, the guarantees sit in domain and engine where nothing can bypass them, and the app stays one Forge build.

Prototype to settle it: not needed

## Consequences

- The code lives in the private GitHub repository Breakout-Bubble (created 4 Dec 2026 with only a README). PR-0 works in a clone at ~/projects/breakout-bubble, outside OneDrive, and copies docs/decisions into it.
- Folders: src/domain, engine, turns, store, lens, model, log and testing (first developer: rules and machinery); src/frontend, resolvers, seed, confluence, notify, rovo, skills/ and baseline/ (second developer, the creative one: screens, scenarios, the decision page, the Rovo agent and skill). Revised 4 Dec 2026 at the owner's request: the two tracks run in parallel from a contract PR-0, so neither waits on the other.
- Each folder exposes one index.ts; domain types are the shared contract.
- A CI import check enforces the rules: domain imports nothing; only engine writes collab tables; frontend reaches the back end only through resolvers; only store imports the SQL client.
