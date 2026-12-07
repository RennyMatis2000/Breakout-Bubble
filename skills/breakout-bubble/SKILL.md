---
name: breakout-bubble
description: Open a Breakout Bubble breakout on a Jira work item, read its phase, or list the decisions waiting on the signed-in person. Use it when two people disagree or need separate evidence lenses, sealed positions, cross-review, and owner-routed decisions recorded in Confluence.
allowed-tools: start-breakout get-breakout-phase list-waiting-decisions
---

# Breakout Bubble protocol

Breakout Bubble runs a structured, sealed two-agent review on a single Jira work item. Every action returns **status only** in well under 20 seconds so chat and peer agents never block on background model turns or leak private evidence across seats.

Read the focused references when you need exact details:

- [references/protocol.md](references/protocol.md) — lifecycle phases, privacy/crossing guarantees, echo detection, and owner routing rules.
- [references/actions.md](references/actions.md) — action inputs, output shapes, idempotent retry behaviour, and refusal handling.

## When to invoke this skill

- Two teammates (or the seeded demo personas Alex and Sam) disagree on a Jira work item or hold different context.
- A user asks which phase a breakout on a work item is in, or what human step it is waiting for.
- A user asks which breakout decisions are waiting on them to decide.

## Quick workflow

1. Call `start-breakout` with `workItemKey` (e.g. `KAN-1`) and `invitee` (`Alex`, `Sam`, or a teammate's Atlassian account ID).
2. Return the breakout ID, phase, panel link (`/browse/<KEY>`), and pending human step (`accept` for an invited teammate, then `approve-brief` on the panel). Do **not** wait or poll for agent turns.
3. Use `get-breakout-phase` when asked for current status; report the phase, next step, and panel link.
4. Use `list-waiting-decisions` when asked what needs a decision; list oldest first and point owners to the panel.

## Non-negotiable rules

- **Separate-lens citations:** each seat sees only its own person's evidence (plus its agent card and up to 3 past decisions) and the approved brief. Never merge or restate private evidence in chat.
- **Sealed before reveal:** neither position crosses until both seats seal. Never claim to preview an unrevealed position.
- **Crossing holds:** any claim, stance, gap, or answer citing or paraphrasing private evidence is held as `withheld` until its owner explicitly shares it on the panel (irreversible and logged).
- **Echo check:** matching stances with citation Jaccard `>= 0.5` trigger a deterministic warning and devil's-advocate cross-review with zero extra turns. Report an echo as a convergence warning, not agreement.
- **Fail fast:** if an action refuses (for example `budget-spent` until `00:00 UTC`), relay the message verbatim and do not retry in a loop.
