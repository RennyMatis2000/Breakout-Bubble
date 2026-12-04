---
name: breakout-bubble
description: Open a Breakout Bubble breakout on a Jira work item, read its phase, or list the decisions waiting on the signed-in person. Use it when two people disagree or need each other's context on a work item and want their agents to write sealed positions from separate evidence, review each other and route the judgement calls to their owners.
allowed-tools: start-breakout get-breakout-phase list-waiting-decisions
---

# Breakout Bubble protocol

A breakout runs between two seats, A and B. Each seat's agent reads only its own person's lens, writes a sealed position, then reviews the other side after both are sealed. The breakout records its decisions in Confluence.

## Actions

- `start-breakout`: opens a breakout on a work item with Alex or Sam (seeded demo work items) or a teammate. It queues the work and answers at once; it never waits for the agents. The person then approves the brief on the work item's Breakout Bubble panel, and a teammate must accept the invitation first.
- `get-breakout-phase`: returns each breakout on a work item with its phase and what it waits for next.
- `list-waiting-decisions`: returns the decisions whose owner is the signed-in person, optionally for one work item.

Each action answers in well under 20 seconds and returns status only, never evidence or positions.

## Protocol rules

1. **Separate-lens citations.** Every claim cites objects from its own seat's lens or the approved brief. A citation outside what that agent could see fails the check in code. Do not merge or restate the two sides' evidence.
2. **Sealed before reveal.** Neither position is visible to the other side until both are sealed. Do not ask a breakout for one side's position early.
3. **Crossing.** Anything that moves to the other side must cite only objects both people can read. Otherwise it is held until its owner shares or declines it, and a held item is shown only as withheld.
4. **Echo flags.** When both positions take the same stance on mostly the same evidence, the breakout flags an echo and reviews in devil's-advocate mode. Report an echo flag as a warning about silent convergence, not as agreement.
5. **Owner routing.** Each judgement call goes to the seat whose domain it is (in the demo, product to Alex and back end to Sam), otherwise to the work item's assignee, then to the initiator. Only the owner decides; point other people to the panel.
6. **Budget.** A site may start a few breakouts per UTC day. When the budget is spent, say that it resets at 00:00 UTC.

## Errors

- No work item key: ask for it, as in KAN-1.
- No other person: ask whether the breakout is with Alex, Sam or a teammate.
- A refused start returns the reason; repeat it plainly and do not retry on your own.
