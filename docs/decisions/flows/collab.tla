------------------------------- MODULE collab -------------------------------
EXTENDS Naturals, FiniteSets, TLC

CONSTANT Fixed

VARIABLES
  phase, optIn, collabVer, lensRead,
  lens, pos, firstPos, pos2,
  tStatus, tPush, tLease, tAttempts, tCalls, tGen, tOwner, cPc, cGen, cCalled, calledTwice,
  reveals, earlyPrompt, pos1Log, revealWriter, revealLog,
  rev, asks, ansTurn, ans, ansPrivate, ansOwnerShared, ansEverRefused, ansDelivered,
  decOwner, decStatus, decidedBy, decVer, reopenPending, reopens, reopenedBy, reopenPrevDecider,
  pubTurn, pageRecorded

gPhase == <<phase, optIn, collabVer, lensRead, lens>>
gPos   == <<pos, firstPos, pos2>>
gTurn  == <<tStatus, tPush, tLease, tAttempts, tCalls, tGen, tOwner, cPc, cGen, cCalled, calledTwice>>
gLog   == <<reveals, earlyPrompt, pos1Log, revealWriter, revealLog>>
gRev   == <<rev, asks, ansTurn, ans, ansPrivate, ansOwnerShared, ansEverRefused, ansDelivered>>
gDec   == <<decOwner, decStatus, decidedBy, decVer, reopenPending, reopens, reopenedBy, reopenPrevDecider, pubTurn, pageRecorded>>

vars == <<
  phase, optIn, collabVer, lensRead,
  lens, pos, firstPos, pos2,
  tStatus, tPush, tLease, tAttempts, tCalls, tGen, tOwner, cPc, cGen, cCalled, calledTwice,
  reveals, earlyPrompt, pos1Log, revealWriter, revealLog,
  rev, asks, ansTurn, ans, ansPrivate, ansOwnerShared, ansEverRefused, ansDelivered,
  decOwner, decStatus, decidedBy, decVer, reopenPending, reopens, reopenedBy, reopenPrevDecider,
  pubTurn, pageRecorded
>>

Seat == {1, 2}
Other(s) == 3 - s
AskCap == 1
Inc3(n) == IF n < 3 THEN n + 1 ELSE 3

Init ==
  /\ phase \in {"invited", "opened"}
  /\ optIn = (phase = "opened")
  /\ collabVer = 0
  /\ lensRead = {}
  /\ lens = <<"absent", "absent">>
  /\ pos = <<0, 0>>
  /\ firstPos = <<0, 0>>
  /\ pos2 = "absent"
  /\ tStatus = "absent"
  /\ tPush = "pending"
  /\ tLease = FALSE
  /\ tAttempts = 0
  /\ tCalls = 0
  /\ tGen = 0
  /\ tOwner = 0
  /\ cPc = <<"idle", "idle">>
  /\ cGen = <<0, 0>>
  /\ cCalled = <<FALSE, FALSE>>
  /\ calledTwice = FALSE
  /\ reveals = 0
  /\ earlyPrompt = FALSE
  /\ pos1Log = 0
  /\ revealWriter = FALSE
  /\ revealLog = 0
  /\ rev = <<"absent", "absent">>
  /\ asks = <<0, 0>>
  /\ ansTurn = "absent"
  /\ ans = "none"
  /\ ansPrivate = FALSE
  /\ ansOwnerShared = FALSE
  /\ ansEverRefused = FALSE
  /\ ansDelivered = FALSE
  /\ decOwner = 1
  /\ decStatus = "none"
  /\ decidedBy = 0
  /\ decVer = 0
  /\ reopenPending = FALSE
  /\ reopens = 0
  /\ reopenedBy = 0
  /\ reopenPrevDecider = 0
  /\ pubTurn = "absent"
  /\ pageRecorded = FALSE

\* ---- Phase 1: Invitation & Opt-in (Flow 2) ----

AcceptInvite ==
  /\ phase = "invited"
  /\ phase' = "opened"
  /\ optIn' = TRUE
  /\ UNCHANGED <<collabVer, lensRead, lens, gPos, gTurn, gLog, gRev, gDec>>

DeclineInvite ==
  /\ phase = "invited"
  /\ phase' = "declined"
  /\ UNCHANGED <<optIn, collabVer, lensRead, lens, gPos, gTurn, gLog, gRev, gDec>>

WithdrawInvite ==
  /\ phase = "invited"
  /\ phase' = "withdrawn"
  /\ UNCHANGED <<optIn, collabVer, lensRead, lens, gPos, gTurn, gLog, gRev, gDec>>

\* ---- Phase 2: Lenses & Brief (Flows 2 & 3) ----

QueueLens(s) ==
  /\ phase = "opened"
  /\ lens[s] = "absent"
  /\ lens' = [lens EXCEPT ![s] = "queued"]
  /\ UNCHANGED <<phase, optIn, collabVer, lensRead, gPos, gTurn, gLog, gRev, gDec>>

RecordLens(s) ==
  /\ lens[s] = "queued"
  /\ lens' = [lens EXCEPT ![s] = "done"]
  /\ lensRead' = lensRead \cup {s}
  /\ UNCHANGED <<phase, optIn, collabVer, gPos, gTurn, gLog, gRev, gDec>>

BriefReady ==
  /\ phase = "opened"
  /\ lens = <<"done", "done">>
  /\ phase' = "briefing"
  /\ UNCHANGED <<optIn, collabVer, lensRead, lens, gPos, gTurn, gLog, gRev, gDec>>

ApproveBrief ==
  /\ phase = "briefing"
  /\ phase' = "sealing"
  /\ UNCHANGED <<optIn, collabVer, lensRead, lens, gPos, gTurn, gLog, gRev, gDec>>

\* ---- Phase 3: Sealed Round, Outbox, 2-Consumer Delivery & Reveal (Flows 4 & 9) ----

OwnsLease(i) == tStatus = "running" /\ tOwner = i /\ cGen[i] = tGen

QueuePos1 ==
  /\ phase = "sealing"
  /\ tStatus = "absent"
  /\ tStatus' = "queued"
  /\ tPush' = "pending"
  /\ UNCHANGED <<gPhase, gPos, tLease, tAttempts, tCalls, tGen, tOwner, cPc, cGen, cCalled, calledTwice, gLog, gRev, gDec>>

PushPos1 ==
  /\ tStatus \in {"queued", "running"}
  /\ tPush = "pending"
  /\ tPush' = "sent"
  /\ UNCHANGED <<gPhase, gPos, tStatus, tLease, tAttempts, tCalls, tGen, tOwner, cPc, cGen, cCalled, calledTwice, gLog, gRev, gDec>>

LosePushPos1 ==
  /\ tStatus \in {"queued", "running"}
  /\ tPush = "pending"
  /\ tPush' = "lost"
  /\ UNCHANGED <<gPhase, gPos, tStatus, tLease, tAttempts, tCalls, tGen, tOwner, cPc, cGen, cCalled, calledTwice, gLog, gRev, gDec>>

PanelRequeuePos1 ==
  /\ (tStatus = "queued" \/ (tStatus = "running" /\ ~tLease))
  /\ tPush = "lost"
  /\ tPush' = "sent"
  /\ UNCHANGED <<gPhase, gPos, tStatus, tLease, tAttempts, tCalls, tGen, tOwner, cPc, cGen, cCalled, calledTwice, gLog, gRev, gDec>>

LoadTurn(i) ==
  /\ tPush = "sent"
  /\ cPc[i] = "idle"
  /\ \/ tStatus \in {"queued", "running"}
     \/ (tStatus = "done" /\ (phase = "sealing" \/ (pos[1] # 0 /\ pos1Log = 0)))
  /\ cPc' = [cPc EXCEPT ![i] = IF tStatus = "done" THEN "follow" ELSE "loaded"]
  /\ cGen' = [cGen EXCEPT ![i] = 0]
  /\ cCalled' = [cCalled EXCEPT ![i] = FALSE]
  /\ UNCHANGED <<gPhase, gPos, tStatus, tPush, tLease, tAttempts, tCalls, tGen, tOwner, calledTwice, gLog, gRev, gDec>>

ClaimTurn(i) ==
  /\ cPc[i] = "loaded"
  /\ (tStatus = "queued" \/ (tStatus = "running" /\ ~tLease))
  /\ (~Fixed \/ tAttempts < 2)
  /\ tStatus' = "running"
  /\ tPush' = "sent"
  /\ tLease' = TRUE
  /\ tAttempts' = Inc3(tAttempts)
  /\ tOwner' = i
  /\ cGen' = [cGen EXCEPT ![i] = tGen]
  /\ cCalled' = [cCalled EXCEPT ![i] = FALSE]
  /\ cPc' = [cPc EXCEPT ![i] = "claimed"]
  /\ UNCHANGED <<gPhase, gPos, tCalls, tGen, calledTwice, gLog, gRev, gDec>>

WaitLease(i) ==
  /\ cPc[i] = "loaded"
  /\ ( (tStatus = "running" /\ tLease) \/ tStatus \in {"done", "failed"} )
  /\ cPc' = [cPc EXCEPT ![i] = IF tStatus = "done" THEN "follow" ELSE "idle"]
  /\ cGen' = [cGen EXCEPT ![i] = 0]
  /\ cCalled' = [cCalled EXCEPT ![i] = FALSE]
  /\ UNCHANGED <<gPhase, gPos, tStatus, tPush, tLease, tAttempts, tCalls, tGen, tOwner, calledTwice, gLog, gRev, gDec>>

ExpireLease ==
  /\ tStatus = "running"
  /\ tLease
  /\ tLease' = FALSE
  /\ UNCHANGED <<gPhase, gPos, tStatus, tPush, tAttempts, tCalls, tGen, tOwner, cPc, cGen, cCalled, calledTwice, gLog, gRev, gDec>>

ExhaustTurn ==
  /\ Fixed
  /\ tStatus = "running"
  /\ ~tLease
  /\ tAttempts >= 2
  /\ tStatus' = "failed"
  /\ tOwner' = 0
  /\ UNCHANGED <<gPhase, gPos, tPush, tLease, tAttempts, tCalls, tGen, cPc, cGen, cCalled, calledTwice, gLog, gRev, gDec>>

ModelCallValid(i) ==
  /\ cPc[i] = "claimed"
  /\ calledTwice' = calledTwice \/ cCalled[i]
  /\ cCalled' = [cCalled EXCEPT ![i] = TRUE]
  /\ cPc' = [cPc EXCEPT ![i] = "valid"]
  /\ tCalls' = IF cGen[i] = tGen THEN Inc3(tCalls) ELSE tCalls
  /\ UNCHANGED <<gPhase, gPos, tStatus, tPush, tLease, tAttempts, tGen, tOwner, cGen, gLog, gRev, gDec>>

ModelCallInvalid(i) ==
  /\ cPc[i] = "claimed"
  /\ calledTwice' = calledTwice \/ cCalled[i]
  /\ cCalled' = [cCalled EXCEPT ![i] = TRUE]
  /\ cPc' = [cPc EXCEPT ![i] = "invalid"]
  /\ tCalls' = IF cGen[i] = tGen THEN Inc3(tCalls) ELSE tCalls
  /\ UNCHANGED <<gPhase, gPos, tStatus, tPush, tLease, tAttempts, tGen, tOwner, cGen, gLog, gRev, gDec>>

\* SQL INSERT IGNORE INTO position (collab_id, seat, ...) — consumer i writes payload i
SavePos1(i) ==
  /\ cPc[i] = "valid"
  /\ pos' = [pos EXCEPT ![1] = IF @ = 0 THEN i ELSE @]
  /\ firstPos' = [firstPos EXCEPT ![1] = IF @ = 0 THEN i ELSE @]
  /\ cPc' = [cPc EXCEPT ![i] = "saved"]
  /\ UNCHANGED <<gPhase, pos2, tStatus, tPush, tLease, tAttempts, tCalls, tGen, tOwner, cGen, cCalled, calledTwice, gLog, gRev, gDec>>

MarkDoneUnfixed(i) ==
  /\ ~Fixed
  /\ cPc[i] = "saved"
  /\ tStatus' = "done"
  /\ tPush' = "sent"
  /\ tLease' = FALSE
  /\ tOwner' = 0
  /\ cPc' = [cPc EXCEPT ![i] = "marked"]
  /\ UNCHANGED <<gPhase, gPos, tAttempts, tCalls, tGen, cGen, cCalled, calledTwice, gLog, gRev, gDec>>

AppendPosLogUnfixed(i) ==
  /\ ~Fixed
  /\ cPc[i] = "marked"
  /\ pos1Log' = IF pos1Log = 0 THEN 1 ELSE pos1Log
  /\ cPc' = [cPc EXCEPT ![i] = "follow"]
  /\ cGen' = [cGen EXCEPT ![i] = 0]
  /\ cCalled' = [cCalled EXCEPT ![i] = FALSE]
  /\ UNCHANGED <<gPhase, gPos, tStatus, tPush, tLease, tAttempts, tCalls, tGen, tOwner, calledTwice,
       reveals, earlyPrompt, revealWriter, revealLog, gRev, gDec>>

AppendPosLogFixed(i) ==
  /\ Fixed
  /\ cPc[i] = "saved"
  /\ pos1Log' = IF pos1Log = 0 THEN 1 ELSE pos1Log
  /\ cPc' = [cPc EXCEPT ![i] = IF OwnsLease(i) THEN "logged" ELSE "idle"]
  /\ cGen' = [cGen EXCEPT ![i] = IF OwnsLease(i) THEN @ ELSE 0]
  /\ cCalled' = [cCalled EXCEPT ![i] = IF OwnsLease(i) THEN @ ELSE FALSE]
  /\ UNCHANGED <<gPhase, gPos, tStatus, tPush, tLease, tAttempts, tCalls, tGen, tOwner, calledTwice,
       reveals, earlyPrompt, revealWriter, revealLog, gRev, gDec>>

MarkDoneFixed(i) ==
  /\ Fixed
  /\ cPc[i] = "logged"
  /\ IF OwnsLease(i)
     THEN /\ tStatus' = "done"
          /\ tPush' = "sent"
          /\ tLease' = FALSE
          /\ tOwner' = 0
          /\ cPc' = [cPc EXCEPT ![i] = "follow"]
          /\ cGen' = [cGen EXCEPT ![i] = 0]
          /\ cCalled' = [cCalled EXCEPT ![i] = FALSE]
     ELSE /\ UNCHANGED <<tStatus, tPush, tLease, tOwner>>
          /\ cPc' = [cPc EXCEPT ![i] = "idle"]
          /\ cGen' = [cGen EXCEPT ![i] = 0]
          /\ cCalled' = [cCalled EXCEPT ![i] = FALSE]
  /\ UNCHANGED <<gPhase, gPos, tAttempts, tCalls, tGen, calledTwice, gLog, gRev, gDec>>

FailAttempt(i) ==
  /\ cPc[i] = "invalid"
  /\ IF (~Fixed /\ tStatus \notin {"done", "failed"}) \/ (Fixed /\ OwnsLease(i))
     THEN /\ tStatus' = IF tAttempts >= 2 THEN "failed" ELSE "queued"
          /\ tLease' = FALSE
          /\ tOwner' = 0
          /\ tPush' = IF tAttempts >= 2 THEN "sent" ELSE "pending"
     ELSE UNCHANGED <<tStatus, tLease, tOwner, tPush>>
  /\ cPc' = [cPc EXCEPT ![i] = "idle"]
  /\ cGen' = [cGen EXCEPT ![i] = 0]
  /\ cCalled' = [cCalled EXCEPT ![i] = FALSE]
  /\ UNCHANGED <<gPhase, gPos, tAttempts, tCalls, tGen, calledTwice, gLog, gRev, gDec>>

\* Consumer can crash at any step after claiming the turn (before call, after call, after save, after mark done)
CrashConsumer(i) ==
  /\ cPc[i] \in {"claimed", "valid", "invalid", "saved", "marked", "logged"}
  /\ cPc' = [cPc EXCEPT ![i] = "idle"]
  /\ cGen' = [cGen EXCEPT ![i] = 0]
  /\ cCalled' = [cCalled EXCEPT ![i] = FALSE]
  /\ UNCHANGED <<gPhase, gPos, tStatus, tPush, tLease, tAttempts, tCalls, tGen, tOwner, calledTwice, gLog, gRev, gDec>>

FinishFollowUp(i) ==
  /\ cPc[i] = "follow"
  /\ cPc' = [cPc EXCEPT ![i] = "idle"]
  /\ cGen' = [cGen EXCEPT ![i] = 0]
  /\ cCalled' = [cCalled EXCEPT ![i] = FALSE]
  /\ pos1Log' = IF Fixed /\ pos[1] # 0 /\ pos1Log = 0 THEN 1 ELSE pos1Log
  /\ revealLog' = IF Fixed /\ reveals > 0 /\ revealLog = 0 THEN 1 ELSE revealLog
  /\ UNCHANGED <<gPhase, gPos, tStatus, tPush, tLease, tAttempts, tCalls, tGen, tOwner, calledTwice,
       reveals, earlyPrompt, revealWriter, gRev, gDec>>

RetryTurn ==
  /\ tStatus = "failed"
  /\ tGen < 1
  /\ tStatus' = "queued"
  /\ tAttempts' = 0
  /\ tCalls' = 0
  /\ tLease' = FALSE
  /\ tOwner' = 0
  /\ tPush' = "pending"
  /\ tGen' = tGen + 1
  /\ UNCHANGED <<gPhase, gPos, cPc, cGen, cCalled, calledTwice, gLog, gRev, gDec>>

QueuePos2 ==
  /\ phase = "sealing"
  /\ pos2 = "absent"
  /\ pos2' = "queued"
  /\ UNCHANGED <<gPhase, pos, firstPos, gTurn, gLog, gRev, gDec>>

SavePos2 ==
  /\ pos2 = "queued"
  /\ pos' = [pos EXCEPT ![2] = IF @ = 0 THEN 1 ELSE @]
  /\ firstPos' = [firstPos EXCEPT ![2] = IF @ = 0 THEN 1 ELSE @]
  /\ pos2' = "done"
  /\ UNCHANGED <<gPhase, gTurn, gLog, gRev, gDec>>

\* Conditional SQL UPDATE collab SET phase = 'reviewing' WHERE id = ? AND phase = 'sealing'
Reveal ==
  /\ phase = "sealing"
  /\ pos[1] # 0 /\ pos[2] # 0
  /\ tStatus = "done" /\ pos2 = "done"
  /\ \A i \in Seat : cPc[i] \in {"idle", "follow"}
  /\ phase' = "reviewing"
  /\ reveals' = IF reveals < 2 THEN reveals + 1 ELSE 2
  /\ revealWriter' = TRUE
  /\ cPc' = <<"idle", "idle">>
  /\ cGen' = <<0, 0>>
  /\ cCalled' = <<FALSE, FALSE>>
  /\ tPush' = "sent"
  /\ tAttempts' = 0
  /\ tCalls' = 0
  /\ tGen' = 0
  /\ tOwner' = 0
  /\ UNCHANGED <<optIn, collabVer, lensRead, lens, gPos, tStatus, tLease, calledTwice,
       earlyPrompt, pos1Log, revealLog, gRev, gDec>>

AppendRevealLog ==
  /\ revealWriter
  /\ revealLog' = IF revealLog = 0 THEN 1 ELSE revealLog
  /\ revealWriter' = FALSE
  /\ UNCHANGED <<gPhase, gPos, gTurn, reveals, earlyPrompt, pos1Log, gRev, gDec>>

CrashRevealWriter ==
  /\ revealWriter
  /\ revealWriter' = FALSE
  /\ UNCHANGED <<gPhase, gPos, gTurn, reveals, earlyPrompt, pos1Log, revealLog, gRev, gDec>>

RepairLogs ==
  /\ Fixed
  /\ ((pos[1] # 0 /\ pos1Log = 0) \/ (reveals > 0 /\ revealLog = 0))
  /\ pos1Log' = IF pos[1] # 0 /\ pos1Log = 0 THEN 1 ELSE pos1Log
  /\ revealLog' = IF reveals > 0 /\ revealLog = 0 THEN 1 ELSE revealLog
  /\ UNCHANGED <<gPhase, gPos, gTurn, reveals, earlyPrompt, revealWriter, gRev, gDec>>

\* ---- Phase 4: Cross-Review, Asks & Held Answers (Flows 5 & 6) ----

QueueReview(s) ==
  /\ phase = "reviewing"
  /\ rev[s] = "absent"
  /\ rev' = [rev EXCEPT ![s] = "queued"]
  /\ UNCHANGED <<gPhase, gPos, gTurn, gLog, asks, ansTurn, ans, ansPrivate, ansOwnerShared, ansEverRefused, ansDelivered, gDec>>

\* Review prompt reads the peer's sealed position; may raise an ask (capped at AskCap)
FinishReview(s, askFlag) ==
  /\ rev[s] = "queued"
  /\ earlyPrompt' = earlyPrompt \/ (pos[1] = 0 \/ pos[2] = 0)
  /\ asks' = [asks EXCEPT ![s] = IF askFlag /\ @ < AskCap THEN @ + 1 ELSE @]
  /\ ans' = IF s = 1 /\ askFlag /\ ans = "none" THEN "open" ELSE ans
  /\ rev' = [rev EXCEPT ![s] = "done"]
  /\ UNCHANGED <<gPhase, gPos, gTurn, reveals, pos1Log, revealWriter, revealLog,
       ansTurn, ansPrivate, ansOwnerShared, ansEverRefused, ansDelivered, gDec>>

QueueAnswer ==
  /\ phase = "reviewing"
  /\ asks[1] > 0
  /\ ansTurn = "absent"
  /\ ansTurn' = "queued"
  /\ UNCHANGED <<gPhase, gPos, gTurn, gLog, rev, asks, ans, ansPrivate, ansOwnerShared, ansEverRefused, ansDelivered, gDec>>

StartAnswer ==
  /\ ansTurn = "queued"
  /\ ansTurn' = "running"
  /\ UNCHANGED <<gPhase, gPos, gTurn, gLog, rev, asks, ans, ansPrivate, ansOwnerShared, ansEverRefused, ansDelivered, gDec>>

\* Conditional SQL UPDATE ask SET status = ... WHERE id = ? AND status = 'open'
WriteAnswer(priv) ==
  /\ ansTurn = "running"
  /\ IF ans = "open"
     THEN /\ ans' = IF priv THEN "held" ELSE "public"
          /\ ansPrivate' = priv
     ELSE UNCHANGED <<ans, ansPrivate>>
  /\ UNCHANGED <<gPhase, gPos, gTurn, gLog, rev, asks, ansTurn, ansOwnerShared, ansEverRefused, ansDelivered, gDec>>

DoneAnswer ==
  /\ ansTurn = "running"
  /\ ans # "open"
  /\ ansTurn' = "done"
  /\ UNCHANGED <<gPhase, gPos, gTurn, gLog, rev, asks, ans, ansPrivate, ansOwnerShared, ansEverRefused, ansDelivered, gDec>>

ShareAnswer ==
  /\ ans = "held"
  /\ phase # "closed"
  /\ ans' = "shared"
  /\ ansOwnerShared' = TRUE
  /\ UNCHANGED <<gPhase, gPos, gTurn, gLog, rev, asks, ansTurn, ansPrivate, ansEverRefused, ansDelivered, gDec>>

DeclineAnswer ==
  /\ ans = "held"
  /\ phase # "closed"
  /\ ans' = "declined"
  /\ ansEverRefused' = TRUE
  /\ UNCHANGED <<gPhase, gPos, gTurn, gLog, rev, asks, ansTurn, ansPrivate, ansOwnerShared, ansDelivered, gDec>>

ReadAnswer ==
  /\ ans \in {"public", "shared"}
  /\ ~ansDelivered
  /\ ansDelivered' = TRUE
  /\ UNCHANGED <<gPhase, gPos, gTurn, gLog, rev, asks, ansTurn, ans, ansPrivate, ansOwnerShared, ansEverRefused, gDec>>

Escalate ==
  /\ phase = "reviewing"
  /\ rev = <<"done", "done">>
  /\ (asks[1] = 0 \/ ansTurn = "done")
  /\ phase' = "escalated"
  /\ decStatus' = "open"
  /\ UNCHANGED <<optIn, collabVer, lensRead, lens, gPos, gTurn, gLog, gRev,
       decOwner, decidedBy, decVer, reopenPending, reopens, reopenedBy, reopenPrevDecider, pubTurn, pageRecorded>>

\* ---- Phase 5: Decide, Record, Close & Reopen (Flow 7) ----

ReassignDecision(s) ==
  /\ phase = "escalated"
  /\ decStatus \in {"open", "reopened"}
  /\ s = decOwner
  /\ decOwner' = Other(s)
  /\ UNCHANGED <<gPhase, gPos, gTurn, gLog, gRev,
       decStatus, decidedBy, decVer, reopenPending, reopens, reopenedBy, reopenPrevDecider, pubTurn, pageRecorded>>

Decide(s) ==
  /\ phase = "escalated"
  /\ decStatus \in {"open", "reopened"}
  /\ s = decOwner
  /\ decStatus' = "decided"
  /\ decidedBy' = s
  /\ decVer' = collabVer
  /\ UNCHANGED <<gPhase, gPos, gTurn, gLog, gRev,
       decOwner, reopenPending, reopens, reopenedBy, reopenPrevDecider, pubTurn, pageRecorded>>

StartRecording ==
  /\ phase = "escalated"
  /\ decStatus = "decided"
  /\ (~Fixed \/ decVer = collabVer)
  /\ phase' = "recording"
  /\ UNCHANGED <<optIn, collabVer, lensRead, lens, gPos, gTurn, gLog, gRev, gDec>>

QueuePublish ==
  /\ phase = "recording"
  /\ pubTurn = "absent"
  /\ pubTurn' = "queued"
  /\ UNCHANGED <<gPhase, gPos, gTurn, gLog, gRev,
       decOwner, decStatus, decidedBy, decVer, reopenPending, reopens, reopenedBy, reopenPrevDecider, pageRecorded>>

RecordPublished ==
  /\ phase = "recording"
  /\ pubTurn = "queued"
  /\ pubTurn' = "done"
  /\ pageRecorded' = TRUE
  /\ phase' = "closed"
  /\ UNCHANGED <<optIn, collabVer, lensRead, lens, gPos, gTurn, gLog, gRev,
       decOwner, decStatus, decidedBy, decVer, reopenPending, reopens, reopenedBy, reopenPrevDecider>>

ExpireHeldAnswer ==
  /\ phase = "closed"
  /\ ans = "held"
  /\ ans' = "expired"
  /\ ansEverRefused' = TRUE
  /\ UNCHANGED <<gPhase, gPos, gTurn, gLog, rev, asks, ansTurn, ansPrivate, ansOwnerShared, ansDelivered, gDec>>

\* Two-statement reopen in Forge SQL (no multi-statement transactions):
\* Unfixed: updates decision row first (architecture.md write-row-then-update-phase), leaving
\* phase="closed" with decStatus="reopened" before the second statement updates collab.phase.
\* Fixed: updates collab.phase="escalated" & collab.version first; ensureFollowUps sees
\* decVer < collabVer and finishes updating decision.status="reopened" without advancing.
ReopenStart(s) ==
  /\ phase = "closed"
  /\ ~reopenPending
  /\ reopens < 1
  /\ decStatus = "decided"
  /\ decidedBy \in Seat
  /\ s = Other(decidedBy)
  /\ ans # "held"
  /\ reopens' = reopens + 1
  /\ reopenPrevDecider' = decidedBy
  /\ reopenedBy' = s
  /\ IF Fixed
     THEN /\ phase' = "escalated"
          /\ collabVer' = 1
          /\ pubTurn' = "absent"
          /\ UNCHANGED <<decStatus, reopenPending>>
     ELSE /\ decStatus' = "reopened"
          /\ reopenPending' = TRUE
          /\ UNCHANGED <<phase, collabVer, pubTurn>>
  /\ UNCHANGED <<optIn, lensRead, lens, gPos, gTurn, gLog, gRev,
       decOwner, decidedBy, decVer, pageRecorded>>

ReopenFinish ==
  /\ IF Fixed
     THEN /\ phase = "escalated"
          /\ decStatus = "decided"
          /\ decVer < collabVer
          /\ decStatus' = "reopened"
          /\ decidedBy' = 0
          /\ UNCHANGED <<phase, reopenPending, pubTurn>>
     ELSE /\ reopenPending
          /\ phase' = "escalated"
          /\ decidedBy' = 0
          /\ reopenPending' = FALSE
          /\ pubTurn' = "absent"
          /\ UNCHANGED decStatus
  /\ UNCHANGED <<optIn, collabVer, lensRead, lens, gPos, gTurn, gLog, gRev,
       decOwner, decVer, reopens, reopenedBy, reopenPrevDecider, pageRecorded>>

\* Valid terminal / waiting-on-human-Retry states (prevents spurious deadlock on end states)
Idle ==
  /\ \/ phase \in {"declined", "withdrawn"}
     \/ (phase = "closed" /\ ~reopenPending /\ ans # "held")
     \/ (phase = "sealing" /\ tStatus = "failed")
  /\ UNCHANGED vars

Next ==
  \/ AcceptInvite \/ DeclineInvite \/ WithdrawInvite
  \/ \E s \in Seat : QueueLens(s) \/ RecordLens(s)
  \/ BriefReady \/ ApproveBrief
  \/ QueuePos1 \/ PushPos1 \/ LosePushPos1 \/ PanelRequeuePos1
  \/ \E i \in Seat : LoadTurn(i) \/ ClaimTurn(i) \/ WaitLease(i)
                     \/ ModelCallValid(i) \/ ModelCallInvalid(i) \/ SavePos1(i)
                     \/ MarkDoneUnfixed(i) \/ AppendPosLogUnfixed(i)
                     \/ AppendPosLogFixed(i) \/ MarkDoneFixed(i)
                     \/ FailAttempt(i) \/ CrashConsumer(i) \/ FinishFollowUp(i)
  \/ ExpireLease \/ ExhaustTurn \/ RetryTurn
  \/ QueuePos2 \/ SavePos2
  \/ Reveal \/ AppendRevealLog \/ CrashRevealWriter \/ RepairLogs
  \/ \E s \in Seat : QueueReview(s) \/ FinishReview(s, TRUE) \/ FinishReview(s, FALSE)
  \/ QueueAnswer \/ StartAnswer \/ WriteAnswer(TRUE) \/ WriteAnswer(FALSE) \/ DoneAnswer
  \/ ShareAnswer \/ DeclineAnswer \/ ReadAnswer \/ Escalate
  \/ \E s \in Seat : ReassignDecision(s) \/ Decide(s) \/ ReopenStart(s)
  \/ StartRecording \/ QueuePublish \/ RecordPublished
  \/ ExpireHeldAnswer \/ ReopenFinish
  \/ Idle

\* ---- Fairness (deliveries, people's actions, valid model answers) ----

InviteReply     == AcceptInvite \/ DeclineInvite \/ WithdrawInvite
HumanDecide     == \E s \in Seat : Decide(s)
LoadAny         == \E i \in Seat : LoadTurn(i)
ClaimAny        == \E i \in Seat : ClaimTurn(i)
CallValidAny    == \E i \in Seat : ModelCallValid(i)
SavePosAny      == \E i \in Seat : SavePos1(i)
MarkDoneAny     == \E i \in Seat : MarkDoneUnfixed(i) \/ MarkDoneFixed(i)
AppendPosLogAny == \E i \in Seat : AppendPosLogUnfixed(i) \/ AppendPosLogFixed(i)
FailAttemptAny  == \E i \in Seat : FailAttempt(i)
WaitLeaseAny    == \E i \in Seat : WaitLease(i)
FinishFollowAny == \E i \in Seat : FinishFollowUp(i)
ProgressFlow    ==
  \/ \E s \in Seat : QueueLens(s) \/ RecordLens(s)
                     \/ QueueReview(s) \/ FinishReview(s, FALSE) \/ FinishReview(s, TRUE)
  \/ BriefReady \/ QueuePos1 \/ QueuePos2 \/ SavePos2 \/ Reveal
  \/ QueueAnswer \/ StartAnswer \/ WriteAnswer(FALSE) \/ WriteAnswer(TRUE) \/ DoneAnswer
  \/ Escalate \/ StartRecording \/ QueuePublish \/ RecordPublished
  \/ ExpireHeldAnswer \/ ReopenFinish

Fair ==
  /\ WF_vars(InviteReply)
  /\ WF_vars(ApproveBrief)
  /\ WF_vars(HumanDecide)
  /\ WF_vars(PushPos1)
  /\ WF_vars(PanelRequeuePos1)
  /\ WF_vars(LoadAny)
  /\ WF_vars(ClaimAny)
  /\ SF_vars(CallValidAny)
  /\ SF_vars(SavePosAny)
  /\ SF_vars(MarkDoneAny)
  /\ WF_vars(AppendPosLogAny)
  /\ WF_vars(FailAttemptAny)
  /\ WF_vars(WaitLeaseAny)
  /\ WF_vars(FinishFollowAny)
  /\ WF_vars(ExpireLease)
  /\ WF_vars(ExhaustTurn)
  /\ WF_vars(AppendRevealLog)
  /\ WF_vars(RepairLogs)
  /\ WF_vars(ProgressFlow)

Spec == Init /\ [][Next]_vars /\ Fair

\* ---- Rules (1 to 11) ----

\* 1. The positions are revealed at most once.
RevealAtMostOnce == reveals <= 1

\* 2. No agent's prompt holds the other side's position before both positions are sealed.
NoEarlyPositionInPrompt == ~earlyPrompt

\* 3. A sealed position never changes, however often its turn is delivered.
SealedPositionImmutable == \A s \in Seat : firstPos[s] # 0 => pos[s] = firstPos[s]

\* 4. No ask exists before the reveal, and each side asks at most the cap.
AsksBoundedAfterReveal ==
  /\ (asks[1] > 0 \/ asks[2] > 0) => reveals >= 1
  /\ asks[1] <= AskCap /\ asks[2] <= AskCap

\* 5. A held answer reaches the other side only after its owner shares it; a declined or expired one never does.
HeldAnswerGated ==
  ansDelivered => ((~ansPrivate \/ ansOwnerShared) /\ ~ansEverRefused)

\* 6. Each effect appears in the log once, however often its event is delivered.
LogAtMostOnce == pos1Log <= 1 /\ revealLog <= 1
EveryEffectLogged ==
  /\ (pos[1] # 0) ~> (pos1Log = 1)
  /\ (reveals > 0) ~> (revealLog = 1)

\* 7. A turn calls the model at most once per attempt, and makes at most two attempts before it is marked failed (until a person presses Retry).
TurnAttemptBudget == ~calledTwice /\ tAttempts <= 2 /\ tCalls <= 2

\* 8. A closed collab has its decision decided and its Confluence page recorded.
ClosedHasDecisionAndPage ==
  (phase = "closed") => (decStatus = "decided" /\ decidedBy \in Seat /\ pageRecorded)

\* 9. Only the participant who did not decide can reopen a decision, and only after it was decided.
ReopenByNonDecider ==
  (reopenedBy # 0) => (reopenPrevDecider \in Seat /\ reopenedBy = Other(reopenPrevDecider))

\* 10. Nothing from an invited person's lens is read before they accept (opt in); a declined or withdrawn collab reads nothing.
OptInBeforeLensRead ==
  /\ (lensRead # {} => optIn)
  /\ (phase \in {"declined", "withdrawn"} => lensRead = {})

\* 11. Liveness: a collab not declined, withdrawn or stuck on a failed turn eventually closes, and no queued turn is stranded.
AnyTurnQueued ==
  \/ lens[1] = "queued" \/ lens[2] = "queued"
  \/ tStatus = "queued" \/ pos2 = "queued"
  \/ rev[1] = "queued" \/ rev[2] = "queued"
  \/ ansTurn = "queued" \/ pubTurn = "queued"

EventuallyCloses ==
  ([]<>(tStatus # "failed")) => []<>(phase \in {"closed", "declined", "withdrawn"})

NoQueuedTurnStranded ==
  AnyTurnQueued ~> ~AnyTurnQueued

=============================================================================
