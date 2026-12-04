export const title = "Breakout flow (fixed design)";

export const colors: Record<string, string> = {
  invite: "blue",
  prep: "teal",
  sealed: "purple",
  review: "yellow",
  decide: "orange",
  done: "tan",
  problem: "pink",
};

const phaseName: Record<string, string> = {
  invited: "Waiting for consent",
  declined: "Invitation declined",
  withdrawn: "Invitation withdrawn",
  opened: "Reading lenses",
  briefing: "Approving the brief",
  sealing: "Sealing positions",
  reviewing: "Reviewing and answering",
  escalated: "Decision with its owner",
  recording: "Recording in Confluence",
  closed: "Closed",
};

function logLost(v: any): boolean {
  const pc = Object.values(v.cPc);
  const inFlight = pc.includes("marked") || pc.includes("saved") || pc.includes("logged");
  const pos1Lost =
    v.pos[1] !== 0 &&
    v.pos1Log === 0 &&
    (v.tStatus === "done" || v.tStatus === "failed") &&
    !inFlight;
  const revLost = v.reveals > 0 && v.revealLog === 0 && !v.revealWriter;
  return pos1Lost || revLost;
}

export function state(v: any): string {
  // Dedicated labels for invariant-breaking states so breaks never merge with ok states
  if (v.tAttempts > 2 || v.tCalls > 2 || v.calledTwice) {
    return "Third attempt claimed";
  }
  if (v.phase === "closed" && (v.decStatus !== "decided" || !v.pageRecorded)) {
    return v.decStatus !== "decided"
      ? "Closed with reopened decision"
      : "Closed without Confluence page";
  }

  if (v.phase === "sealing") {
    if (v.tStatus === "failed") {
      const retryNote = v.tGen > 0 ? " (after retry)" : "";
      if (logLost(v)) return `Position saved, turn failed, log lost${retryNote}`;
      return `Position turn failed${retryNote}`;
    }
    if (logLost(v)) return "Position done, log entry lost";
    if (v.tStatus === "absent") return "Sealing positions";
    const pc = Object.values(v.cPc);
    if (v.tStatus === "queued") {
      if (v.tPush === "lost") return "Position queued, push lost";
      if (pc.includes("loaded")) return "Consumer loaded position turn";
      return "Position turn queued";
    }
    if (v.tStatus === "running") {
      const n = v.tAttempts === 1 ? "Attempt 1" : "Attempt 2";
      const lease = v.tLease ? "lease held" : "lease expired";
      if (!v.tLease && pc.includes("loaded")) return `${n}, ${lease}, redelivery loaded`;
      if (pc.includes("saved")) return `${n}, position saved`;
      return `${n}, ${lease}`;
    }
    if (v.tStatus === "done") {
      if (pc.includes("marked")) return "Turn done, log append pending";
      return v.pos[2] !== 0 ? "Both positions sealed" : "First position sealed";
    }
  }

  if (v.phase === "reviewing") {
    if (logLost(v)) return "Reviewing, log entry lost";
    if (v.revealWriter) return "Revealed, log append pending";
    if (v.ans === "held") return "Reviewing, answer held";
    if (v.ans === "shared") return "Reviewing, answer shared";
    if (v.ans === "declined") return "Reviewing, answer declined";
    return "Reviewing and answering";
  }

  if (v.phase === "escalated") {
    if (logLost(v)) return "Decision with owner, log lost";
    if (v.decStatus === "decided") {
      return v.decVer < v.collabVer ? "Reopen finishing" : "Decision made";
    }
    return v.decStatus === "reopened" ? "Reopened decision with owner" : "Decision with its owner";
  }

  if (v.phase === "recording") {
    if (logLost(v)) return "Recording, log entry lost";
    return "Recording in Confluence";
  }

  if (v.phase === "closed") {
    const suffix = v.reopens > 0 ? " after reopen" : "";
    if (logLost(v)) return `Closed${suffix}, log entry lost`;
    if (v.ans === "held") return `Closed${suffix}, expiring held answer`;
    return `Closed${suffix}`;
  }

  return phaseName[v.phase] ?? String(v.phase);
}

export function group(v: any): string {
  if (v.tAttempts > 2 || v.tCalls > 2 || v.calledTwice) return "problem";
  if (v.phase === "closed" && (v.decStatus !== "decided" || !v.pageRecorded)) return "problem";
  if (logLost(v)) return "problem";
  if (v.phase === "invited") return "invite";
  if (v.phase === "opened" || v.phase === "briefing") return "prep";
  if (v.phase === "sealing") return "sealed";
  if (v.phase === "reviewing") return "review";
  if (v.phase === "escalated" || v.phase === "recording") return "decide";
  return "done";
}

export function step(action: string, from: any, to: any): string {
  const name = action.split(/[ (]/)[0];
  switch (name) {
    case "AcceptInvite":
      return "invitee accepts";
    case "DeclineInvite":
      return "invitee declines";
    case "WithdrawInvite":
      return "initiator withdraws";
    case "QueueLens":
      return "queue lens read";
    case "RecordLens":
      return "lens read finishes";
    case "BriefReady":
      return "both lenses ready";
    case "ApproveBrief":
      return "initiator approves brief";
    case "QueuePos1":
      return "queue position turn";
    case "PushPos1":
      return "queue delivers event";
    case "LosePushPos1":
      return "queue push lost";
    case "PanelRequeuePos1":
      return "panel re-read re-sends event";
    case "LoadTurn":
      return to.tStatus === "done" ? "redelivery loads done turn" : "consumer loads turn";
    case "ClaimTurn":
      return to.tAttempts > 2
        ? "consumer claims a third attempt"
        : `consumer claims attempt ${to.tAttempts}`;
    case "WaitLease":
      return "delivery waits for lease";
    case "ExpireLease":
      return "lease expires";
    case "ExhaustTurn":
      return "expired second attempt marked failed";
    case "ModelCallValid":
      return "model returns valid position";
    case "ModelCallInvalid":
      return "model returns invalid output";
    case "SavePos1":
      return "engine saves position";
    case "MarkDoneUnfixed":
    case "MarkDoneFixed":
      return "engine marks turn done";
    case "AppendPosLogUnfixed":
    case "AppendPosLogFixed":
      return "engine logs position";
    case "FailAttempt":
      return to.tStatus === "failed" ? "second failure marks turn failed" : "invalid output requeues turn";
    case "CrashConsumer":
      return from.cPc[1] === "marked" || from.cPc[2] === "marked"
        ? "consumer crashes before logging"
        : "consumer crashes";
    case "FinishFollowUp":
      return "consumer runs ensureFollowUps";
    case "RetryTurn":
      return "person presses Retry";
    case "QueuePos2":
      return "queue other position turn";
    case "SavePos2":
      return "other side seals position";
    case "Reveal":
      return "both positions revealed";
    case "AppendRevealLog":
      return "engine logs reveal";
    case "CrashRevealWriter":
      return "engine crashes before logging reveal";
    case "RepairLogs":
      return "ensureFollowUps repairs missing log";
    case "QueueReview":
      return "queue review turn";
    case "FinishReview":
      return to.asks[1] > from.asks[1] || to.asks[2] > from.asks[2]
        ? "review finishes with an ask"
        : "review finishes";
    case "QueueAnswer":
      return "queue answer turn";
    case "StartAnswer":
      return "start answer turn";
    case "WriteAnswer":
      return to.ans === "held" ? "private answer is held" : "public answer is stored";
    case "DoneAnswer":
      return "answer turn finishes";
    case "ShareAnswer":
      return "owner shares held answer";
    case "DeclineAnswer":
      return "owner declines held answer";
    case "ReadAnswer":
      return "other side reads answer";
    case "Escalate":
      return "reviews finish, escalate to owner";
    case "ReassignDecision":
      return "owner reassigns decision";
    case "Decide":
      return "owner decides";
    case "StartRecording":
      return "start recording in Confluence";
    case "QueuePublish":
      return "queue publish turn";
    case "RecordPublished":
      return "Confluence page saved and collab closed";
    case "ExpireHeldAnswer":
      return "held answer expires at close";
    case "ReopenStart":
      return "other participant reopens decision";
    case "ReopenFinish":
      return "reopen finishes";
    case "Idle":
    case "Stuttering":
      return "waiting";
    default:
      return name;
  }
}
