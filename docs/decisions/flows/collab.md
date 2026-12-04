# Breakout flow (collab): checked state chart

The breakout flow was modelled in TLA+ (`collab.tla`) and checked with TLC through pstack's `statechart` skill on 4 Dec 2026. The model covers the phases from invitation to close and reopen, the `turn` outbox with at-least-once queue delivery to two consumers at once, leases, lost pushes, crashes between any two SQL statements, invalid model output, the two-attempt budget with Retry, one ask and its held answer, one decision with reassign and reopen, and the Confluence publish. With the three fixes below (`Fixed = TRUE`), TLC explored all 23,387 distinct states (depth 42, 19 s) and every rule holds, including the three liveness properties under fairness. The design as first written (`Fixed = FALSE`, 40,114 states) breaks three rules; each fix is now part of [architecture.md](../architecture.md) (Flows 7 and 9).

**Since the check (4 Dec 2026).** Lenses are no longer read by queued lens turns: each is read while its person is present, inside `openCollab`, `acceptInvite` or the brief approval, and the `opened` phase is gone (a demo collab opens straight into `briefing`, a real one into `invited`). The model's separate lens steps include that behaviour as the case where they run back to back, so its results still hold. The architecture review the same day added four refinements the model does not yet carry, each found by a TLC run or a rule it broke: with two or more decisions, reopen records which decision it reopens and recording waits only on that one (one decision, as modelled, hid a deadlock); a lease token fences every write after a claim, as the model's `OwnsLease` already assumed; a claimed turn skips the model call when its result is already stored, so a turn is never marked failed after its result was saved; and a review is stored as one insert-only row before its gaps and asks are derived, so a multi-row turn behaves like the modelled position turn. The Claude review the same day added five more, found by TLC runs of a small hold model and by step traces: `hold` rows are written after the item they hold becomes visible, so crossing fails closed and an item whose `hold` row is missing stays withheld; an ask's question crosses like a claim, and a withheld ask gets no answer turn; decisions are inserted only while the collab is `reviewing`, and no move to `recording` happens while a decision is open, so a share that lands during resolution cannot close a collab with an open decision; a turn whose result is stored when its second attempt's lease expires is taken over without spending an attempt; and the publish turn is idempotent and carries the collab version in its id. The engine PR updates the spec to the new shape, with two decisions, when it adds the formal check.

## Chart

The full model is too large to draw (the chart budget is 500 states), so the chart comes from `collabchart.tla`: the same actions without the injected faults, with one consumer and no reassignment. TLC checked every invariant on it as well (499 states). Steps that stay in one chart state are not drawn.

```mermaid
---
title: "Breakout flow (fixed design)"
---
stateDiagram-v2
  state "Legend" as legend {
    lg0: invite
    lg1: prep
    lg2: sealed
    lg3: review
    lg4: decide
    lg5: done
  }
  class lg0 blue
  class lg1 teal
  class lg2 purple
  class lg3 yellow
  class lg4 orange
  class lg5 tan
  s0: Waiting for consent
  s1: Reading lenses
  s2: Invitation declined
  s3: Invitation withdrawn
  s4: Approving the brief
  s5: Sealing positions
  s6: Position turn queued
  s7: Consumer loaded position turn
  s8: Attempt 1, lease held
  s9: Attempt 1, position saved
  s10: First position sealed
  s11: Both positions sealed
  s12: Revealed, log append pending
  s13: Reviewing and answering
  s14: Decision with its owner
  s15: Decision made
  s16: Reviewing, answer held
  s17: Recording in Confluence
  s18: Reviewing, answer shared
  s19: Reviewing, answer declined
  s20: Closed
  s21: Reopen finishing
  s22: Reopened decision with owner
  s23: Closed, expiring held answer
  s24: Closed after reopen
  [*] --> s0
  [*] --> s1
  s0 --> s1: invitee accepts
  s0 --> s2: invitee declines
  s0 --> s3: initiator withdraws
  s1 --> s4: both lenses ready
  s4 --> s5: initiator approves brief
  s5 --> s6: queue position turn
  s6 --> s7: consumer loads turn
  s7 --> s8: consumer claims attempt 1
  s8 --> s9: engine saves position
  s9 --> s8: engine logs position
  s8 --> s10: engine marks turn done
  s10 --> s11: other side seals position
  s8 --> s11: engine marks turn done
  s11 --> s12: both positions revealed
  s12 --> s13: engine logs reveal
  s12 --> s14: reviews finish, escalate to owner
  s14 --> s15: owner decides
  s12 --> s16: engine logs reveal
  s13 --> s14: reviews finish, escalate to owner
  s13 --> s16: private answer is held
  s15 --> s17: start recording in Confluence
  s12 --> s18: engine logs reveal
  s12 --> s19: engine logs reveal
  s16 --> s18: owner shares held answer
  s16 --> s19: owner declines held answer
  s17 --> s20: Confluence page saved and collab closed
  s20 --> s21: other participant reopens decision
  s16 --> s14: reviews finish, escalate to owner
  s21 --> s22: reopen finishes
  s18 --> s14: reviews finish, escalate to owner
  s19 --> s14: reviews finish, escalate to owner
  s22 --> s15: owner decides
  s17 --> s23: Confluence page saved and collab closed
  s23 --> s20: held answer expires at close
  s17 --> s24: Confluence page saved and collab closed
  class s0 blue
  class s1 teal
  class s2 tan
  class s3 tan
  class s4 teal
  class s5 purple
  class s6 purple
  class s7 purple
  class s8 purple
  class s9 purple
  class s10 purple
  class s11 purple
  class s12 yellow
  class s13 yellow
  class s14 orange
  class s15 orange
  class s16 yellow
  class s17 orange
  class s18 yellow
  class s19 yellow
  class s20 tan
  class s21 orange
  class s22 orange
  class s23 tan
  class s24 tan
```

Two arrows read oddly because the chart merges states: "Revealed, log append pending" can go straight to "Decision with its owner" when the reviews finish before the reveal's log entry is written (the writer appends it later), and the log entry for a position is written before the turn is marked done, so "engine logs position" returns to "Attempt 1, lease held".

## Rules

| # | Rule | TLA+ name | Result |
|---|---|---|---|
| 1 | The positions are revealed at most once. | `RevealAtMostOnce` | holds |
| 2 | No agent's prompt holds the other side's position before both positions are sealed. | `NoEarlyPositionInPrompt` | holds |
| 3 | A sealed position never changes, however often its turn is delivered. | `SealedPositionImmutable` | holds |
| 4 | No ask exists before the reveal, and each side asks at most the cap. | `AsksBoundedAfterReveal` | holds |
| 5 | A held answer reaches the other side only after its owner shares it; a declined or expired one never does. | `HeldAnswerGated` | holds |
| 6 | Each effect appears in the log once, however often its event is delivered. | `LogAtMostOnce` (at most once), `EveryEffectLogged` (eventually logged) | holds with fix A; `EveryEffectLogged` breaks without it |
| 7 | A turn calls the model at most once per attempt, and makes at most two attempts before it is marked failed (until a person presses Retry). | `TurnAttemptBudget` | holds with fix B; breaks without it |
| 8 | A closed collab has its decision decided and its Confluence page recorded, or marked skipped when Confluence is not connected (revised 4 Dec in the plan review: the model had no Jira-only close). | `ClosedHasDecisionAndPage` | holds with fix C; breaks without it |
| 9 | Only the participant who did not decide can reopen a decision, and only after it was decided. | `ReopenByNonDecider` | holds |
| 10 | Nothing from an invited person's lens is read before they accept; the initiator's lens is read at open, with their consent, so a declined or withdrawn collab has read only the initiator's (revised 4 Dec in the plan review to match read while present). | `OptInBeforeLensRead` | holds |
| 11 | A collab that is not declined, withdrawn or stuck on a failed turn eventually closes, and no queued turn is stranded. | `EventuallyCloses`, `NoQueuedTurnStranded` | holds |

TLC also found no deadlock in either model.

## What the first design got wrong

- **Fix A, a lost log entry (rule 6, 40 steps).** A consumer saves a position, marks its turn done and crashes before appending the log entry. The redelivered event finds the turn done and runs only `ensureFollowUps`, which never wrote log entries, so the position is never logged, through the reveal, the decision, the close and even a reopen. Fix: the engine appends the log entry (unique `effect_key`) before it marks the turn done, and `ensureFollowUps` re-appends any entry missing for an effect already stored; it runs on every redelivery and every repeated resolver command.
- **Fix B, a third attempt (rule 7, 17 steps).** The model returns invalid output, the turn is requeued, a consumer claims attempt 2, its lease expires while it is slow, and a redelivery claims a third attempt. Fix: a claim's conditional update also requires `attempts < 2`; a delivery that finds an expired lease on the second attempt marks the turn failed, and only Retry resets the count.
- **Fix C, a closed collab with a reopened decision (rule 8, 27 steps).** Reopen wrote the decision row first and the collab's phase second, so between the two statements the collab was closed with an undecided decision, and a second reopen or the publish turn could act on that state. Fix: reopen first moves the collab back to `escalated` and bumps its version, then reopens the decision; recording starts only when the decision was decided at the collab's current version.

## What the chart hides

The second consumer, lost pushes and the panel's re-push, consumer and reveal-writer crashes, lease expiry, invalid model output, the attempt budget and Retry, reassigning a decision and repeated resolver commands are in the checked model but not in the chart. So are the 736 steps that stay in one chart state, such as queueing and finishing lens and review turns.

## What the model leaves out

- Only seat 1's position turn is modelled step by step; seat 2's position, the lens, review and answer turns, and the publish turn are single steps. The outbox mechanics are the same for every turn, so one detailed turn stands for all.
- Small bounds: two seats, two consumers, one decision (too few to show the reopen deadlock above), an ask cap of 1 (the app uses 2), one answer, at most one Retry and one reopen, counters capped at 3.
- Lens and brief contents, Realtime notices, the echo check and devil's-advocate mode, crossing holds, the model route (Cloudflare or Groq), quota and `waiting_quota`, the site's daily cap, the Rovo front door and opt-out after a breakout opens.

## Regenerate

From this folder, with `TLA2TOOLS` set to `tla2tools.jar`, `JAVA` to a Java 21 binary, and `<pstack>` the folder `python ~/.claude/skills/build-session/scripts/session.py pstack` prints (PowerShell):

```
$env:JAVA_TOOL_OPTIONS = '-Xmx6g'
node --disable-warning=ExperimentalWarning <pstack>\skills\statechart\scripts\statechart.ts collab.tla --config collab.cfg --view collab.view.ts --out out-check
node --disable-warning=ExperimentalWarning <pstack>\skills\statechart\scripts\statechart.ts collabchart.tla --config collabchart.cfg --view collab.view.ts --out out-chart
node --disable-warning=ExperimentalWarning <pstack>\skills\statechart\scripts\statechart.ts collab.tla --config collab-unfixed.cfg --view collab.view.ts --out out-unfixed
```

The first checks every rule on the fixed design; the second draws the chart; the third reproduces the three broken rules.
