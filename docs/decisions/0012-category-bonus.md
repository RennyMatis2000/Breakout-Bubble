# 0012. Enter Apps for Software Teams and aim for Best Agents, with a reusable rovo:skill and fast Rovo actions

- Status: Accepted (the recommendation)
- Area: Category and bonus prize · Reversibility: easy · Call: product
- Date: 2026-12-04

## Context

A submission names one category and can win at most one bonus. All three scenarios are software decisions. The app must work on a fresh judge demo site, which includes Rovo.

## Options

| Option | Tradeoff |
|---|---|
| Best Agents | GA modules, works on demo sites, central to the idea; probably the most crowded bonus. |
| **Best Agents with changes** (chosen, recommended) | Adds a rovo:skill (Preview) so other agents can really invoke the protocol and keeps actions under Rovo chat's ~20 s; about +0.5 developer-day net after moving the Teamwork Graph lens to stretch. |
| Best Teamwork Graph | Most on-theme and likely fewer entrants; the planned use is a small Preview add-on that needs an org admin. |

## Decision

Best Agents with changes. A Gemini critique (docs/research/bonus-critique-2026-12-04.md) found plain actions are callable only by the app's own agent and Rovo chat gives up after about 20 s; a rovo:skill carrying the protocol makes the Best Agents claim true and less of a thin wrapper, while Teamwork Graph shows Preview problems on demo sites.

Prototype to settle it: Day 1: confirm a rovo:skill declared with app.rovo is invocable by another Rovo agent on a demo site, and measure Rovo chat's action timeout.

## Consequences

- rovo-front-door is the bonus case and comes first after the end-to-end slice; it gains a rovo:skill carrying the protocol rules (separate-lens citations, echo flags, owner routing).
- Rovo actions answer fast: reads return status, and start actions queue the work rather than waiting for a collab.
- The manifest carries app.rovo (tag, description, keywords) from the first deploy, since deployments without it are blocked from 5 Jan 2027.
- teamwork-graph-lens moves to stretch with assignable-agent and mcp-seat; the write-up presents Teamwork Graph as the shared base.
