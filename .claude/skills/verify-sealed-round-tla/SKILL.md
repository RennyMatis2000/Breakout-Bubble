---
name: verify-sealed-round-tla
description: Model-check Breakout Bubble's breakout flow and sealed round with TLC (docs/decisions/flows/collab.tla). Use before committing any change to turn claiming, leases, retries, the reveal, follow-up planning, holds and crossing, or visibleSet, that is to src/engine/turn-work.ts, core.ts, commands.ts, views.ts, src/domain/phase.ts, visible.ts, sharing.ts crosses, src/turns/worker.ts or the SQL store's conditional statements; and when collab.md's rules or the flow design change.
---

# Verify the sealed round with TLC

The promise: each breakout reveals both positions exactly once, and neither side's agent prompt or panel shows the other side's position before both are sealed, however the Forge queue repeats, duplicates, loses or runs deliveries in parallel, and whatever crashes or lease expiries happen in between. A break leaks one person's private position to the other side, or shows the reveal twice. Unit tests drive a few fixed interleavings; TLC checks every interleaving of the model below.

## Does my change touch it

Look at the coverage record. If your diff changes a listed function, a SQL statement's `WHERE` condition, a status or phase name, a lease or retry constant, or the order of two writes in one of them, run the check. If the change is meant to alter the behaviour, update the model action named for that code first, then run. Pure renames, logging and types need no rerun but do need the names in the TLA+ comments kept true.

## Coverage record

Sync commit: `122c380` (the model was last confirmed against `src/` at this commit). Move it forward only after you have read every function below at the new commit and confirmed each model action still describes it.

| Model action (collab.tla)                                                        | Code                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AcceptPress, AcceptMove, AcceptStore, AcceptCrash, DeclineInvite, WithdrawInvite | `src/engine/commands.ts` `acceptInvite`, `endInvite`                                                                                                                                                                                                                                   |
| ApproveBrief                                                                     | `commands.ts` `approveBrief` (refused until `lensesComplete`)                                                                                                                                                                                                                          |
| InsertPositionTurns, PlanReveal, RevealWrite, WriteHolds, RepairLogs, Repair     | `src/domain/phase.ts` `plan` (insertTurns, reveal, holds of claims and stances, log, repairTurns) run by `src/engine/core.ts` `ensureFollowUps` (the repair after the round's log appends, under `hasStoredResult`)                                                                    |
| Push, LosePush, LapseMark                                                        | `core.ts` `pushDue` (60 s push mark), `src/engine/views.ts` `collabView` re-read when the plan is not empty                                                                                                                                                                            |
| Deliver, Settle, Claim                                                           | `src/engine/turn-work.ts` `begin` (fenced claim with a fresh `lease_token`, `storedResult` check)                                                                                                                                                                                      |
| CallValid, CallInvalid, CallLimited                                              | `src/turns/worker.ts` model call                                                                                                                                                                                                                                                       |
| SavePosition, Revive                                                             | `turn-work.ts` `submitPosition` through `insertPositionWhileLeased` (`INSERT IGNORE ... WHERE EXISTS` the turn `running` under the consumer's `lease_token`), then `revive` (`failed` under its own `lease_token` back to `running`) and one more insert when the first stored nothing |
| AppendPositionLog, MarkDone                                                      | `turn-work.ts` `appendResultLog`, `markDone` (fenced, then `ensureFollowUps` whether or not it changed a row)                                                                                                                                                                          |
| FailAttempt, GiveBack                                                            | `turn-work.ts` `failAttempt` through `settleOrTakeOver` (`noStoredResult` guard, stored result taken over), `finish` (rate limit gives the attempt back)                                                                                                                               |
| Reload, TakeOver, Exhaust                                                        | `turn-work.ts` `takeOverOrExhaust` (exhaust under `noStoredResult`, keeping `lease_token`, then `takeOver` when a result is stored)                                                                                                                                                    |
| RetryPress, RetryReset                                                           | `commands.ts` `retryTurn` (a stored result goes to `settle` without `takeStart`; the reset under `noStoredResult`, `refundStart` when it changed nothing)                                                                                                                              |
| PromptShowsPeer, StoreReview's promptClaim1                                      | `src/domain/visible.ts` `visibleSet` (otherClaims only on review turns and only when `crosses`; `not-revealed` refusal)                                                                                                                                                                |
| DecisionOf, Crosses, PeerSeesClaim1, PeerSeesStance1, ShareClaim, ShareStance    | `src/domain/sharing.ts` `crossing`, `crosses` (fails closed), `phase.ts` `revealedClaims`, `revealedStances`, `views.ts` `positionsOf` (`seenBy`)                                                                                                                                      |
| PeerLogShowsPosition1, PeerLogCitesClaim1                                        | `views.ts` `log` (the other seat's agent entries only after `revealedAt`, objects only from its crossing claims)                                                                                                                                                                       |
| QueueReviews to ExpireHolds                                                      | `docs/decisions/flows/collab.md` Flows 5 to 9 as designed; the engine builds them in PR-7, PR-8, PR-12 and PR-13, so map each action to its code when it lands                                                                                                                         |
| StartRecording's fix C condition                                                 | `phase.ts` `plan` (`advance` to `recording` only when the decision `reopen_decision_id` names was decided at the collab's version), run by `core.ts` `movePhase` under the collab's own `version` and `noOpenDecision`                                                                 |
| ReopenStart                                                                      | `src/engine/reopen.ts` `reopen` (only `reopenerOf`'s seat, the seat that did not decide; one `UPDATE` from `closed` at the loaded version to `escalated`, version + 1, `reopen_decision_id`, `reopen_reason`; then the second statement, as ReopenFinish)                              |
| ReopenFinish                                                                     | `core.ts` `reopenDecision` (the decision from `decided` with `decided_version` below the reopen's version to `reopened`, decider cleared), run by `reopen` and by `ensureFollowUps` for `plan`'s `reopen` step, after `movePhase`                                                      |

`leaseSeconds` (960, `core.ts`) above the consumer's `timeoutSeconds` (900, `manifest.yml`) is why a lease expiring under a live consumer is modelled as a fault.

## Run

With Java 11 or later, and `TLA2TOOLS` set to the path of tla2tools.jar 1.7.4 (the release CI downloads and checks by SHA-256 in `.github/workflows/ci.yml`, job `tlc`), from the repo root:

```sh
cd docs/decisions/flows
java -XX:+UseParallelGC -cp "$TLA2TOOLS" tlc2.TLC -workers auto -metadir "$TMPDIR/tlc-pass" -config collab.cfg collab.tla
java -XX:+UseParallelGC -cp "$TLA2TOOLS" tlc2.TLC -workers auto -metadir "$TMPDIR/tlc-unfixed" -config collab-unfixed.cfg collab.tla
```

`-metadir` keeps TLC's `states/` folder out of the repo; never commit one. `collab.cfg` must end in `Model checking completed. No error has been found.`: at sync it found 2,853,928 states, 644,156 distinct, depth 54 (TLC reports 54 or 55 from run to run with several workers), in 3 min 13 s with `-workers auto` on 24 cores and 10 min 20 s with `-workers 4` (the model before the write-skew fix: 570,470 distinct, 6 min 11 s on 4 workers). With `-workers 2` and a 1,792 MB heap, the size of GitHub's runner for a private repository, it took 28 min 22 s, nearly all of it on the temporal properties (invariants alone take about 6 s); CI's `tlc` job allows 60 min. `collab-unfixed.cfg` (Fixed = FALSE, the 4 Dec design) must fail with `is violated`; CI fails if it ever passes, since that means the model lost the bugs fixes A, B and C cure. A state count that jumps by ten times or more after your change usually means a new action left a variable unbounded.

Read every result with the `/statechart` skill: on a violation it tells the shortest trace in plain words; on a pass it draws how the flow moves between states.

## Bounds and assumptions

Two seats (seat 1 the initiator), two consumers, two follow-up runners, two decisions. Crashes, lease expiries, lost pushes, invalid output and rate limits reach only seat 1's position turn (`FaultyTurns = {1}`); seat 2's turn still gets parallel and repeated deliveries. At most `MaxFaults = 2` faults per phase segment (the budget restarts at the reveal and at `escalated`), so every step is weakly fair. One Retry per turn, one reopen, `AskCap` 1, one claim and one stance of seat 1's that may be held, one held gap, one held answer. RevealWrite picks what the claim cites (an object both read, seat 1's private object, or seat 1's restricted comment) and what the stance's text overlaps (nothing private, seat 1's private excerpts, or its restricted comment), as one of three pairs (`Inputs`) that cover every value of each, since the two cross independently; nothing reads them before the reveal. `crossing` is modelled from those inputs (`DecisionOf`), and the properties compare what reaches seat 2 with what those inputs and the owner's own share allow (`ClaimAllowed`, `StanceAllowed`), never with the hold row itself, so a hold row written wrong, a crossing that fails open or a view that ignores the hold all fail them. Declining a held claim or gap is left out because it leaves the item withheld, as never sharing does. Reassign is modelled on decision 1 only. The model checks the order and atomicity of steps, not prompt text, SQL syntax or the overlap checks inside `crossing()`; those are the unit tests' job.

## Properties

Invariants (each a plain sentence in the TLA+ comment above it): RevealAtMostOnce, NoEarlyPositionInPrompt, NoPositionVisibleBeforeBothSealed, SealedPositionImmutable, AsksBoundedAfterReveal, HeldAnswerGated, LogAtMostOnce, TurnAttemptBudget, ClosedHasDecisionAndPage, ReopenByNonDecider, OptInBeforeLensRead, StaleLeaseWritesNothing, HeldClaimNeverCrosses (panel, review prompt and the log's position entry), HeldStanceNeverCrosses, NoPositionInPeerLogBeforeBothSealed, NoOpenDecisionWhileRecording, AsksFromStoredReview, NoStartOnStoredResult, NoFailOnSeenResult, DoneAfterLogged. Liveness: RepairedEventually, EveryEffectLogged, EventuallyCloses, NoQueuedTurnStranded, RevealEventually.

## A stored result always ends its turn done

Forge SQL is TiDB at READ COMMITTED (0002). A statement whose `WHERE` clause reads another table's row reads it as of the statement's start and takes no lock on it; only the row it writes is locked and re-read. So the fenced position insert (`WHERE EXISTS` the turn `running` under the consumer's `lease_token`) and the exhaust (`NOT EXISTS` the seat's position) each read the row the other writes, and both can commit: the turn is `failed` with its position stored. The same holds for `failAttempt`'s `noStoredResult` against a consumer that read the turn running under its own lease just before another claim took it. No guard can rule this out without a lock, and Forge SQL has no multi-statement transactions, so the design repairs it instead: `plan` lists every `failed` turn whose result is stored in `repairTurns`, and `ensureFollowUps`, which every delivery, command, panel read and `markDone` (whether or not its fenced update changed a row) runs, appends the turn's log entry first and then moves it to `done` in one `UPDATE ... WHERE status = 'failed' AND EXISTS` the result (`hasStoredResult`). It needs no consumer alive. Retry routes such a turn to the same repair without `takeStart`, and its reset carries `noStoredResult`, giving the start back when the result landed between its load and its reset.

The model gives every statement that reads another table (SavePosition, FailAttempt, Exhaust, RetryReset) a guard read that may be stale: `Seen(start, now)` lets the guard read the other row's value either as it was when the runner's previous step ended (kept in `cSaw` for a consumer, `TRUE` where that step had just read it) or as it is now, while the guards on the written row's own columns are read at the write. That is exact, not an approximation, because each such predicate only ever changes one way within the window (a lease, once lost, is not regained by this consumer before it acts again; a position, once stored, is never deleted), so every value a read at any moment in between could return is one of those two. An encoding with a separate guard step and write step for each also passed, but took 12 min on 24 cores, too long for CI. Repair is one step: a position is never deleted and the run's own load saw it. NoFailAfterResultStored, the safety property of rounds 1 and 2 (no state holds a turn `failed` with its position stored), was true only while the model ran each guard and its write as one step, which TiDB does not; on this model TLC finds it violated by the write skew. It is replaced by what still holds: NoFailOnSeenResult (no failAttempt or exhaust fails or requeues a turn whose position its own guard read stored, the old property as far as READ COMMITTED allows), RepairedEventually (`failed` with the position stored leads to `done`, under the model's fairness), NoStartOnStoredResult (no Retry spends a start on a turn whose position was stored when it read the turn) and DoneAfterLogged (a turn is done only with its position stored and logged, so the repair keeps fix A's order). StaleLeaseWritesNothing also covers the insert now: a consumer whose turn another runner claimed or failed before its call returned stores nothing until it revives the turn. Without Repair, TLC fails RepairedEventually on the write skew.

The fence and the revive still hold: a consumer whose lease another claim took before its guard read stores nothing, and a consumer whose own lease the exhaust failed revives the turn to `running` under its kept `lease_token`, inserts once more and marks it done, with no further attempt. `failAttempt`, the view refusal, `abandon` and Retry clear `lease_token`, so only the exhausted holder can revive, and never after a Retry. `abandon` and the view refusal are not modelled; they fail a turn through the same `settleOrTakeOver` and the same repair covers them. Flows 6 and 7 (`InsertDecisions`, `StartRecording`) are still modelled with atomic guards: `decisionsWhileReviewing` and `noOpenDecision` read another table too, so the PR that builds them must split them as above and repair what TLC then finds.

## Real bug or modelling error

When TLC fails, follow the trace step by step against the code each action names. If every step is something the code can do in that order (one SQL statement or one queue or person step each), it is a real bug: report it with the trace in the code's words and do not weaken the property. If a step does something the code cannot (two statements merged into one step, a guard the code has but the action lacks, a variable that should have been reset), fix the model action and say what you changed. Never pass a failing run by removing an invariant from `collab.cfg`, shrinking the bounds or adding a guard the code does not have.

## Prove the check can still fail

After changing the model, plant one break that copies a real code mistake in a copy of collab.tla, run `collab.cfg`, confirm the named property fails, then drop the copy and confirm the pass. A break that stalls the flow first shows as `Deadlock reached`; rerun it with `-deadlock` and a config holding only the named property, since TLC's `Temporal properties were violated` does not name which one failed. Breaks confirmed (each row last run at the sync that changed the actions it plants into):

| Break planted in collab.tla                                            | Caught by                           |
| ---------------------------------------------------------------------- | ----------------------------------- |
| RevealWrite without its `phase = "sealing"` condition                  | RevealAtMostOnce                    |
| PromptShowsPeer true for position turns                                | NoEarlyPositionInPrompt             |
| PlanReveal on one stored position                                      | NoPositionVisibleBeforeBothSealed   |
| SavePosition as an upsert                                              | SealedPositionImmutable             |
| AcceptStore storing the lens before AcceptMove                         | OptInBeforeLensRead                 |
| Fenced without the `lease_token` owner check                           | StaleLeaseWritesNothing             |
| Revive without its `lease_token` owner check                           | StaleLeaseWritesNothing             |
| WriteHolds writing the claim's hold row as `shared`                    | HeldClaimNeverCrosses               |
| DecisionOf sharing a private citation (crossing fails open)            | HeldClaimNeverCrosses               |
| Crosses true for any hold row, whatever its status                     | HeldClaimNeverCrosses               |
| Crosses letting a restricted item through once its row is shared       | HeldClaimNeverCrosses               |
| StoreReview putting seat 1's claim in seat 2's prompt without Crosses  | HeldClaimNeverCrosses               |
| PeerLogCitesClaim1 without Crosses (log lists a held claim's objects)  | HeldClaimNeverCrosses               |
| PeerSeesStance1 without Crosses (stance shown unchecked)               | HeldStanceNeverCrosses              |
| PeerLogShowsPosition1 without `reveals > 0`                            | NoPositionInPeerLogBeforeBothSealed |
| SavePosition's guard reading the lease held always (probe P6)          | StaleLeaseWritesNothing             |
| SavePosition storing into the failed turn before Revive                | StaleLeaseWritesNothing             |
| Exhaust without the stored-result condition                            | NoFailOnSeenResult                  |
| FailAttempt without the stored-result condition                        | NoFailOnSeenResult                  |
| No Repair (the design before it), config holding only that property    | RepairedEventually                  |
| Repair before the round's log entry                                    | DoneAfterLogged                     |
| Repair without its stored-result condition                             | DoneAfterLogged                     |
| RetryPress charging a start when the position is stored                | NoStartOnStoredResult               |
| RetryReset without `noStoredResult`                                    | NoStartOnStoredResult               |
| NoFailAfterResultStored checked on this model                          | violated by the write skew          |
| InsertDecisions in any phase                                           | NoOpenDecisionWhileRecording        |
| QueueAnswer for a withheld ask                                         | AsksFromStoredReview                |
| Position log append without its unique key                             | LogAtMostOnce                       |
| Reveal log append without its unique key, in both writers              | LogAtMostOnce                       |
| No re-push after a lost push (LapseMark off), run with `-deadlock`     | NoQueuedTurnStranded                |
| StartRecording gated on every decision's version, run with `-deadlock` | EventuallyCloses                    |

Claim without its stored-result check passes since the `noStoredResult` guard: the claimed turn then makes one model call it did not need, but no property counts that call, and the guarded writes still finish the turn done.
