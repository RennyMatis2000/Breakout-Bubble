# 0005. Build the core first, then the Rovo front door and Teamwork Graph lens; the assignable agent and MCP seat are stretch

- Status: Accepted (the recommendation)
- Area: Scope · Reversibility: medium · Call: product
- Date: 2026-12-04

## Context

The 13 core features come to about 28 developer-days against about 26 available (5 to 17 Dec, two developers); the four flagged extras add 8.5.

## Options

| Option | Tradeoff |
|---|---|
| **Core, then two extras** (chosen, recommended) | Keeps two bonus cases open at low risk; the assignable agent and MCP seat start only if ahead on 14 Dec. |
| Core plus all four extras | About 10 days over capacity; something slips into the video and buffer days. |
| Core only | Closest to capacity; no bonus-specific feature. |

## Decision

Core, then two extras. The core proves the entry's claim; the two small extras each carry a bonus case; the two larger ones need an outside host or judge-side admin setup.

Prototype to settle it: not needed

## Consequences

- A thin end-to-end slice is built by 9 Dec and verified live by 10 Dec noon.
- rovo-front-door and teamwork-graph-lens start after the slice lands on time.
- assignable-agent and mcp-seat start only if the build is ahead on 14 Dec; otherwise they are the write-up's roadmap.
- Revised 4 Dec 2026 by decision category-bonus: rovo-front-door (with a rovo:skill, about 4 days) follows the slice; teamwork-graph-lens joins the stretch features.
- Found 4 Dec 2026 in the architecture review: a rovo:agentConnector's transport is a Forge Remote endpoint, not a Forge function, so assignable-agent needs an outside host that the $0 budget and the egress guardrail rule out; it stays roadmap unless the owner approves a host.
- Revised 4 Dec 2026 by the owner after the Claude review: both tracks were full up to the 9 Dec join, leaving no time for the joint live run, so the slice is verified in a named half-day box on 10 Dec AM; the later Track A PRs move half a day, Join 2 moves to 14 Dec AM, and D1's committed work rises from 9.5 to 10.0 days.
