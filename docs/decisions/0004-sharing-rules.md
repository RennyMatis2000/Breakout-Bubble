# 0004. Agents read their whole lens, but anything that crosses sides must cite only objects both people can read

- Status: Accepted (the recommendation)
- Area: Security: data sharing between seats · Reversibility: hard · Call: technical
- Date: 2026-12-04

## Context

Content crosses sides in the brief, revealed positions, gaps, answers to asks, the Confluence decision page and the log view. Separate lenses are the point of the entry, the other person need not be present, and some of a lens may be unreadable to the other person.

## Options

| Option | Tradeoff |
|---|---|
| **Share only what both can read** (chosen, recommended) | Keeps separate minds and the absent owner; needs a hold-and-ask flow and an overlap check for paraphrased private text. |
| Intersection lenses | Leak-proof by construction; the lenses barely differ. |
| Author approves before reveal | A human safety net; needs the person present and slows every collab. |

## Decision

Share only what both can read. It preserves the different contexts the entry depends on and the absent-owner flow, while code, not the model, decides what crosses.

Prototype to settle it: not needed

## Consequences

- Every crossing item (brief item, revealed claim, gap, ask answer) must cite only objects whose readers include both participants; otherwise the engine holds it, shows it as withheld and asks the owner to share or decline; a share is logged with effect share.
- A deterministic overlap check compares crossing claim text with the author's private excerpts and holds claims above a threshold; the write-up states this is defence in depth, not proof.
- Lens text is untrusted model input; the sharing rules run after the model answers, so a manipulated model cannot push a private object across.
- The Confluence decision page carries links rather than excerpts for cited objects and shows withheld claims only as withheld.
- The log view shows each person only the objects they can read; others appear as a private object.
- The baseline agent, which sees both lenses, runs only on demo collabs.
- The seeder adds one private object per persona so a judge sees a held item.
- Refined 4 Dec 2026 after the architecture review: a Jira comment with a role or group visibility restriction counts as readable by its own seat only; held claims, gaps and answers share one hold table (held, shared, declined, expired); a gap still held or declined takes no part in resolution and reaches the other side and the page only as withheld; an item the initiator removes from the brief is dropped from both agents' views.
- Refined 4 Dec 2026 after the Claude review: an ask's question crosses like a claim, so an ask whose question overlaps the asker's private excerpts, or whose gap is held, is withheld, logged as hold and never sent to the other agent; and since hold rows are written after the item becomes visible, crossing fails closed: views and prompts recompute it from the stored item, and an item whose hold row is missing stays withheld until the row is written.
