# 0013. Each seat's lens starts with the person's agent card and their decision memory

- Status: Accepted (the recommendation)
- Area: Personal context · Reversibility: medium · Call: product
- Date: 2026-12-04

## Context

Planned as it was, a lens is a snapshot of the Jira and Confluence objects linked to one person, with no priorities, no direction and no memory. On a real site most content is readable by the whole team, so two real lenses can overlap heavily and the agents converge, which is the groupthink the entry claims to fix; the demo hides this because the persona lenses are seeded to differ. Settled by the owner on 4 Dec 2026, before PR-0 fixes the contract.

## Options

| Option | Tradeoff |
|---|---|
| **Card + decision memory** (chosen, recommended) | Each agent argues from its person's stated goals and record, not only from shared content; about one more D1 day after Join 1 and a few hours of D2 scenario content. |
| Card only | Half the work and no SQL query; the agents know their person's priorities but not what that person decided before. |
| Lens snapshot only | No extra work; on a real site the lenses can overlap and the agents converge, which weakens the core claim. |

## Decision

Card + decision memory. Independence needs different context, not only separate prompts: a card written by the person and the decisions they owned differ between two people even where the site's content does not, and both reuse the lens, readers and sharing rules already built.

Prototype to settle it: not needed

## Consequences

- Agent card: a Confluence page the person writes, labelled breakout-bubble-card, with their role, priorities, constraints and direction. The lens read finds it with one CQL search run as the person (label and creator = currentUser(), newest first) and stores it first in the lens as evidence of kind card, with an excerpt of at most 1,500 characters. A persona's card is a seeded page tagged for that persona only.
- Decision memory: the seat's three most recent decisions that the person or persona owned and decided in closed, non-replayed breakouts, from the decision table, plus for a persona the seeded history in its scenario data, which the composition root hands to the engine. openCollab and acceptInvite add them to the stored lens as evidence of kind memory, each with the decision's title, outcome, reason and a link.
- A memory item's object id is the earlier breakout's decision page (confluence:ID) when it has one, so the existing readers check applies unchanged for a real seat; otherwise decision:ID, or history:KEY for seeded history, and for a persona seat its readers are the earlier breakout's participants.
- The card and memory are ordinary evidence under 0004: a claim citing an object the other person cannot read is held, and the paraphrase check's private excerpts include the card and any memory item the other person cannot read. Neither enters the brief.
- Prompt budget: within the own lens's 1,900 tokens, the card takes at most 500 and memory at most 400; budgetPrompt drops the lowest-ranked lens objects first, then the oldest memory items, and never the card.
- Without Confluence, or without a labelled page, a seat has no card and the panel says which; memory then uses decision:ID items.
- The baseline's single agent gets both cards and both memories, so the comparison stays fair.
- The scenario format gains, per persona, a card page and one or two history items; the seeder writes the card as an ordinary seeded page and no engine seeding command is needed.
- Built in PR-24 (D1, 1.0 d, 14 Dec PM to 15 Dec AM), after Join 2 and before the baseline runs start; PR-0 carries the types.
- Roadmap, not built: notes the agent drafts from each breakout, which the person approves before the agent may use them.
