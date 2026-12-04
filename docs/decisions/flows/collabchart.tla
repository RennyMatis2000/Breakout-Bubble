----------------------------- MODULE collabchart -----------------------------
EXTENDS collab
\* Drawing model only: the checked model's own actions, without the injected
\* faults (second consumer, lost push, crashes, lease expiry, invalid output and
\* retry) or reassignment. collab.cfg with
\* Fixed = TRUE is the model that checks every rule, faults included.
ChartNext ==
  \/ AcceptInvite \/ DeclineInvite \/ WithdrawInvite
  \/ \E s \in Seat : QueueLens(s) \/ RecordLens(s)
  \/ BriefReady \/ ApproveBrief
  \/ QueuePos1 \/ PushPos1
  \/ LoadTurn(1) \/ ClaimTurn(1)
  \/ ModelCallValid(1) \/ SavePos1(1)
  \/ AppendPosLogFixed(1) \/ MarkDoneFixed(1) \/ FinishFollowUp(1)
  \/ QueuePos2 \/ SavePos2
  \/ Reveal \/ AppendRevealLog
  \/ \E s \in Seat : QueueReview(s) \/ FinishReview(s, TRUE) \/ FinishReview(s, FALSE)
  \/ QueueAnswer \/ StartAnswer \/ WriteAnswer(TRUE) \/ WriteAnswer(FALSE) \/ DoneAnswer
  \/ ShareAnswer \/ DeclineAnswer \/ ReadAnswer \/ Escalate
  \/ \E s \in Seat : Decide(s) \/ ReopenStart(s)
  \/ StartRecording \/ QueuePublish \/ RecordPublished
  \/ ExpireHeldAnswer \/ ReopenFinish
  \/ Idle
ChartSpec == Init /\ [][ChartNext]_vars
=============================================================================
