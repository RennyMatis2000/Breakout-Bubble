# 0010. Enforce the module boundaries, the visible-set type, content-free logging, secrets, docs, CI supply chain, verification and the collab model by tooling from PR-0

- Status: Accepted (the recommendation)
- Area: Guardrails · Reversibility: medium · Call: technical
- Date: 2026-12-04
- Rules and enforcers: [guardrails.md](guardrails.md)

## Context

Two developers build through coding agents, which copy the nearest example; the entry's guarantees must not depend on every agent remembering a rule.

## Options

| Option | Tradeoff |
|---|---|
| **Checks from day one** (chosen, recommended) | About a day in PR-0; every later PR is held to the rules automatically. |
| Review only | Faster start; the rules drift once one workaround is copied. |

## Decision

Checks from day one. The guarantees are the entry's claim, so they sit in types, lint and checks rather than in prose.

Prototype to settle it: not needed

## Consequences

- PR-0 builds every check in guardrails.md except the formal one, which the engine PR builds.
- CI is npm run ci, run locally and on GitHub once the repository is pushed.
- Threat model: the checks catch a builder's accidental mistakes, not a determined evader; reviewers rate a bypass nobody would write by accident as low.
- AGENTS.md holds the agent instructions; CLAUDE.md imports it with @AGENTS.md.
- Added 4 Dec 2026 at the owner's request to keep billing at $0: a manifest check bans the billable llm and container modules and unlisted egress.
