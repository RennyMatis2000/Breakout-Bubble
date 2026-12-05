---
name: verify-sealed-round-tla
description: Model-check Breakout Bubble's breakout flow and sealed round with TLC (docs/decisions/flows/collab.tla). Use before committing any change to turn claiming, leases, retries, the reveal, follow-up planning, holds and crossing, or visibleSet, that is to src/engine/turn-work.ts, core.ts, commands.ts, views.ts, src/domain/phase.ts, visible.ts, sharing.ts crosses, src/turns/worker.ts or the SQL store's conditional statements; and when collab.md's rules or the flow design change.
---

# Verify the sealed round with TLC

The promise: each breakout reveals both positions exactly once, and neither side's agent prompt or panel shows the other side's position before both are sealed, however the Forge queue repeats, duplicates, loses or runs deliveries in parallel, and whatever crashes or lease expiries happen in between. A break leaks one person's private position to the other side, or shows the reveal twice. Unit tests drive a few fixed interleavings; TLC checks every interleaving of the model below.

## Does my change touch it

Look at the coverage record. If your diff changes a listed function, a SQL statement's `WHERE` condition, a status or phase name, a lease or retry constant, or the order of two writes in one of them, run the check. If the change is meant to alter the behaviour, update the model action named for that code first, then run. Pure renames, logging and types need no rerun but do need the names in the TLA+ comments kept true.

## Coverage record

Sync commit: `8e53d2d` (the model was last confirmed against `src/` at this commit). Move it forward only after you have read every function below at the new commit and confirmed each model action still describes it.

| Model action (collab.tla)                                                        | Code                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AcceptPress, AcceptMove, AcceptStore, AcceptCrash, DeclineInvite, WithdrawInvite | `src/engine/commands.ts` `acceptInvite`, `endInvite`                                                                                                                                                                                                                                   |
| ApproveBrief                                                                     | `commands.ts` `approveBrief` (refused until `lensesComplete`)                                                                                                                                                                                                                          |
| InsertPositionTurns, PlanReveal, RevealWrite, WriteHolds, RepairLogs             | `src/domain/phase.ts` `plan` (insertTurns, reveal, holds of claims and stances, log) run by `src/engine/core.ts` `ensureFollowUps`                                                                                                                                                     |
| Push, LosePush, LapseMark                                                        | `core.ts` `pushDue` (60 s push mark), `src/engine/views.ts` `collabView` re-read when the plan is not empty                                                                                                                                                                            |
| Deliver, Settle, Claim                                                           | `src/engine/turn-work.ts` `begin` (fenced claim with a fresh `lease_token`, `storedResult` check)                                                                                                                                                                                      |
| CallValid, CallInvalid, CallLimited                                              | `src/turns/worker.ts` model call                                                                                                                                                                                                                                                       |
| SavePosition, Revive                                                             | `turn-work.ts` `submitPosition` through `insertPositionWhileLeased` (`INSERT IGNORE ... WHERE EXISTS` the turn `running` under the consumer's `lease_token`), then `revive` (`failed` under its own `lease_token` back to `running`) and one more insert when the first stored nothing |
| AppendPositionLog, MarkDone                                                      | `turn-work.ts` `appendResultLog`, `markDone` (fenced)                                                                                                                                                                                                                                  |
| FailAttempt, GiveBack                                                            | `turn-work.ts` `failAttempt` through `settleOrTakeOver` (`noStoredResult` guard, stored result taken over), `finish` (rate limit gives the attempt back)                                                                                                                               |
| Reload, TakeOver, Exhaust                                                        | `turn-work.ts` `takeOverOrExhaust` (exhaust under `noStoredResult`, keeping `lease_token`, then `takeOver` when a result is stored)                                                                                                                                                    |
| RetryTurn                                                                        | `commands.ts` `retryTurn`                                                                                                                                                                                                                                                              |
| PromptShowsPeer, StoreReview's promptClaim1                                      | `src/domain/visible.ts` `visibleSet` (otherClaims only on review turns and only when `crosses`; `not-revealed` refusal)                                                                                                                                                                |
| DecisionOf, Crosses, PeerSeesClaim1, PeerSeesStance1, ShareClaim, ShareStance    | `src/domain/sharing.ts` `crossing`, `crosses` (fails closed), `phase.ts` `revealedClaims`, `revealedStances`, `views.ts` `positionsOf` (`seenBy`)                                                                                                                                      |
| PeerLogShowsPosition1, PeerLogCitesClaim1                                        | `views.ts` `log` (the other seat's agent entries only after `revealedAt`, objects only from its crossing claims)                                                                                                                                                                       |
| QueueReviews to ReopenFinish                                                     | `docs/decisions/flows/collab.md` Flows 5 to 9 as designed; the engine builds them in PR-7, PR-8, PR-12 and PR-13, so map each action to its code when it lands                                                                                                                         |

`leaseSeconds` (960, `core.ts`) above the consumer's `timeoutSeconds` (900, `manifest.yml`) is why a lease expiring under a live consumer is modelled as a fault.

## Run

With Java 11 or later, and `TLA2TOOLS` set to the path of tla2tools.jar 1.7.4 (the release CI downloads and checks by SHA-256 in `.github/workflows/ci.yml`, job `tlc`), from the repo root:

```sh
cd docs/decisions/flows
java -XX:+UseParallelGC -cp "$TLA2TOOLS" tlc2.TLC -workers auto -config collab.cfg collab.tla
java -XX:+UseParallelGC -cp "$TLA2TOOLS" tlc2.TLC -workers auto -config collab-unfixed.cfg collab.tla
```

`collab.cfg` must end in `Model checking completed. No error has been found.`: at sync it found 2,514,803 states, 570,470 distinct, depth 54 (TLC reports 54 or 55 from run to run with several workers), in 2 min 2 s with `-workers auto` on 24 cores. `collab-unfixed.cfg` (Fixed = FALSE, the 4 Dec design) must fail with `is violated`; CI fails if it ever passes, since that means the model lost the bugs fixes A, B and C cure. A state count that jumps by ten times or more after your change usually means a new action left a variable unbounded.

Read every result with the `/statechart` skill: on a violation it tells the shortest trace in plain words; on a pass it draws how the flow moves between states.

## Bounds and assumptions

Two seats (seat 1 the initiator), two consumers, two follow-up runners, two decisions. Crashes, lease expiries, lost pushes, invalid output and rate limits reach only seat 1's position turn (`FaultyTurns = {1}`); seat 2's turn still gets parallel and repeated deliveries. At most `MaxFaults = 2` faults per phase segment (the budget restarts at the reveal and at `escalated`), so every step is weakly fair. One Retry per turn, one reopen, `AskCap` 1, one claim and one stance of seat 1's that may be held, one held gap, one held answer. RevealWrite picks what the claim cites (an object both read, seat 1's private object, or seat 1's restricted comment) and what the stance's text overlaps (nothing private, seat 1's private excerpts, or its restricted comment), as one of three pairs (`Inputs`) that cover every value of each, since the two cross independently; nothing reads them before the reveal. `crossing` is modelled from those inputs (`DecisionOf`), and the properties compare what reaches seat 2 with what those inputs and the owner's own share allow (`ClaimAllowed`, `StanceAllowed`), never with the hold row itself, so a hold row written wrong, a crossing that fails open or a view that ignores the hold all fail them. Declining a held claim or gap is left out because it leaves the item withheld, as never sharing does. Reassign is modelled on decision 1 only. The model checks the order and atomicity of steps, not prompt text, SQL syntax or the overlap checks inside `crossing()`; those are the unit tests' job.

## Properties

Invariants (each a plain sentence in the TLA+ comment above it): RevealAtMostOnce, NoEarlyPositionInPrompt, NoPositionVisibleBeforeBothSealed, SealedPositionImmutable, AsksBoundedAfterReveal, HeldAnswerGated, LogAtMostOnce, TurnAttemptBudget, ClosedHasDecisionAndPage, ReopenByNonDecider, OptInBeforeLensRead, StaleLeaseWritesNothing, HeldClaimNeverCrosses (panel, review prompt and the log's position entry), HeldStanceNeverCrosses, NoPositionInPeerLogBeforeBothSealed, NoOpenDecisionWhileRecording, AsksFromStoredReview. Safety property over every state: NoFailAfterResultStored. Liveness: EveryEffectLogged, EventuallyCloses, NoQueuedTurnStranded, RevealEventually.

## A stored result never fails its turn

NoFailAfterResultStored has no proviso: in no state is a turn `failed` with its position stored, whatever the order of statements, a consumer that outlives its lease included. Two rules make it hold. Every update that sets a turn `failed` (`failAttempt` and `abandon` through `settleOrTakeOver`, `begin`'s view refusal, and `takeOverOrExhaust`'s exhaust) carries the `noStoredResult` guard, `NOT EXISTS` the seat's `position` row in the same `WHERE` clause, and when it changes no row because the result is stored the turn is taken over and marked done through `markDone` without another attempt. And `submitPosition` stores through `insertPositionWhileLeased`, one `INSERT IGNORE ... SELECT ... WHERE EXISTS` the turn `running` under the consumer's own `lease_token`, so a consumer whose lease another claim took stores nothing. A consumer whose own lease expired and whose turn a redelivery then exhausted is the one exception that still has a valid reply: the exhaust keeps `lease_token`, and when the insert stored nothing `submitPosition` runs `revive`, one `UPDATE` from `failed` back to `running` under that same token with a fresh lease, inserts once more under the fence and marks the turn done, with no further attempt. `failAttempt`, the view refusal, `abandon` and Retry clear `lease_token`, so only the exhausted holder can revive, and never after a Retry. Before the fence (round 1 of the 5 Dec review, probe P6), a slow second attempt stored its position after a redelivery had exhausted the turn, leaving it failed with the position stored; the property then only checked the step into `failed` and missed it. SavePosition, Revive, FailAttempt and Exhaust carry the same conditions as the code; `abandon` and the view refusal are not modelled. With SavePosition fenced only the lease holder stores a result, so FailAttempt's guard can no longer change the outcome in the model; `src/engine/sealed-round.test.ts` still drives it with a position stored by another writer, as during a deploy that overlaps an older consumer.

## Real bug or modelling error

When TLC fails, follow the trace step by step against the code each action names. If every step is something the code can do in that order (one SQL statement or one queue or person step each), it is a real bug: report it with the trace in the code's words and do not weaken the property. If a step does something the code cannot (two statements merged into one step, a guard the code has but the action lacks, a variable that should have been reset), fix the model action and say what you changed. Never pass a failing run by removing an invariant from `collab.cfg`, shrinking the bounds or adding a guard the code does not have.

## Prove the check can still fail

After changing the model, plant one break that copies a real code mistake in a copy of collab.tla, run `collab.cfg`, confirm the named property fails, then drop the copy and confirm the pass. A break that stalls the flow first shows as `Deadlock reached`; rerun it with `-deadlock` and a config holding only the named property, since TLC's `Temporal properties were violated` does not name which one failed. Breaks confirmed at sync:

| Break planted in collab.tla                                            | Caught by                           |
| ---------------------------------------------------------------------- | ----------------------------------- |
| RevealWrite without its `phase = "sealing"` condition                  | RevealAtMostOnce                    |
| PromptShowsPeer true for position turns                                | NoEarlyPositionInPrompt             |
| PlanReveal on one stored position                                      | NoPositionVisibleBeforeBothSealed   |
| SavePosition as an upsert                                              | SealedPositionImmutable             |
| AcceptStore storing the lens before AcceptMove                         | OptInBeforeLensRead                 |
| Fenced without the `lease_token` owner check                           | StaleLeaseWritesNothing             |
| Revive without its `lease_token` owner check                           | StaleLeaseWritesNothing             |
| SavePosition storing into the failed turn before Revive                | NoFailAfterResultStored             |
| WriteHolds writing the claim's hold row as `shared`                    | HeldClaimNeverCrosses               |
| DecisionOf sharing a private citation (crossing fails open)            | HeldClaimNeverCrosses               |
| Crosses true for any hold row, whatever its status                     | HeldClaimNeverCrosses               |
| Crosses letting a restricted item through once its row is shared       | HeldClaimNeverCrosses               |
| StoreReview putting seat 1's claim in seat 2's prompt without Crosses  | HeldClaimNeverCrosses               |
| PeerLogCitesClaim1 without Crosses (log lists a held claim's objects)  | HeldClaimNeverCrosses               |
| PeerSeesStance1 without Crosses (stance shown unchecked)               | HeldStanceNeverCrosses              |
| PeerLogShowsPosition1 without `reveals > 0`                            | NoPositionInPeerLogBeforeBothSealed |
| SavePosition without its `Fenced(i)` condition (probe P6)              | NoFailAfterResultStored             |
| Exhaust without the stored-result condition                            | NoFailAfterResultStored             |
| InsertDecisions in any phase                                           | NoOpenDecisionWhileRecording        |
| QueueAnswer for a withheld ask                                         | AsksFromStoredReview                |
| Position log append without its unique key                             | LogAtMostOnce                       |
| Reveal log append without its unique key, in both writers              | LogAtMostOnce                       |
| No re-push after a lost push (LapseMark off), run with `-deadlock`     | NoQueuedTurnStranded                |
| StartRecording gated on every decision's version, run with `-deadlock` | EventuallyCloses                    |

FailAttempt without its stored-result condition passes since SavePosition is fenced: only the lease holder stores a result, and it is the consumer that would fail the turn, so the condition never decides anything in the model. Claim without its stored-result check passes since the `noStoredResult` guard: the claimed turn then makes one model call it did not need, but no property counts that call, and the guarded writes still finish the turn done.
