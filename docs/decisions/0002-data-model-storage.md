# 0002. The collab engine is the only writer of collab state, stored in Forge SQL, with the guarantees in a pure TypeScript domain core

- Status: Accepted (the recommendation)
- Area: Data model and database · Reversibility: hard · Call: technical
- Date: 2026-12-04

## Context

The sealed round, the citation check, the permission intersection and the echo check are rules over collab data; they are the delete-the-AI test. Two developers and their coding agents write the modules, and the two sealed positions arrive from parallel background jobs.

## Options

| Option | Tradeoff |
|---|---|
| **Engine-owned, Forge SQL** (chosen, recommended) | One owner for every rule and plain SQL queries; no foreign keys or multi-statement transactions, so each write is one row plus one conditional phase update. |
| Engine-owned, KVS documents | Atomic conditional transactions of up to 25 operations and no migrations; at most 7 indexes per entity and a Forge-specific query API. |
| Table per feature, Forge SQL | Easy to split between developers; the sealing and sharing rules spread across modules. |

## Decision

Engine-owned, Forge SQL. Each piece of state has one owner and callers know only the engine's commands, so the rules cannot be bypassed; SQL answers cross-collab queries plainly and is familiar to the team and its agents.

Prototype to settle it: PR-0: run the schema migration on install on a demo site, then fire two concurrent position submissions and confirm exactly one reveal.

## Consequences

- Entities: EvidenceObject (snapshot: id, kind, title, excerpt, source_url, readers, fetched_at), Lens, Collab, Seat (participant, real or persona), Brief, Position (claims and citations as JSON), Gap, Ask (answered, held, shared or declined), Decision (status, dismissed gaps with reasons), LogEntry (insert only).
- Engine commands: openCollab, approveBrief, submitPosition, raiseGap, ask, answer, decide, reassign, reopen; each checks the phase, runs the guarantees, writes, appends to the log and publishes a Realtime event.
- The domain core (visibleSet, checkCitations, sharedReaders, jaccard) is pure TypeScript with no Forge imports and is unit-tested.
- Phase changes are single conditional UPDATE statements; the log has a unique (collab_id, seq) key so appends are idempotent.
- The sql module is declared from the first deploy, since adding it later is a major version.
- No Confluence module reads app storage until a spike shows whether one install across Jira and Confluence shares it; decision pages are written through Confluence REST.
- Refined 4 Dec 2026 in architecture.md, which holds the schema: a turn table as the outbox and a unique active_key so concurrent opens converge on one collab.
- Revised 4 Dec 2026 at the owner's request: collab gains scenario_id, the demo scenario a demo collab belongs to (NULL for a real collab), so the replay route and the measured comparison read it from the collab; the store PR adds the column.
- Settled 5 Dec 2026 by PR-0's spike, run in a throwaway app on the development site: the migration ran from the install trigger, and in 30 trials of two concurrent position submissions (separate Forge invocations, 14 of them overlapping in time) exactly one conditional reveal changed a row every time, with no errors. Forge SQL is TiDB 8.5 at READ-COMMITTED in pessimistic mode with autocommit and the ANSI SQL mode (double quotes name identifiers, `||` concatenates). `position` is a reserved word, quoted with backticks. Count rows with `affectedRows`, since `changedRows` read 0 on every update. The install trigger arrived about 50 s after the install, a failed migration is redelivered and resumes from its last successful step, and the migration runner takes no lock, so every step must be safe to run twice (`IF NOT EXISTS`).
- Extended 5 Dec 2026 by PR-0's contract: collab carries the work item's assignee, seat its card status, and evidence its seed key, link to the work item, restriction and parent issue; architecture.md's data model lists the columns.
