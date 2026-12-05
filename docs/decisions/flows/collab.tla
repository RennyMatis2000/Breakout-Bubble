------------------------------- MODULE collab -------------------------------
\* The breakout flow (architecture.md Flows 2 to 9, flows/collab.md) as the engine runs it.
\* Seat 1 is the initiator (seat A), seat 2 the invitee (seat B). Position turn t belongs to
\* seat t. Every action is one SQL statement or one step a person or the queue takes; the
\* comment above it names the code. Fixed = FALSE restores the three bugs of the 4 Dec
\* design (fixes A, B and C in flows/collab.md) and is checked by collab-unfixed.cfg.
\* FaultyTurns names the position turns that crashes, lease expiry, lost pushes, invalid
\* output and rate limits reach; the others run the same steps with parallel and repeated
\* deliveries only. At most MaxFaults injected faults (a crash, a lost push, a rate limit,
\* a lease expiring under a live consumer, a follow-up run dying) happen in one behaviour, so
\* every step is weakly fair.
\* Forge SQL is TiDB at READ COMMITTED (0002): a statement whose WHERE clause reads another
\* table's row (an EXISTS or NOT EXISTS subquery) reads it as of the statement's start and
\* takes no lock on it, so another statement may change that row before this one writes; a
\* guard on the written row's own columns is read at the write, as TiDB's pessimistic mode
\* locks that row. Such a statement starts any time after its runner's previous step, so its
\* guard may read the other row as it was at any point since then: each such guard here (the
\* insert's Fenced, the others' "no position stored") changes at most once in that window, and
\* one way, so it reads either its value at the window's start (cSaw, recorded by the previous
\* step) or its value now (Seen). Each statement is still one step, and every interleaving of a
\* separate guard read and write is one of its choices.
\* McpSeats names the seats of kind mcp (mcp-seat, src/engine/mcp.ts): an outside MCP client
\* acting as the seat's account submits its position, and no position turn exists for it. A
\* demo breakout never has one. collab.cfg and collab-unfixed.cfg leave it empty, so their
\* runs are the flow without it; collab-mcp.cfg makes the invitee one.
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Fixed, FaultyTurns, MaxFaults, McpSeats

VARIABLES
  phase, optIn, lensRead, acc, faults,
  tStatus, tLease, tAttempts, tCalls, tOwner, tGen, tMarked, ev, rPc, startOnStored, failOnStored,
  cPc, cTurn, cGen, cSaw,
  pos, posLog, posChanged, xPc, earlyPrompt, staleWrite,
  rv, reveals, revealWriter, revealLog,
  claimIn, stanceIn, hold1, holdS, claimShared, stanceShared, promptClaim1,
  rev, revRow, gHold, asks, ans, ansTurn, ansPrivate, ansOwnerShared, ansEverRefused, ansDelivered,
  res, dStatus, dOwner, dBy, dVer, collabVer, reopenDec, reopenPending, reopens, reopenedBy,
  reopenPrevDecider, pubTurn, page

gOpen   == <<phase, optIn, lensRead, acc, faults>>
gTurn   == <<tStatus, tLease, tAttempts, tCalls, tOwner, tGen, tMarked, ev, rPc, startOnStored, failOnStored>>
gCons   == <<cPc, cTurn, cGen, cSaw>>
gPos    == <<pos, posLog, posChanged, xPc, earlyPrompt, staleWrite>>
gCross  == <<claimIn, stanceIn, hold1, holdS, claimShared, stanceShared, promptClaim1>>
gReveal == <<rv, reveals, revealWriter, revealLog, gCross>>
gRev    == <<rev, revRow, gHold, asks, ans, ansTurn, ansPrivate, ansOwnerShared, ansEverRefused, ansDelivered>>
gDec    == <<res, dStatus, dOwner, dBy, dVer, collabVer, reopenDec, reopenPending, reopens, reopenedBy,
             reopenPrevDecider, pubTurn, page>>
vars    == <<gOpen, gTurn, gCons, gPos, gReveal, gRev, gDec>>

Seat     == {1, 2}
Consumer == {1, 2}
Runner   == {1, 2}
Dec      == {1, 2}
Other(s) == 3 - s
ModelSeats == Seat \ McpSeats
ASSUME McpSeats \subseteq Seat
AskCap   == 1
Inc3(n)  == IF n < 3 THEN n + 1 ELSE 3
Revealed == {"reviewing", "escalated", "recording", "closed"}
BothSealed == pos[1] # 0 /\ pos[2] # 0
NoneHeld == hold1 # "held" /\ holdS # "held" /\ gHold # "held" /\ ans # "held"
Fault == faults < MaxFaults /\ faults' = faults + 1

\* visibleSet (src/domain/visible.ts): only a review turn's view carries the other seat's claims
\* (otherClaims), and a turn other than a position turn is refused before revealedAt is set.
PromptShowsPeer(kind, s) == kind = "review" /\ pos[Other(s)] # 0

\* Seat 1's sealed position as crossing reads it: claimIn is what its claim cites (an object both
\* read, seat 1's private object, or seat 1's restricted comment) and stanceIn what its stance's
\* text overlaps (nothing private, seat 1's private excerpts, or its restricted comment). Nothing
\* reads them before the reveal, so RevealWrite picks them. The claim and the stance cross
\* independently, so three pairs cover every input of each without the product of both.
Inputs == {<<"shared", "public">>, <<"private", "private">>, <<"restricted", "restricted">>}

\* crossing (src/domain/sharing.ts) from those inputs, after the model answered: a restricted
\* citation or overlap is held for a reason outside shareableReasons, a private one for a
\* shareable reason; anything else is shared. revealedClaims and revealedStances (phase.ts).
DecisionOf(in) ==
  CASE in = "restricted"         -> "hold-restricted"
    [] in = "private"            -> "hold-private"
    [] OTHER                     -> "share"
ClaimDecision  == DecisionOf(claimIn)
StanceDecision == DecisionOf(stanceIn)

\* crosses (src/domain/sharing.ts), fail closed: never for a reason outside shareableReasons;
\* with a hold row only when it is 'shared'; with none only when crossing shares the item.
Crosses(decision, row) ==
  IF decision = "hold-restricted" THEN FALSE
  ELSE IF row # "none" THEN row = "shared"
  ELSE decision = "share"

\* What may reach seat 2, from the inputs and the owner's own act alone: an item crossing
\* shares, or one held for a shareable reason that seat 1's owner shared on the panel.
ClaimAllowed  == claimIn = "shared" \/ (claimIn = "private" /\ claimShared)
StanceAllowed == stanceIn = "public" \/ (stanceIn = "private" /\ stanceShared)

\* collabView (src/engine/views.ts) shows positions only from 'reviewing' on; positionsOf shows
\* seat 1's claim and stance to seat 2 only when seenBy (crosses) lets them through.
PanelShowsPositions == phase \in Revealed
PeerSeesClaim1  == PanelShowsPositions /\ Crosses(ClaimDecision, hold1)
PeerSeesStance1 == PanelShowsPositions /\ Crosses(StanceDecision, holdS)

\* log (views.ts) for seat 2: seat 1's agent entries (position:1) only once revealed_at is set,
\* and on them only the objects seat 1's crossing claims cite.
PeerLogShowsPosition1 == posLog[1] = 1 /\ reveals > 0
PeerLogCitesClaim1    == PeerLogShowsPosition1 /\ Crosses(ClaimDecision, hold1)

Init ==
  \* openCollab: a real collab stores the initiator's lens (read while they are present) and
  \* starts 'invited'; a demo collab stores both persona lenses and starts in 'briefing', and
  \* refuses an mcp seat (invalid-input).
  /\ \/ phase = "invited" /\ optIn = FALSE /\ lensRead = {1}
     \/ phase = "briefing" /\ optIn = TRUE /\ lensRead = Seat /\ McpSeats = {}
  /\ acc = "none"
  /\ faults = 0
  /\ tStatus = <<"absent", "absent">>
  /\ tLease = <<FALSE, FALSE>>
  /\ tAttempts = <<0, 0>>
  /\ tCalls = <<0, 0>>
  /\ tOwner = <<0, 0>>
  /\ tGen = <<0, 0>>
  /\ tMarked = <<FALSE, FALSE>>
  /\ ev = <<0, 0>>
  /\ rPc = <<"none", "none">>
  /\ startOnStored = FALSE
  /\ failOnStored = FALSE
  /\ cPc = <<"idle", "idle">>
  /\ cTurn = <<0, 0>>
  /\ cGen = <<0, 0>>
  /\ cSaw = <<FALSE, FALSE>>
  /\ pos = <<0, 0>>
  /\ posLog = <<0, 0>>
  /\ posChanged = FALSE
  /\ xPc = [s \in Seat |-> "idle"]
  /\ earlyPrompt = FALSE
  /\ staleWrite = FALSE
  /\ rv = 0
  /\ reveals = 0
  /\ revealWriter = FALSE
  /\ revealLog = 0
  /\ claimIn = "shared"
  /\ stanceIn = "public"
  /\ hold1 = "none"
  /\ holdS = "none"
  /\ claimShared = FALSE
  /\ stanceShared = FALSE
  /\ promptClaim1 = FALSE
  /\ rev = <<"absent", "absent">>
  /\ revRow = <<0, 0>>
  /\ gHold = "none"
  /\ asks = 0
  /\ ans = "none"
  /\ ansTurn = "absent"
  /\ ansPrivate = FALSE
  /\ ansOwnerShared = FALSE
  /\ ansEverRefused = FALSE
  /\ ansDelivered = FALSE
  /\ res = <<"none", "none">>
  /\ dStatus = <<"absent", "absent">>
  /\ dOwner = <<1, 2>>
  /\ dBy = <<0, 0>>
  /\ dVer = <<0, 0>>
  /\ collabVer = 0
  /\ reopenDec = 0
  /\ reopenPending = FALSE
  /\ reopens = 0
  /\ reopenedBy = 0
  /\ reopenPrevDecider = 0
  /\ pubTurn = "absent"
  /\ page = "none"

\* ---- Flow 2: accept, decline, withdraw (src/engine/commands.ts) ----

\* acceptInvite: the invitee presses Accept and readForAccept reads their lens while they are
\* present, before any write. A repeated Accept after a crash finds 'briefing' with the
\* invitee's cardStatus still NULL (pending) and reads again.
AcceptPress ==
  /\ acc = "none"
  /\ \/ phase = "invited"
     \/ phase = "briefing" /\ 2 \notin lensRead
  /\ acc' = "read"
  /\ UNCHANGED <<phase, optIn, lensRead, faults, gTurn, gCons, gPos, gReveal, gRev, gDec>>

\* moveFrom(invited -> briefing), conditional on the phase; a lost race refuses the accept and
\* the read is dropped unstored.
AcceptMove ==
  /\ acc = "read"
  /\ IF phase \in {"invited", "briefing"}
     THEN /\ phase' = "briefing"
          /\ optIn' = TRUE
          /\ acc' = "moved"
     ELSE /\ acc' = "none"
          /\ UNCHANGED <<phase, optIn>>
  /\ UNCHANGED <<lensRead, faults, gTurn, gCons, gPos, gReveal, gRev, gDec>>

\* The evidence, readers and brief inserts, then seat.cardStatus last as the done marker. With
\* mcp: true the same UPDATE writes the seat's kind mcp, so an mcp seat is one from before
\* ApproveBrief can run (lensesComplete) and McpSeats is a constant here.
AcceptStore ==
  /\ acc = "moved"
  /\ lensRead' = lensRead \cup {2}
  /\ acc' = "none"
  /\ UNCHANGED <<phase, optIn, faults, gTurn, gCons, gPos, gReveal, gRev, gDec>>

AcceptCrash ==
  /\ acc # "none"
  /\ Fault
  /\ acc' = "none"
  /\ UNCHANGED <<phase, optIn, lensRead, gTurn, gCons, gPos, gReveal, gRev, gDec>>

\* declineInvite and withdraw: moveFrom(invited -> declined | withdrawn).
DeclineInvite ==
  /\ phase = "invited"
  /\ phase' = "declined"
  /\ UNCHANGED <<optIn, lensRead, acc, faults, gTurn, gCons, gPos, gReveal, gRev, gDec>>

WithdrawInvite ==
  /\ phase = "invited"
  /\ phase' = "withdrawn"
  /\ UNCHANGED <<optIn, lensRead, acc, faults, gTurn, gCons, gPos, gReveal, gRev, gDec>>

\* approveBrief: refused until lensesComplete (both seats' cardStatus set), then
\* moveFrom(briefing -> sealing).
ApproveBrief ==
  /\ phase = "briefing"
  /\ lensRead = Seat
  /\ phase' = "sealing"
  /\ UNCHANGED <<optIn, lensRead, acc, faults, gTurn, gCons, gPos, gReveal, gRev, gDec>>

\* ---- Flows 4 and 9: the position turns, two consumers, at-least-once delivery ----

OwnsLease(i) == tStatus[cTurn[i]] = "running" /\ tOwner[cTurn[i]] = i

\* The WHERE clause of every write a consumer makes to its turn after the claim
\* (turn-work.ts fenced and markDone): status = 'running' AND lease_token = <its token>.
Fenced(i) == tStatus[cTurn[i]] = "running" /\ tOwner[cTurn[i]] = i

\* A fenced write that lands while another claim holds the turn (never, with the token check).
StaleIf(i) == staleWrite' = (staleWrite \/ tOwner[cTurn[i]] # i)

ToIdle(i) ==
  /\ cPc' = [cPc EXCEPT ![i] = "idle"]
  /\ cTurn' = [cTurn EXCEPT ![i] = 0]
  /\ cGen' = [cGen EXCEPT ![i] = 0]
  /\ cSaw' = [cSaw EXCEPT ![i] = FALSE]

\* A Retry in progress, which no consumer or queue step changes, and the records of a write
\* made against what its own guard read (NoStartOnStoredResult, NoFailOnSeenResult).
gRetry == <<rPc, startOnStored, failOnStored>>

\* What a guard that reads another table's row may see: that row as it was when the window
\* opened (start) or as it is now; it changed at most once, one way, in between.
Seen(start, now) == {start, now}

\* plan(state).insertTurns in 'sealing' (src/domain/phase.ts), one INSERT IGNORE of the rows of
\* every seat but an mcp seat, which gets no position turn.
InsertPositionTurns ==
  /\ phase = "sealing"
  /\ ModelSeats # {}
  /\ \A t \in ModelSeats : tStatus[t] = "absent"
  /\ tStatus' = [t \in Seat |-> IF t \in ModelSeats THEN "queued" ELSE tStatus[t]]
  /\ UNCHANGED <<gOpen, tLease, tAttempts, tCalls, tOwner, tGen, tMarked, ev, gRetry, gCons, gPos, gReveal, gRev, gDec>>

\* plan(state).push and core.pushDue: a queued turn with no push standing (lease_until NULL or
\* lapsed), or a running turn whose lease expired. Pushing a queued turn first marks it
\* (lease_until = now + 60 s), so a push lost after the mark waits for the lapse.
Pushable(t) ==
  \/ tStatus[t] = "queued" /\ ~tMarked[t]
  \/ tStatus[t] = "running" /\ ~tLease[t]

Push(t) ==
  /\ ev[t] = 0
  /\ Pushable(t)
  /\ ev' = [ev EXCEPT ![t] = 1]
  /\ tMarked' = [tMarked EXCEPT ![t] = (tStatus[t] = "queued")]
  /\ UNCHANGED <<gOpen, tStatus, tLease, tAttempts, tCalls, tOwner, tGen, gRetry, gCons, gPos, gReveal, gRev, gDec>>

LosePush(t) ==
  /\ t \in FaultyTurns
  /\ ev[t] = 0
  /\ tStatus[t] = "queued"
  /\ ~tMarked[t]
  /\ Fault
  /\ tMarked' = [tMarked EXCEPT ![t] = TRUE]
  /\ UNCHANGED <<phase, optIn, lensRead, acc, tStatus, tLease, tAttempts, tCalls, tOwner, tGen, ev, gRetry, gCons, gPos, gReveal, gRev, gDec>>

\* pushLapseSeconds (60 s) pass; the panel's re-read (views.ts, plan not empty) pushes again.
LapseMark(t) ==
  /\ tStatus[t] = "queued"
  /\ tMarked[t]
  /\ tMarked' = [tMarked EXCEPT ![t] = FALSE]
  /\ UNCHANGED <<gOpen, tStatus, tLease, tAttempts, tCalls, tOwner, tGen, ev, gRetry, gCons, gPos, gReveal, gRev, gDec>>

\* A delivery of a claimable turn (worker.ts -> begin loads it). The event may stay in the queue
\* as a duplicate, so the same turn is delivered again or to both consumers at once. A delivery
\* that finds a live lease returns retry and changes nothing.
Deliver(i, t) ==
  /\ cPc[i] = "idle"
  /\ ev[t] = 1
  /\ \/ tStatus[t] = "queued"
     \/ tStatus[t] = "running" /\ ~tLease[t]
  /\ \E keep \in {0, 1} : ev' = [ev EXCEPT ![t] = keep]
  /\ cPc' = [cPc EXCEPT ![i] = "loaded"]
  /\ cTurn' = [cTurn EXCEPT ![i] = t]
  /\ UNCHANGED <<gOpen, tStatus, tLease, tAttempts, tCalls, tOwner, tGen, tMarked, gRetry, cGen, cSaw, gPos, gReveal, gRev, gDec>>

\* begin on a done or failed turn: ensureFollowUps, then the event is acknowledged.
Settle(t) ==
  /\ ev[t] = 1
  /\ tStatus[t] \in {"done", "failed"}
  /\ ev' = [ev EXCEPT ![t] = 0]
  /\ UNCHANGED <<gOpen, tStatus, tLease, tAttempts, tCalls, tOwner, tGen, tMarked, gRetry, gCons, gPos, gReveal, gRev, gDec>>

\* begin's claim: UPDATE turn SET status = 'running', lease_until, lease_token = <fresh>,
\* attempts = attempts + 1 WHERE id AND attempts < 2 AND (status = 'queued' OR (status =
\* 'running' AND lease_until < now)). Then the stored-result check (storedResult) skips the
\* model call and goes to markDone; otherwise the prompt is built from visibleSet.
Claim(i) ==
  LET t == cTurn[i] IN
  /\ cPc[i] = "loaded"
  /\ IF /\ \/ tStatus[t] = "queued"
           \/ tStatus[t] = "running" /\ ~tLease[t]
        /\ Fixed => tAttempts[t] < 2
     THEN /\ tStatus' = [tStatus EXCEPT ![t] = "running"]
          /\ tLease' = [tLease EXCEPT ![t] = TRUE]
          /\ tAttempts' = [tAttempts EXCEPT ![t] = Inc3(@)]
          /\ tOwner' = [tOwner EXCEPT ![t] = i]
          /\ tMarked' = [tMarked EXCEPT ![t] = FALSE]
          /\ cGen' = [cGen EXCEPT ![i] = tGen[t]]
          /\ cPc' = [cPc EXCEPT ![i] = IF pos[t] # 0 THEN "saved" ELSE "claimed"]
          /\ earlyPrompt' = (earlyPrompt \/ (pos[t] = 0 /\ PromptShowsPeer("position", t) /\ ~BothSealed))
     ELSE /\ cPc' = [cPc EXCEPT ![i] = "reload"]
          /\ UNCHANGED <<tStatus, tLease, tAttempts, tOwner, tMarked, cGen, earlyPrompt>>
  /\ UNCHANGED <<gOpen, tCalls, tGen, ev, gRetry, cTurn, cSaw, pos, posLog, posChanged, xPc, staleWrite, gReveal, gRev, gDec>>

\* worker.ts model.call: output (valid or not) uses the attempt; a rate limit or provider error
\* returns no output.
CallCounted(i) ==
  tCalls' = [tCalls EXCEPT ![cTurn[i]] = IF cGen[i] = tGen[cTurn[i]] THEN Inc3(@) ELSE @]

\* The call returning opens the window of the next statement's guard read: cSaw keeps the
\* value its guard would read now (Seen).
CallValid(i) ==
  /\ cPc[i] = "claimed"
  /\ cPc' = [cPc EXCEPT ![i] = "valid"]
  /\ cSaw' = [cSaw EXCEPT ![i] = Fenced(i)]
  /\ CallCounted(i)
  /\ UNCHANGED <<gOpen, tStatus, tLease, tAttempts, tOwner, tGen, tMarked, ev, gRetry, cTurn, cGen, gPos, gReveal, gRev, gDec>>

CallInvalid(i) ==
  /\ cTurn[i] \in FaultyTurns
  /\ cPc[i] = "claimed"
  /\ cPc' = [cPc EXCEPT ![i] = "invalid"]
  /\ cSaw' = [cSaw EXCEPT ![i] = (pos[cTurn[i]] = 0)]
  /\ CallCounted(i)
  /\ UNCHANGED <<gOpen, tStatus, tLease, tAttempts, tOwner, tGen, tMarked, ev, gRetry, cTurn, cGen, gPos, gReveal, gRev, gDec>>

CallLimited(i) ==
  /\ cTurn[i] \in FaultyTurns
  /\ cPc[i] = "claimed"
  /\ Fault
  /\ cPc' = [cPc EXCEPT ![i] = "limited"]
  /\ UNCHANGED <<phase, optIn, lensRead, acc, gTurn, cTurn, cGen, cSaw, gPos, gReveal, gRev, gDec>>

\* submitPosition: insertPositionWhileLeased, INSERT IGNORE INTO `position` (collab_id, seat)
\* ... WHERE EXISTS the turn 'running' under this consumer's lease_token (Fenced). The EXISTS
\* reads the turn row without a lock as of the statement's start, any time since the call
\* returned (or since Revive): Fenced(i) was cSaw then and only another runner's write (a
\* claim, the exhaust, a failAttempt, a Repair) can end it, so it reads either. A consumer whose
\* turn another runner failed after that read inserts beside the failed turn. Consumer i's reply
\* is payload i; the unique key is checked at the write, so a second insert of another payload
\* is ignored. When the first insert stored nothing the consumer tries Revive, and after a
\* revive it inserts once more, fenced. markDone follows either way.
SavePosition(i) ==
  LET t == cTurn[i] IN
  /\ cPc[i] \in {"valid", "revived"}
  /\ \E saw \in Seen(cSaw[i], Fenced(i)) :
       LET stores == pos[t] = 0 /\ saw IN
       /\ pos' = [pos EXCEPT ![t] = IF stores THEN i ELSE @]
       /\ posChanged' = (posChanged \/ (pos[t] # 0 /\ pos'[t] # pos[t]))
       /\ cPc' = [cPc EXCEPT ![i] = IF cPc[i] = "valid" /\ ~stores THEN "revive" ELSE "saved"]
       /\ staleWrite' = (staleWrite \/ (stores /\ ~cSaw[i]))
  /\ cSaw' = [cSaw EXCEPT ![i] = FALSE]
  /\ UNCHANGED <<gOpen, gTurn, cTurn, cGen, posLog, xPc, earlyPrompt, gReveal, gRev, gDec>>

\* submitPosition's revive: UPDATE turn SET status = 'running', lease_until = now + 960 s WHERE id
\* AND status = 'failed' AND lease_token = <its token>. Only the exhaust leaves a failed turn's
\* lease_token set (failAttempt, the view refusal, abandon and Retry clear it), so this is the
\* consumer whose own lease the exhaust failed: its late reply completes the turn without another
\* attempt. The guard reads only the turn row it writes, so it is one step.
Revive(i) ==
  LET t == cTurn[i] IN
  /\ cPc[i] = "revive"
  /\ IF tStatus[t] = "failed" /\ tOwner[t] = i
     THEN /\ tStatus' = [tStatus EXCEPT ![t] = "running"]
          /\ tLease' = [tLease EXCEPT ![t] = TRUE]
          /\ cPc' = [cPc EXCEPT ![i] = "revived"]
          /\ cSaw' = [cSaw EXCEPT ![i] = TRUE]
          /\ StaleIf(i)
     ELSE /\ cPc' = [cPc EXCEPT ![i] = "saved"]
          /\ UNCHANGED <<tStatus, tLease, staleWrite, cSaw>>
  /\ UNCHANGED <<gOpen, tAttempts, tCalls, tOwner, tGen, tMarked, ev, gRetry, cTurn, cGen, pos, posLog,
                 posChanged, xPc, earlyPrompt, gReveal, gRev, gDec>>

\* markDone, fix A: appendResultLog (unique effect_key position:<seat>) before the done update;
\* plan(state).log holds that entry only once the position is stored.
AppendPositionLog(i) ==
  LET t == cTurn[i] IN
  /\ Fixed
  /\ cPc[i] = "saved"
  /\ posLog' = [posLog EXCEPT ![t] = IF @ = 0 /\ pos[t] # 0 THEN 1 ELSE @]
  /\ cPc' = [cPc EXCEPT ![i] = "logged"]
  /\ UNCHANGED <<gOpen, gTurn, cTurn, cGen, cSaw, pos, posChanged, xPc, earlyPrompt, staleWrite, gReveal, gRev, gDec>>

\* markDone's fenced UPDATE turn SET status = 'done'; with no row changed it logs lease-lost.
\* Either way it then runs ensureFollowUps, whose Repair completes a turn that a write racing
\* this consumer's insert failed.
MarkDone(i) ==
  LET t == cTurn[i] IN
  /\ Fixed
  /\ cPc[i] = "logged"
  /\ IF Fenced(i)
     THEN /\ tStatus' = [tStatus EXCEPT ![t] = "done"]
          /\ tLease' = [tLease EXCEPT ![t] = FALSE]
          /\ tOwner' = [tOwner EXCEPT ![t] = 0]
          /\ StaleIf(i)
     ELSE UNCHANGED <<tStatus, tLease, tOwner, staleWrite>>
  /\ ToIdle(i)
  /\ UNCHANGED <<gOpen, tAttempts, tCalls, tGen, tMarked, ev, gRetry, pos, posLog, posChanged, xPc, earlyPrompt, gReveal, gRev,
                 gDec>>

\* The 4 Dec design (no fix A): done first, log after, nothing repairs a lost entry.
MarkDoneFirst(i) ==
  LET t == cTurn[i] IN
  /\ ~Fixed
  /\ cPc[i] = "saved"
  /\ IF Fenced(i)
     THEN /\ tStatus' = [tStatus EXCEPT ![t] = "done"]
          /\ tLease' = [tLease EXCEPT ![t] = FALSE]
          /\ tOwner' = [tOwner EXCEPT ![t] = 0]
          /\ StaleIf(i)
     ELSE UNCHANGED <<tStatus, tLease, tOwner, staleWrite>>
  /\ cPc' = [cPc EXCEPT ![i] = "marked"]
  /\ UNCHANGED <<gOpen, tAttempts, tCalls, tGen, tMarked, ev, gRetry, cTurn, cGen, cSaw, pos, posLog, posChanged, xPc,
                 earlyPrompt, gReveal, gRev, gDec>>

AppendLogAfterDone(i) ==
  LET t == cTurn[i] IN
  /\ ~Fixed
  /\ cPc[i] = "marked"
  /\ posLog' = [posLog EXCEPT ![t] = IF @ = 0 /\ pos[t] # 0 THEN 1 ELSE @]
  /\ ToIdle(i)
  /\ UNCHANGED <<gOpen, gTurn, pos, posChanged, xPc, earlyPrompt, staleWrite, gReveal, gRev, gDec>>

\* failAttempt: a rejected reply (parse or checkCitations), through settleOrTakeOver. Fenced
\* AND NOT EXISTS the seat's position (noStoredResult): back to 'queued' with lease_until NULL
\* (so plan pushes it), or 'failed' after the second attempt. The NOT EXISTS reads the position
\* table as of the statement's start, any time since the call returned (Seen): a consumer that
\* read the turn running under its own lease before this claim took it may insert in between,
\* and the turn fails with that position stored (Repair completes it). When no row changed and
\* the position is stored, it is taken over without another attempt: markDone, log first, then
\* the fenced done.
FailAttempt(i) ==
  LET t == cTurn[i] IN
  /\ cPc[i] = "invalid"
  /\ \E none \in Seen(cSaw[i], pos[t] = 0) :
     CASE Fenced(i) /\ none ->
            /\ tStatus' = [tStatus EXCEPT ![t] = IF tAttempts[t] >= 2 THEN "failed" ELSE "queued"]
            /\ tLease' = [tLease EXCEPT ![t] = FALSE]
            /\ tOwner' = [tOwner EXCEPT ![t] = 0]
            /\ failOnStored' = (failOnStored \/ ~none)
            /\ StaleIf(i)
            /\ ToIdle(i)
       [] pos[t] # 0 ->
            /\ cPc' = [cPc EXCEPT ![i] = "saved"]
            /\ cSaw' = [cSaw EXCEPT ![i] = FALSE]
            /\ UNCHANGED <<tStatus, tLease, tOwner, failOnStored, staleWrite, cTurn, cGen>>
       [] OTHER ->
            /\ UNCHANGED <<tStatus, tLease, tOwner, failOnStored, staleWrite>>
            /\ ToIdle(i)
  /\ UNCHANGED <<gOpen, tAttempts, tCalls, tGen, tMarked, ev, rPc, startOnStored, pos, posLog, posChanged, xPc, earlyPrompt,
                 gReveal, gRev, gDec>>

\* finish on a rate limit or provider error: fenced, back to 'queued' with attempts - 1 and
\* lease_until at the reset time; the consumer returns retry, so the event comes back.
GiveBack(i) ==
  LET t == cTurn[i] IN
  /\ cPc[i] = "limited"
  /\ IF Fenced(i)
     THEN /\ tStatus' = [tStatus EXCEPT ![t] = "queued"]
          /\ tAttempts' = [tAttempts EXCEPT ![t] = @ - 1]
          /\ tLease' = [tLease EXCEPT ![t] = FALSE]
          /\ tOwner' = [tOwner EXCEPT ![t] = 0]
          /\ tMarked' = [tMarked EXCEPT ![t] = TRUE]
          /\ ev' = [ev EXCEPT ![t] = 1]
          /\ StaleIf(i)
     ELSE UNCHANGED <<tStatus, tAttempts, tLease, tOwner, tMarked, ev, staleWrite>>
  /\ ToIdle(i)
  /\ UNCHANGED <<gOpen, tCalls, tGen, gRetry, pos, posLog, posChanged, xPc, earlyPrompt, gReveal, gRev, gDec>>

\* takeOverOrExhaust after a claim changed no row: it loads the turn again and decides from that
\* snapshot (settled, busy, take over a stored result, or exhaust).
Reload(i) ==
  LET t == cTurn[i] IN
  /\ cPc[i] = "reload"
  /\ CASE tStatus[t] # "running" -> ToIdle(i) /\ UNCHANGED ev
       [] tLease[t]              -> ToIdle(i) /\ ev' = [ev EXCEPT ![t] = 1]
       [] pos[t] # 0             -> cPc' = [cPc EXCEPT ![i] = "takeover"] /\ UNCHANGED <<cTurn, cGen, cSaw, ev>>
       [] OTHER                  -> cPc' = [cPc EXCEPT ![i] = "exhaust"] /\ UNCHANGED <<cTurn, cGen, cSaw, ev>>
  /\ UNCHANGED <<gOpen, tStatus, tLease, tAttempts, tCalls, tOwner, tGen, tMarked, gRetry, gPos, gReveal, gRev, gDec>>

\* UPDATE turn SET lease_until, lease_token WHERE id AND status = 'running' AND lease_until < now:
\* a stored result is taken over without spending an attempt, then markDone.
TakeOver(i) ==
  LET t == cTurn[i] IN
  /\ cPc[i] = "takeover"
  /\ IF tStatus[t] = "running" /\ ~tLease[t]
     THEN /\ tLease' = [tLease EXCEPT ![t] = TRUE]
          /\ tOwner' = [tOwner EXCEPT ![t] = i]
          /\ cGen' = [cGen EXCEPT ![i] = tGen[t]]
          /\ cPc' = [cPc EXCEPT ![i] = "saved"]
          /\ UNCHANGED <<cTurn, cSaw>>
     ELSE /\ ToIdle(i)
          /\ UNCHANGED <<tLease, tOwner>>
  /\ UNCHANGED <<gOpen, tStatus, tAttempts, tCalls, tGen, tMarked, ev, gRetry, gPos, gReveal, gRev, gDec>>

\* fix B: UPDATE turn SET status = 'failed' WHERE id AND status = 'running' AND
\* lease_until < now AND attempts >= 2 AND NOT EXISTS the seat's position (noStoredResult).
\* The NOT EXISTS reads the position table as of the statement's start, any time since Reload
\* found none (Seen), so the expired holder's insert, whose own guard read the turn running, may
\* land in between: both commit, and the turn fails with the position stored (Repair completes
\* it). When no row changed and the position is stored by now, the stored result is taken over.
\* The update keeps lease_token, so the failed turn still names the expired holder (Revive).
Exhaust(i) ==
  LET t == cTurn[i] IN
  /\ cPc[i] = "exhaust"
  /\ \E none \in Seen(TRUE, pos[t] = 0) :
     CASE tStatus[t] = "running" /\ ~tLease[t] /\ tAttempts[t] >= 2 /\ none ->
            /\ tStatus' = [tStatus EXCEPT ![t] = "failed"]
            /\ failOnStored' = (failOnStored \/ ~none)
            /\ ToIdle(i)
       [] pos[t] # 0 ->
            /\ cPc' = [cPc EXCEPT ![i] = "takeover"]
            /\ cSaw' = [cSaw EXCEPT ![i] = FALSE]
            /\ UNCHANGED <<tStatus, failOnStored, cTurn, cGen>>
       [] OTHER ->
            /\ UNCHANGED <<tStatus, failOnStored>>
            /\ ToIdle(i)
  /\ UNCHANGED <<gOpen, tLease, tAttempts, tCalls, tOwner, tGen, tMarked, ev, rPc, startOnStored, gPos, gReveal, gRev,
                 gDec>>

\* A consumer dies at any step; its lease stays until it expires and Forge redelivers the event.
Crash(i) ==
  /\ cPc[i] # "idle"
  /\ cTurn[i] \in FaultyTurns
  /\ Fault
  /\ ev' = [ev EXCEPT ![cTurn[i]] = 1]
  /\ ToIdle(i)
  /\ UNCHANGED <<phase, optIn, lensRead, acc, tStatus, tLease, tAttempts, tCalls, tOwner, tGen, tMarked, gRetry, gPos,
                 gReveal, gRev, gDec>>

\* A consumer is working on turn t. When a lease of t expires meanwhile, that consumer is either
\* the lease holder or one that loaded t before the claim, so it has outlived a whole lease.
ConsumerOn(t) == \E i \in Consumer : cTurn[i] = t /\ cPc[i] # "idle"

\* lease_until passes. leaseSeconds (960) outlasts the consumer's timeoutSeconds (900), so a
\* lease expiring while a consumer is still working on the turn is a fault (clock skew or a
\* consumer outliving its timeout).
ExpireLease(t) ==
  /\ t \in FaultyTurns
  /\ tStatus[t] = "running"
  /\ tLease[t]
  /\ IF ConsumerOn(t) THEN Fault ELSE UNCHANGED faults
  /\ tLease' = [tLease EXCEPT ![t] = FALSE]
  /\ UNCHANGED <<phase, optIn, lensRead, acc, tStatus, tAttempts, tCalls, tOwner, tGen, tMarked, ev, gRetry, gCons,
                 pos, posLog, posChanged, xPc, earlyPrompt, staleWrite, gReveal, gRev, gDec>>

\* retryTurn: a person presses Retry on a failed turn. Its load routes a turn whose position is
\* stored to ensureFollowUps (Repair) and takes no start; otherwise takeStart spends one of the
\* day's starts. startOnStored records a start spent on a turn whose position was stored when
\* the Retry read it (NoStartOnStoredResult). At most one reset per turn in this model.
RetryPress(t) ==
  /\ phase = "sealing"
  /\ tStatus[t] = "failed"
  /\ tGen[t] < 1
  /\ rPc[t] = "none"
  /\ pos[t] = 0
  /\ rPc' = [rPc EXCEPT ![t] = "charged"]
  /\ startOnStored' = (startOnStored \/ pos[t] # 0)
  /\ UNCHANGED <<gOpen, failOnStored, tStatus, tLease, tAttempts, tCalls, tOwner, tGen, tMarked, ev, gCons, gPos, gReveal, gRev,
                 gDec>>

\* The reset: UPDATE turn SET status = 'queued', attempts = 0, lease NULL WHERE id AND status =
\* 'failed' AND NOT EXISTS the seat's position (noStoredResult). The NOT EXISTS reads the
\* position table as of the statement's start, any time since RetryPress found none (Seen);
\* with no row changed the start is given back (refundStart) and ensureFollowUps runs.
RetryReset(t) ==
  /\ rPc[t] = "charged"
  /\ rPc' = [rPc EXCEPT ![t] = "none"]
  /\ \E none \in Seen(TRUE, pos[t] = 0) :
     LET reset == tStatus[t] = "failed" /\ none IN
     /\ startOnStored' = (startOnStored \/ (reset /\ ~none))
     /\ IF reset
        THEN /\ tStatus' = [tStatus EXCEPT ![t] = "queued"]
             /\ tAttempts' = [tAttempts EXCEPT ![t] = 0]
             /\ tCalls' = [tCalls EXCEPT ![t] = 0]
             /\ tGen' = [tGen EXCEPT ![t] = @ + 1]
             /\ tLease' = [tLease EXCEPT ![t] = FALSE]
             /\ tOwner' = [tOwner EXCEPT ![t] = 0]
             /\ tMarked' = [tMarked EXCEPT ![t] = FALSE]
        ELSE UNCHANGED <<tStatus, tAttempts, tCalls, tGen, tLease, tOwner, tMarked>>
  /\ UNCHANGED <<gOpen, ev, failOnStored, gCons, gPos, gReveal, gRev, gDec>>

\* plan(state).repairTurns, run by ensureFollowUps (core.ts) on every delivery, command, panel
\* read and markDone, after the round's log appends (RepairLogs): UPDATE turn SET status =
\* 'done', lease_until NULL, lease_token NULL WHERE id AND status = 'failed' AND EXISTS the
\* seat's position (hasStoredResult). A position is never deleted and the run's own load saw it,
\* so the EXISTS cannot read it absent, and the step is one statement on the turn row alone. It
\* needs no consumer alive: the turn a racing write failed beside a stored position ends done.
Repair(t) ==
  /\ tStatus[t] = "failed"
  /\ pos[t] # 0
  /\ posLog[t] = 1
  /\ tStatus' = [tStatus EXCEPT ![t] = "done"]
  /\ tOwner' = [tOwner EXCEPT ![t] = 0]
  /\ UNCHANGED <<gOpen, tLease, tAttempts, tCalls, tGen, tMarked, ev, gRetry, gCons, gPos, gReveal, gRev, gDec>>

\* ---- The external MCP seat (src/engine/mcp.ts): its outside client seals its position ----

\* submitPosition: the reply passes checkPosition against the seat's VisibleView (a position
\* turn's view, so PromptShowsPeer is false), then insertExternalPosition, one INSERT IGNORE
\* INTO position ... WHERE EXISTS the seat of kind mcp in a collab still 'sealing'. That guard
\* reads the seat and collab rows without a lock, but the seat's kind never changes after
\* AcceptStore and the collab leaves 'sealing' only by RevealWrite, which needs this position
\* stored, so it is one step. The client's payload is 3. A submit that finds the position
\* stored inserts nothing and returns conflict after ensureFollowUps (RepairLogs), so the model
\* leaves it out.
SubmitExternal(s) ==
  /\ s \in McpSeats
  /\ phase = "sealing"
  /\ xPc[s] = "idle"
  /\ pos[s] = 0
  /\ pos' = [pos EXCEPT ![s] = 3]
  /\ xPc' = [xPc EXCEPT ![s] = "stored"]
  /\ earlyPrompt' = (earlyPrompt \/ (PromptShowsPeer("position", s) /\ ~BothSealed))
  /\ UNCHANGED <<gOpen, gTurn, gCons, posLog, posChanged, staleWrite, gReveal, gRev, gDec>>

\* Then core.appendResultLog (unique effect_key position:<seat>); ensureFollowUps follows.
AppendExternalLog(s) ==
  /\ xPc[s] = "stored"
  /\ posLog' = [posLog EXCEPT ![s] = IF @ = 0 /\ pos[s] # 0 THEN 1 ELSE @]
  /\ xPc' = [xPc EXCEPT ![s] = "idle"]
  /\ UNCHANGED <<gOpen, gTurn, gCons, pos, posChanged, earlyPrompt, staleWrite, gReveal, gRev, gDec>>

\* The resolver dies between the insert and the log append; RepairLogs appends the entry.
CrashExternal(s) ==
  /\ xPc[s] = "stored"
  /\ Fault
  /\ xPc' = [xPc EXCEPT ![s] = "idle"]
  /\ UNCHANGED <<phase, optIn, lensRead, acc, gTurn, gCons, pos, posLog, posChanged, earlyPrompt,
                 staleWrite, gReveal, gRev, gDec>>

\* ---- ensureFollowUps (src/engine/core.ts): run by every delivery, command and panel read ----

\* plan(state).reveal from a loaded snapshot: 'sealing', both positions stored, and each
\* position turn done or, for an mcp seat, which has none, its position's log entry appended
\* (positionSettled). rv counts follow-up runs holding such a plan.
PlanReveal ==
  /\ phase = "sealing"
  /\ \A t \in Seat : pos[t] # 0 /\ IF t \in McpSeats THEN posLog[t] = 1 ELSE tStatus[t] = "done"
  /\ rv < 2
  /\ rv' = rv + 1
  /\ UNCHANGED <<gOpen, gTurn, gCons, gPos, reveals, revealWriter, revealLog, gCross, gRev, gDec>>

\* UPDATE collab SET phase = 'reviewing', revealed_at, echo, version = version + 1 WHERE id AND
\* phase = 'sealing'. Once both turns are done no consumer step changes anything any more, and
\* a pending Retry's reset finds no failed turn and only gives its start back, so the sealed
\* round's bookkeeping is cleared here to keep the later phases small, and the later phases get
\* their own fault budget.
RevealWrite ==
  /\ rv > 0
  /\ rv' = rv - 1
  /\ IF phase = "sealing"
     THEN /\ phase' = "reviewing"
          /\ reveals' = IF reveals < 2 THEN reveals + 1 ELSE 2
          /\ revealWriter' = TRUE
          /\ tLease' = <<FALSE, FALSE>>
          /\ tAttempts' = <<0, 0>>
          /\ tCalls' = <<0, 0>>
          /\ tOwner' = <<0, 0>>
          /\ tGen' = <<0, 0>>
          /\ tMarked' = <<FALSE, FALSE>>
          /\ ev' = <<0, 0>>
          /\ cPc' = <<"idle", "idle">>
          /\ cTurn' = <<0, 0>>
          /\ cGen' = <<0, 0>>
          /\ cSaw' = <<FALSE, FALSE>>
          /\ rPc' = <<"none", "none">>
          /\ pos' = [t \in Seat |-> IF t \in McpSeats \/ pos[t] = 0 THEN pos[t] ELSE 1]
          /\ faults' = 0
          /\ \E in \in Inputs : claimIn' = in[1] /\ stanceIn' = in[2]
     ELSE UNCHANGED <<phase, reveals, revealWriter, tLease, tAttempts, tCalls, tOwner, tGen, tMarked, ev, gCons, rPc, pos,
                      faults, claimIn, stanceIn>>
  /\ UNCHANGED <<optIn, lensRead, acc, tStatus, startOnStored, failOnStored, posLog, posChanged, xPc, earlyPrompt, staleWrite, revealLog,
                 hold1, holdS, claimShared, stanceShared, promptClaim1, gRev, gDec>>

\* A follow-up run that planned the reveal dies before its UPDATE.
DropRevealPlan ==
  /\ rv > 0
  /\ Fault
  /\ rv' = rv - 1
  /\ UNCHANGED <<phase, optIn, lensRead, acc, gTurn, gCons, gPos, reveals, revealWriter, revealLog, gCross, gRev, gDec>>

\* The run that revealed appends the reveal log entry in its next round (effect_key reveal).
AppendRevealLog ==
  /\ revealWriter
  /\ revealLog' = IF revealLog = 0 THEN 1 ELSE revealLog
  /\ revealWriter' = FALSE
  /\ UNCHANGED <<gOpen, gTurn, gCons, gPos, rv, reveals, gCross, gRev, gDec>>

CrashRevealWriter ==
  /\ revealWriter
  /\ Fault
  /\ revealWriter' = FALSE
  /\ UNCHANGED <<phase, optIn, lensRead, acc, gTurn, gCons, gPos, rv, reveals, revealLog, gCross, gRev, gDec>>

\* fix A: plan(state).log appends every entry the stored state implies and the log lacks. Once
\* the reveal entry is in, the reveal run's own append would be ignored, so it is dropped.
RepairLogs ==
  /\ Fixed
  /\ \/ \E t \in Seat : pos[t] # 0 /\ posLog[t] = 0
     \/ reveals > 0 /\ revealLog = 0
  /\ posLog' = [t \in Seat |-> IF pos[t] # 0 /\ posLog[t] = 0 THEN 1 ELSE posLog[t]]
  /\ revealLog' = IF reveals > 0 /\ revealLog = 0 THEN 1 ELSE revealLog
  /\ revealWriter' = (revealWriter /\ revealLog' = 0)
  /\ UNCHANGED <<gOpen, gTurn, gCons, pos, posChanged, xPc, earlyPrompt, staleWrite, rv, reveals, gCross, gRev, gDec>>

\* plan(state).holds: one INSERT IGNORE INTO hold of a 'held' row for each revealed claim and
\* stance that crossing holds and that has no row yet, only once revealed_at is set.
NeedsHold(decision, row) == decision # "share" /\ row = "none"

WriteHolds ==
  /\ reveals > 0
  /\ NeedsHold(ClaimDecision, hold1) \/ NeedsHold(StanceDecision, holdS)
  /\ hold1' = IF NeedsHold(ClaimDecision, hold1) THEN "held" ELSE hold1
  /\ holdS' = IF NeedsHold(StanceDecision, holdS) THEN "held" ELSE holdS
  /\ UNCHANGED <<gOpen, gTurn, gCons, gPos, rv, reveals, revealWriter, revealLog, claimIn, stanceIn,
                 claimShared, stanceShared, promptClaim1, gRev, gDec>>

\* The owner shares a held claim or stance on the panel: a conditional update from 'held'.
\* Declining it leaves it withheld, as never sharing it does, so the model leaves decline out.
ShareClaim ==
  /\ hold1 = "held"
  /\ phase # "closed"
  /\ hold1' = "shared"
  /\ claimShared' = TRUE
  /\ UNCHANGED <<gOpen, gTurn, gCons, gPos, rv, reveals, revealWriter, revealLog, claimIn, stanceIn, holdS,
                 stanceShared, promptClaim1, gRev, gDec>>

ShareStance ==
  /\ holdS = "held"
  /\ phase # "closed"
  /\ holdS' = "shared"
  /\ stanceShared' = TRUE
  /\ UNCHANGED <<gOpen, gTurn, gCons, gPos, rv, reveals, revealWriter, revealLog, claimIn, stanceIn, hold1,
                 claimShared, promptClaim1, gRev, gDec>>

\* ---- Flow 5: review turns, asks and answers (PR-7, PR-10; not in the engine yet) ----

\* Review replies: seat 1 returns a gap and either no ask (1), an ask whose question crosses
\* (2) or an ask whose question overlaps seat 1's private excerpts (3, withheld). Seat 2
\* returns a needs-judgement gap citing seat 2's private object, which crossing holds.
Replies(s) == IF s = 1 THEN {1, 2, 3} ELSE {1}

QueueReviews ==
  /\ phase = "reviewing"
  /\ rev = <<"absent", "absent">>
  /\ rev' = <<"queued", "queued">>
  /\ UNCHANGED <<gOpen, gTurn, gCons, gPos, gReveal, revRow, gHold, asks, ans, ansTurn,
                 ansPrivate, ansOwnerShared, ansEverRefused, ansDelivered, gDec>>

\* submitReview's first statement: the parsed reply as the seat's review row (insert only).
\* The prompt carries the other seat's crossing claims: visibleSet's otherClaims (visible.ts)
\* holds seat 1's claim for seat 2 only when crosses lets it through (promptClaim1).
StoreReview(s, r) ==
  /\ rev[s] = "queued"
  /\ revRow' = [revRow EXCEPT ![s] = r]
  /\ rev' = [rev EXCEPT ![s] = "stored"]
  /\ earlyPrompt' = (earlyPrompt \/ (PromptShowsPeer("review", s) /\ ~BothSealed))
  /\ promptClaim1' = (promptClaim1 \/ (s = 2 /\ Crosses(ClaimDecision, hold1)))
  /\ UNCHANGED <<gOpen, gTurn, gCons, pos, posLog, posChanged, xPc, staleWrite, rv, reveals, revealWriter,
                 revealLog, claimIn, stanceIn, hold1, holdS, claimShared, stanceShared, gHold, asks, ans,
                 ansTurn, ansPrivate, ansOwnerShared, ansEverRefused, ansDelivered, gDec>>

\* The gap and ask rows derived from the stored review row (never from the consumer's own
\* reply), with crossing applied to each gap and ask, then the turn marked done. A crash
\* between StoreReview and DeriveReview is redelivered and derives from the same row.
DeriveReview(s) ==
  /\ rev[s] = "stored"
  /\ rev' = [rev EXCEPT ![s] = "done"]
  /\ IF s = 1
     THEN /\ asks' = IF revRow[1] \in {2, 3} THEN 1 ELSE 0
          /\ ans' = CASE revRow[1] = 2 -> "open"
                      [] revRow[1] = 3 -> "withheld"
                      [] OTHER         -> "none"
          /\ UNCHANGED gHold
     ELSE /\ gHold' = "held"
          /\ UNCHANGED <<asks, ans>>
  /\ UNCHANGED <<gOpen, gTurn, gCons, gPos, gReveal, revRow, ansTurn, ansPrivate, ansOwnerShared,
                 ansEverRefused, ansDelivered, gDec>>

\* One answer turn per ask that crosses; a withheld ask gets none.
QueueAnswer ==
  /\ phase = "reviewing"
  /\ ans = "open"
  /\ ansTurn = "absent"
  /\ ansTurn' = "queued"
  /\ UNCHANGED <<gOpen, gTurn, gCons, gPos, gReveal, rev, revRow, gHold, asks, ans, ansPrivate,
                 ansOwnerShared, ansEverRefused, ansDelivered, gDec>>

StartAnswer ==
  /\ ansTurn = "queued"
  /\ ansTurn' = "running"
  /\ UNCHANGED <<gOpen, gTurn, gCons, gPos, gReveal, rev, revRow, gHold, asks, ans, ansPrivate,
                 ansOwnerShared, ansEverRefused, ansDelivered, gDec>>

\* submitAnswer: UPDATE ask SET status = ... WHERE id AND status = 'open'; crossing then holds
\* an answer that needs a private object.
WriteAnswer(priv) ==
  /\ ansTurn = "running"
  /\ IF ans = "open"
     THEN /\ ans' = IF priv THEN "held" ELSE "public"
          /\ ansPrivate' = priv
     ELSE UNCHANGED <<ans, ansPrivate>>
  /\ UNCHANGED <<gOpen, gTurn, gCons, gPos, gReveal, rev, revRow, gHold, asks, ansTurn,
                 ansOwnerShared, ansEverRefused, ansDelivered, gDec>>

DoneAnswer ==
  /\ ansTurn = "running"
  /\ ans # "open"
  /\ ansTurn' = "done"
  /\ UNCHANGED <<gOpen, gTurn, gCons, gPos, gReveal, rev, revRow, gHold, asks, ans, ansPrivate,
                 ansOwnerShared, ansEverRefused, ansDelivered, gDec>>

ShareAnswer ==
  /\ ans = "held"
  /\ phase # "closed"
  /\ ans' = "shared"
  /\ ansOwnerShared' = TRUE
  /\ UNCHANGED <<gOpen, gTurn, gCons, gPos, gReveal, rev, revRow, gHold, asks, ansTurn, ansPrivate,
                 ansEverRefused, ansDelivered, gDec>>

DeclineAnswer ==
  /\ ans = "held"
  /\ phase # "closed"
  /\ ans' = "declined"
  /\ ansEverRefused' = TRUE
  /\ UNCHANGED <<gOpen, gTurn, gCons, gPos, gReveal, rev, revRow, gHold, asks, ansTurn, ansPrivate,
                 ansOwnerShared, ansDelivered, gDec>>

ReadAnswer ==
  /\ ans \in {"public", "shared"}
  /\ ~ansDelivered
  /\ ansDelivered' = TRUE
  /\ UNCHANGED <<gOpen, gTurn, gCons, gPos, gReveal, rev, revRow, gHold, asks, ans, ansTurn,
                 ansPrivate, ansOwnerShared, ansEverRefused, gDec>>

\* Seat 2's owner shares the held gap; the share may land while consumers resolve. A declined
\* gap stays with its raiser, as an unshared one does, so the model leaves decline out.
ShareGap ==
  /\ gHold = "held"
  /\ phase # "closed"
  /\ gHold' = "shared"
  /\ UNCHANGED <<gOpen, gTurn, gCons, gPos, gReveal, rev, revRow, asks, ans, ansTurn, ansPrivate,
                 ansOwnerShared, ansEverRefused, ansDelivered, gDec>>

\* ---- Flow 6: resolve and route (PR-8; not in the engine yet) ----

AnswersFinished == ans \in {"none", "withheld"} \/ ansTurn = "done"

\* A follow-up run plans the resolution from its snapshot: decision 1 (seat 1's gap) always,
\* decision 2 only if seat 2's held gap was shared by then.
PlanResolve(r) ==
  /\ res[r] = "none"
  /\ phase = "reviewing"
  /\ rev = <<"done", "done">>
  /\ AnswersFinished
  /\ res' = [res EXCEPT ![r] = IF gHold = "shared" THEN "insert12" ELSE "insert1"]
  /\ UNCHANGED <<gOpen, gTurn, gCons, gPos, gReveal, gRev, dStatus, dOwner, dBy, dVer, collabVer,
                 reopenDec, reopenPending, reopens, reopenedBy, reopenPrevDecider, pubTurn, page>>

\* INSERT ... SELECT ... FROM collab WHERE id AND phase = 'reviewing' (decision ids from what
\* they decide, so a repeat inserts nothing).
InsertDecisions(r) ==
  /\ res[r] \in {"insert1", "insert12"}
  /\ res' = [res EXCEPT ![r] = "move"]
  /\ IF phase = "reviewing"
     THEN dStatus' = [d \in Dec |-> IF dStatus[d] = "absent" /\ (d = 1 \/ res[r] = "insert12")
                                    THEN "open" ELSE dStatus[d]]
     ELSE UNCHANGED dStatus
  /\ UNCHANGED <<gOpen, gTurn, gCons, gPos, gReveal, gRev, dOwner, dBy, dVer, collabVer,
                 reopenDec, reopenPending, reopens, reopenedBy, reopenPrevDecider, pubTurn, page>>

\* The conditional phase change reviewing -> escalated. A run still holding a reveal plan can
\* only write a no-op from here on, so it is dropped, and the fault budget restarts.
MoveToEscalated(r) ==
  /\ res[r] = "move"
  /\ res' = [res EXCEPT ![r] = "none"]
  /\ IF phase = "reviewing"
     THEN /\ phase' = "escalated"
          /\ rv' = 0
          /\ faults' = 0
     ELSE UNCHANGED <<phase, rv, faults>>
  /\ UNCHANGED <<optIn, lensRead, acc, gTurn, gCons, gPos, reveals, revealWriter, revealLog, gCross, gRev,
                 dStatus, dOwner, dBy, dVer, collabVer, reopenDec, reopenPending, reopens, reopenedBy,
                 reopenPrevDecider, pubTurn, page>>

DropResolvePlan(r) ==
  /\ res[r] # "none"
  /\ Fault
  /\ res' = [res EXCEPT ![r] = "none"]
  /\ UNCHANGED <<phase, optIn, lensRead, acc, gTurn, gCons, gPos, gReveal, gRev, dStatus, dOwner, dBy, dVer, collabVer,
                 reopenDec, reopenPending, reopens, reopenedBy, reopenPrevDecider, pubTurn, page>>

\* ---- Flow 7: decide, record, close and reopen (PR-8, PR-12, PR-13; not in the engine yet) ----

ReassignDecision(d, s) ==
  /\ phase = "escalated"
  /\ dStatus[d] \in {"open", "reopened"}
  /\ s = dOwner[d]
  /\ dOwner' = [dOwner EXCEPT ![d] = Other(s)]
  /\ UNCHANGED <<gOpen, gTurn, gCons, gPos, gReveal, gRev, res, dStatus, dBy, dVer, collabVer,
                 reopenDec, reopenPending, reopens, reopenedBy, reopenPrevDecider, pubTurn, page>>

\* The owner decides; decided_version is the collab's version.
Decide(d, s) ==
  /\ phase = "escalated"
  /\ dStatus[d] \in {"open", "reopened"}
  /\ s = dOwner[d]
  /\ dStatus' = [dStatus EXCEPT ![d] = "decided"]
  /\ dBy' = [dBy EXCEPT ![d] = s]
  /\ dVer' = [dVer EXCEPT ![d] = collabVer]
  /\ UNCHANGED <<gOpen, gTurn, gCons, gPos, gReveal, gRev, res, dOwner, collabVer,
                 reopenDec, reopenPending, reopens, reopenedBy, reopenPrevDecider, pubTurn, page>>

\* escalated -> recording AND NOT EXISTS an undecided decision, and (fix C, per decision) the
\* reopened decision, reopen_decision_id, was decided at the collab's current version.
StartRecording ==
  /\ phase = "escalated"
  /\ \A d \in Dec : dStatus[d] \in {"absent", "decided"}
  /\ IF Fixed /\ reopenDec \in Dec THEN dVer[reopenDec] = collabVer ELSE TRUE
  /\ phase' = "recording"
  /\ UNCHANGED <<optIn, lensRead, acc, faults, gTurn, gCons, gPos, gReveal, gRev, gDec>>

\* The publish turn, its id carrying the collab version, so recording after a reopen is new.
QueuePublish ==
  /\ phase = "recording"
  /\ pubTurn = "absent"
  /\ pubTurn' = "queued"
  /\ UNCHANGED <<gOpen, gTurn, gCons, gPos, gReveal, gRev, res, dStatus, dOwner, dBy, dVer, collabVer,
                 reopenDec, reopenPending, reopens, reopenedBy, reopenPrevDecider, page>>

\* recordPublished: the page created or updated, or marked skipped without Confluence; closed.
\* A run still holding a resolution plan can only write no-ops from here on, so it is dropped.
RecordPublished ==
  /\ phase = "recording"
  /\ pubTurn = "queued"
  /\ pubTurn' = "done"
  /\ page' \in {"recorded", "skipped"}
  /\ phase' = "closed"
  /\ res' = <<"none", "none">>
  /\ UNCHANGED <<optIn, lensRead, acc, faults, gTurn, gCons, gPos, gReveal, gRev, dStatus, dOwner, dBy,
                 dVer, collabVer, reopenDec, reopenPending, reopens, reopenedBy, reopenPrevDecider>>

\* Items still held at close become 'expired'; they never cross.
ExpireHolds ==
  /\ phase = "closed"
  /\ ~NoneHeld
  /\ hold1' = IF hold1 = "held" THEN "expired" ELSE hold1
  /\ holdS' = IF holdS = "held" THEN "expired" ELSE holdS
  /\ gHold' = IF gHold = "held" THEN "expired" ELSE gHold
  /\ ans' = IF ans = "held" THEN "expired" ELSE ans
  /\ ansEverRefused' = (ansEverRefused \/ ans = "held")
  /\ UNCHANGED <<gOpen, gTurn, gCons, gPos, rv, reveals, revealWriter, revealLog, claimIn, stanceIn,
                 claimShared, stanceShared, promptClaim1, rev, revRow, asks,
                 ansTurn, ansPrivate, ansOwnerShared, ansDelivered, gDec>>

\* reopen: the participant who did not decide decision d presses I disagree. Fixed: one
\* statement moves the collab back to 'escalated', bumps its version and stores
\* reopen_decision_id; ReopenFinish then reopens that decision. The 4 Dec design (no fix C)
\* wrote the decision row first and the phase second.
ReopenStart(d, s) ==
  /\ phase = "closed"
  /\ ~reopenPending
  /\ reopens < 1
  /\ NoneHeld
  /\ dStatus[d] = "decided"
  /\ dBy[d] \in Seat
  /\ s = Other(dBy[d])
  /\ reopens' = reopens + 1
  /\ reopenPrevDecider' = dBy[d]
  /\ reopenedBy' = s
  /\ reopenDec' = d
  /\ IF Fixed
     THEN /\ phase' = "escalated"
          /\ collabVer' = collabVer + 1
          /\ pubTurn' = "absent"
          /\ UNCHANGED <<dStatus, reopenPending>>
     ELSE /\ dStatus' = [dStatus EXCEPT ![d] = "reopened"]
          /\ reopenPending' = TRUE
          /\ UNCHANGED <<phase, collabVer, pubTurn>>
  /\ UNCHANGED <<optIn, lensRead, acc, faults, gTurn, gCons, gPos, gReveal, gRev, res, dOwner, dBy, dVer, page>>

\* ensureFollowUps finishes a reopen: Fixed, the decision named by reopen_decision_id, decided
\* before the current version, is reopened to its owner.
ReopenFinish ==
  /\ reopenDec \in Dec
  /\ IF Fixed
     THEN /\ phase = "escalated"
          /\ dStatus[reopenDec] = "decided"
          /\ dVer[reopenDec] < collabVer
          /\ dStatus' = [dStatus EXCEPT ![reopenDec] = "reopened"]
          /\ dBy' = [dBy EXCEPT ![reopenDec] = 0]
          /\ UNCHANGED <<phase, reopenPending, pubTurn>>
     ELSE /\ reopenPending
          /\ phase' = "escalated"
          /\ dBy' = [dBy EXCEPT ![reopenDec] = 0]
          /\ reopenPending' = FALSE
          /\ pubTurn' = "absent"
          /\ UNCHANGED dStatus
  /\ UNCHANGED <<optIn, lensRead, acc, faults, gTurn, gCons, gPos, gReveal, gRev, res, dOwner, dVer, collabVer,
                 reopenDec, reopens, reopenedBy, reopenPrevDecider, page>>

\* End states and the wait for a person's Retry (keeps TLC from reporting them as deadlocks).
Idle ==
  /\ \/ phase \in {"declined", "withdrawn"}
     \/ phase = "closed" /\ ~reopenPending /\ NoneHeld
     \/ phase = "sealing" /\ \E t \in Seat : tStatus[t] = "failed"
  /\ UNCHANGED vars

Next ==
  \/ AcceptPress \/ AcceptMove \/ AcceptStore \/ AcceptCrash \/ DeclineInvite \/ WithdrawInvite
  \/ ApproveBrief \/ InsertPositionTurns
  \/ \E t \in Seat : Push(t) \/ LosePush(t) \/ LapseMark(t) \/ Settle(t) \/ ExpireLease(t)
  \/ \E t \in Seat : RetryPress(t) \/ RetryReset(t) \/ Repair(t)
  \/ \E i \in Consumer :
       \/ \E t \in Seat : Deliver(i, t)
       \/ Claim(i) \/ CallValid(i) \/ CallInvalid(i) \/ CallLimited(i) \/ SavePosition(i) \/ Revive(i)
       \/ AppendPositionLog(i) \/ MarkDone(i) \/ MarkDoneFirst(i) \/ AppendLogAfterDone(i)
       \/ FailAttempt(i) \/ GiveBack(i) \/ Reload(i) \/ TakeOver(i) \/ Exhaust(i) \/ Crash(i)
  \/ \E s \in McpSeats : SubmitExternal(s) \/ AppendExternalLog(s) \/ CrashExternal(s)
  \/ PlanReveal \/ RevealWrite \/ DropRevealPlan \/ AppendRevealLog \/ CrashRevealWriter \/ RepairLogs
  \/ WriteHolds \/ ShareClaim \/ ShareStance
  \/ QueueReviews \/ \E s \in Seat : DeriveReview(s) \/ \E r \in Replies(s) : StoreReview(s, r)
  \/ QueueAnswer \/ StartAnswer \/ WriteAnswer(TRUE) \/ WriteAnswer(FALSE) \/ DoneAnswer
  \/ ShareAnswer \/ DeclineAnswer \/ ReadAnswer \/ ShareGap
  \/ \E r \in Runner : PlanResolve(r) \/ InsertDecisions(r) \/ MoveToEscalated(r) \/ DropResolvePlan(r)
  \/ \E s \in Seat : ReassignDecision(1, s)
  \/ \E d \in Dec, s \in Seat : Decide(d, s) \/ ReopenStart(d, s)
  \/ StartRecording \/ QueuePublish \/ RecordPublished \/ ExpireHolds \/ ReopenFinish
  \/ Idle

\* ---- Fairness: people answer, approve and decide; the queue, the consumers, the follow-ups
\* ---- and the panel keep going; a model call returns; an mcp seat's outside client submits.
\* ---- Faults are bounded, so weak fairness suffices. Invalid output, pressing Retry, shares,
\* ---- declines, reassigns and reopens are free; a Retry once pressed runs to its end.

InviteReply == AcceptPress \/ DeclineInvite \/ WithdrawInvite
CallAny(i) == CallValid(i) \/ CallInvalid(i) \/ CallLimited(i)

Fair ==
  /\ WF_vars(InviteReply)
  /\ WF_vars(AcceptMove)
  /\ WF_vars(AcceptStore)
  /\ WF_vars(ApproveBrief)
  /\ WF_vars(InsertPositionTurns)
  /\ \A t \in Seat :
       /\ WF_vars(Push(t))
       /\ WF_vars(LapseMark(t))
       /\ WF_vars(Settle(t))
       /\ WF_vars(ExpireLease(t))
       /\ WF_vars(\E i \in Consumer : Deliver(i, t))
       /\ WF_vars(RetryReset(t))
       /\ WF_vars(Repair(t))
  /\ \A i \in Consumer :
       /\ WF_vars(Claim(i))
       /\ WF_vars(CallAny(i))
       /\ WF_vars(SavePosition(i))
       /\ WF_vars(Revive(i))
       /\ WF_vars(AppendPositionLog(i))
       /\ WF_vars(MarkDone(i))
       /\ WF_vars(MarkDoneFirst(i))
       /\ WF_vars(AppendLogAfterDone(i))
       /\ WF_vars(FailAttempt(i))
       /\ WF_vars(GiveBack(i))
       /\ WF_vars(Reload(i))
       /\ WF_vars(TakeOver(i))
       /\ WF_vars(Exhaust(i))
  /\ \A s \in McpSeats :
       /\ WF_vars(SubmitExternal(s))
       /\ WF_vars(AppendExternalLog(s))
  /\ WF_vars(PlanReveal)
  /\ WF_vars(RevealWrite)
  /\ WF_vars(AppendRevealLog)
  /\ WF_vars(RepairLogs)
  /\ WF_vars(WriteHolds)
  /\ WF_vars(QueueReviews)
  /\ \A s \in Seat :
       /\ WF_vars(\E r \in Replies(s) : StoreReview(s, r))
       /\ WF_vars(DeriveReview(s))
  /\ WF_vars(QueueAnswer)
  /\ WF_vars(StartAnswer)
  /\ WF_vars(WriteAnswer(TRUE) \/ WriteAnswer(FALSE))
  /\ WF_vars(DoneAnswer)
  /\ WF_vars(\E r \in Runner : PlanResolve(r))
  /\ \A r \in Runner :
       /\ WF_vars(InsertDecisions(r))
       /\ WF_vars(MoveToEscalated(r))
  /\ \A d \in Dec : WF_vars(\E s \in Seat : Decide(d, s))
  /\ WF_vars(StartRecording)
  /\ WF_vars(QueuePublish)
  /\ WF_vars(RecordPublished)
  /\ WF_vars(ExpireHolds)
  /\ WF_vars(ReopenFinish)

Spec == Init /\ [][Next]_vars /\ Fair

\* ---- Rules (flows/collab.md, rules 1 to 11 as revised, and the refinements added since) ----

\* 1. The positions are revealed at most once.
RevealAtMostOnce == reveals <= 1

\* 2. No agent's prompt holds the other side's position before both positions are sealed.
NoEarlyPositionInPrompt == ~earlyPrompt

\* 2. No panel shows either position to anyone before both positions are sealed.
NoPositionVisibleBeforeBothSealed == PanelShowsPositions => BothSealed

\* 3. A sealed position never changes, however often its turn is delivered.
SealedPositionImmutable == ~posChanged

\* 4. No ask exists before the reveal, and each side asks at most the cap.
AsksBoundedAfterReveal == (asks > 0 => reveals >= 1) /\ asks <= AskCap

\* 5. A held answer reaches the other side only after its owner shares it; a declined or expired one never does.
HeldAnswerGated == ansDelivered => ((~ansPrivate \/ ansOwnerShared) /\ ~ansEverRefused)

\* 6. Each effect appears in the log once, however often its event is delivered.
LogAtMostOnce == (\A t \in Seat : posLog[t] <= 1) /\ revealLog <= 1

\* 6. The log holds each sealed position's entry before the reveal (fix A's order), a turn's
\* and an outside client's alike.
RevealAfterPositionsLogged == reveals > 0 => \A t \in Seat : posLog[t] = 1
EveryEffectLogged ==
  /\ \A t \in Seat : (pos[t] # 0) ~> (posLog[t] = 1)
  /\ (reveals > 0) ~> (revealLog = 1)

\* 7. A turn calls the model at most once per attempt, and makes at most two attempts before it is marked failed (until a person presses Retry).
TurnAttemptBudget == \A t \in Seat : tAttempts[t] <= 2 /\ tCalls[t] <= 2

\* 8. A closed collab has every decision decided and its page recorded, or marked skipped without Confluence.
ClosedHasDecisionAndPage ==
  phase = "closed" =>
    /\ \A d \in Dec : dStatus[d] \in {"absent", "decided"}
    /\ dStatus[1] = "decided"
    /\ page \in {"recorded", "skipped"}

\* 9. Only the participant who did not decide can reopen a decision, and only after it was decided.
ReopenByNonDecider ==
  (reopenedBy # 0) => (reopenPrevDecider \in Seat /\ reopenedBy = Other(reopenPrevDecider))

\* 10. Nothing from the invitee's lens is read before they accept; the initiator's lens is read
\* at open, so a declined or withdrawn collab holds only the initiator's.
OptInBeforeLensRead ==
  /\ 1 \in lensRead
  /\ (2 \in lensRead => optIn)
  /\ (phase \in {"declined", "withdrawn"} => lensRead = {1})

\* 11. A collab not declined, withdrawn or stuck on a failed turn eventually closes, and no queued turn is stranded.
NoTurnFailed == \A t \in Seat : tStatus[t] # "failed"

EventuallyCloses ==
  ([]<>NoTurnFailed) => []<>(phase \in {"closed", "declined", "withdrawn"})

NoQueuedTurnStranded ==
  /\ \A t \in Seat : (tStatus[t] = "queued") ~> (tStatus[t] # "queued")
  /\ \A s \in Seat : (rev[s] = "queued") ~> (rev[s] # "queued")
  /\ (ansTurn = "queued") ~> (ansTurn # "queued")
  /\ (pubTurn = "queued") ~> (pubTurn # "queued")

\* The reveal happens: sealing ends in the reveal unless a position turn fails for good.
RevealEventually ==
  ([]<>NoTurnFailed) => ((phase = "sealing") ~> (phase \in Revealed))

\* A consumer whose lease another claim took changes nothing (lease_token fencing), and one whose
\* turn another runner claimed or failed before its call returned stores no position until it
\* revives the turn under its own lease.
StaleLeaseWritesNothing == ~staleWrite

\* A claim that cites its author's private or restricted object reaches the other seat (panel,
\* review prompt or the objects of the log's position entry) only when crossing shares it or,
\* for a private citation alone, after its owner shares it, including between the reveal and its
\* hold row; a restricted citation never crosses.
HeldClaimNeverCrosses == (PeerSeesClaim1 \/ promptClaim1 \/ PeerLogCitesClaim1) => ClaimAllowed

\* A stance that overlaps its author's private or restricted text reaches the other seat's panel
\* only as a claim would: when crossing shares it, or after its owner shares a private one.
HeldStanceNeverCrosses == PeerSeesStance1 => StanceAllowed

\* 2. The other seat's log shows no entry of a seat's sealed position before both are sealed.
NoPositionInPeerLogBeforeBothSealed == PeerLogShowsPosition1 => BothSealed

\* A turn failed with its position stored ends done, whoever is alive: under READ COMMITTED the
\* insert's guard and the guard of a write that fails the turn each read the row the other
\* writes without a lock, so both can commit, and Repair then completes the turn.
RepairedEventually == \A t \in Seat : (tStatus[t] = "failed" /\ pos[t] # 0) ~> (tStatus[t] = "done")

\* No Retry spends a start on a turn whose position was stored when it read the turn, at its
\* load or at its reset's guard: such a Retry goes to Repair, and its reset gives the start back.
NoStartOnStoredResult == ~startOnStored

\* No failAttempt or exhaust fails or requeues a turn whose position its own guard read stored:
\* NoFailAfterResultStored as far as READ COMMITTED lets it hold.
NoFailOnSeenResult == ~failOnStored

\* A turn is done only with its position stored and logged first (fix A's order), the
\* repaired turn included.
DoneAfterLogged == \A t \in Seat : tStatus[t] = "done" => (pos[t] # 0 /\ posLog[t] = 1)

\* An mcp seat's position is only ever the one its outside client submitted: no worker
\* writes it, so it is never overwritten in the worker.
McpPositionFromClient == \A t \in McpSeats : pos[t] \in {0, 3}

\* No collab records or closes with an open decision (decisions inserted only while reviewing,
\* recording only when none is undecided).
NoOpenDecisionWhileRecording ==
  phase \in {"recording", "closed"} => \A d \in Dec : dStatus[d] \in {"absent", "decided"}

\* A seat's gaps and asks come from its one stored review row; a withheld ask gets no answer turn.
AsksFromStoredReview ==
  /\ rev[1] = "done" => (asks = 1 <=> revRow[1] \in {2, 3})
  /\ ansTurn # "absent" => revRow[1] = 2

=============================================================================
