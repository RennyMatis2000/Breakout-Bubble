import { echo, stanceKey } from './echo';
import type { NextStep } from './panel';
import { routeOwner } from './routing';
import { replyLimits } from './schemas';
import { crosses, crossing, otherSeat } from './sharing';
import type { CrossingDecision } from './sharing';
import type {
  AccountId,
  Ask,
  Claim,
  CollabId,
  CollabState,
  Decision,
  DecisionOwner,
  Gap,
  Hold,
  HoldItemKind,
  IsoTime,
  NewLogEntry,
  ObjectId,
  Phase,
  Position,
  ReviewAsk,
  ReviewBody,
  SeatId,
  Turn,
  TurnId,
  TurnKind,
  UtcDay,
} from './types';

/** What each phase allows: whether it is an end state, the model turns it runs and what it waits for next. */
export interface PhaseRow {
  readonly terminal: boolean;
  readonly turns: readonly TurnKind[];
  readonly next: NextStep;
}

/** The phase table of the breakout flow (flows/collab.md); `plan` reads it. */
export const phaseTable: { readonly [P in Phase]: PhaseRow } = {
  invited: { terminal: false, turns: [], next: 'accept' },
  declined: { terminal: true, turns: [], next: 'none' },
  withdrawn: { terminal: true, turns: [], next: 'none' },
  briefing: { terminal: false, turns: [], next: 'approve-brief' },
  sealing: { terminal: false, turns: ['position'], next: 'agents' },
  reviewing: { terminal: false, turns: ['review', 'answer'], next: 'agents' },
  escalated: { terminal: false, turns: [], next: 'decisions' },
  recording: { terminal: false, turns: ['publish'], next: 'recording' },
  closed: { terminal: true, turns: [], next: 'none' },
};

/** How long a queued turn's push stands before `plan` pushes it again: a push lost after the outbox write is re-sent once this has passed (Flow 9, step 6). */
export const pushLapseSeconds = 60;

/** The deterministic id of a seat's position or review turn, as in `c42:position:A`. */
export const turnIdOf = (collabId: CollabId, kind: 'position' | 'review', seat: SeatId): TurnId =>
  `${collabId}:${kind}:${seat}`;

/** A claim's seat-qualified id, as in `A:0`: its `hold` row's item id. */
export const claimIdOf = (seat: SeatId, index: number): string => `${seat}:${String(index)}`;

/** The deterministic id of a review's gap, the review plus the gap's index, as in `c42:gap:A:0`. */
export const gapIdOf = (collabId: CollabId, seat: SeatId, index: number): string =>
  `${collabId}:gap:${seat}:${String(index)}`;

/** A stance's seat-qualified id, as in `A:stance`: the item id of its `hold` row, whose item kind is `claim`. */
export const stanceIdOf = (seat: SeatId): string => `${seat}:stance`;

/** The deterministic id of a review's ask, the review plus the ask's index, as in `c42:ask:A:0`; a held answer's `hold` row has it as item id. */
export const askIdOf = (collabId: CollabId, seat: SeatId, index: number): string =>
  `${collabId}:ask:${seat}:${String(index)}`;

const answerSuffix = ':answer';

/** The deterministic id of the answer turn of one ask, as in `c42:ask:A:0:answer`. */
export const answerTurnIdOf = (askId: string): TurnId => `${askId}${answerSuffix}`;

/** The tokens one breakout may spend before its answer turns stop: an answer turn claimed once the collab's turns have spent this many expires every ask still open (architecture.md, Flow 10). */
export const answerTokenCeiling = 50_000;

/** Whether a seat of the collab is an `mcp` seat, whose position its outside MCP client submits and no position turn writes. */
export const isMcpSeat = (state: Pick<CollabState, 'collab' | 'seats'>, seat: SeatId): boolean =>
  state.seats.some(
    (row) => row.collabId === state.collab.id && row.seat === seat && row.kind === 'mcp',
  );

/** The prefix of the `refId` of an `mcp` seat's position log entry, before the position's turn id, so the log shows the position came from the seat's outside MCP client. */
export const mcpRefPrefix = 'mcp:';

/** The effect key of the log entry a turn's stored result implies: `position:A`, `review:B`, `answer:<ask id>`, or `publish:` for the publish turn. */
export const resultKeyOf = (turn: Pick<Turn, 'id' | 'kind' | 'seat'>): string =>
  turn.kind === 'answer' && turn.id.endsWith(answerSuffix)
    ? `answer:${turn.id.slice(0, -answerSuffix.length)}`
    : `${turn.kind}:${turn.seat ?? ''}`;

/** The UTC day of an instant. */
export const utcDayOf = (time: IsoTime): UtcDay => new Date(time).toISOString().slice(0, 10);

/** The next 00:00 UTC after an instant, when the day's budget and the free quota reset. */
export const nextUtcMidnight = (time: IsoTime): IsoTime => {
  const day = new Date(`${utcDayOf(time)}T00:00:00.000Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString();
};

/** The time `seconds` after an instant. */
export const addSeconds = (time: IsoTime, seconds: number): IsoTime =>
  new Date(Date.parse(time) + seconds * 1000).toISOString();

/** The deterministic id of a publish turn: the collab and its version when recording began, as in `c42:publish:7`, so recording after a reopen gets a new turn. */
export const publishTurnIdOf = (collabId: CollabId, version: number): TurnId =>
  `${collabId}:publish:${String(version)}`;

/** The deterministic id of a demo collab's replay, as in `c42:replay`, so a second press, a retried call or two presses at once open the same replay. */
export const replayIdOf = (collabId: CollabId): CollabId => `${collabId}:replay`;

/**
 * Whether a breakout offers **Watch a recorded run**: a demo collab with a scenario, not itself a
 * replay and not ended, with a turn waiting for the free quota.
 */
export const offersReplay = (state: CollabState): boolean =>
  state.collab.kind === 'demo' &&
  !state.collab.replayed &&
  state.collab.scenarioId !== null &&
  !phaseTable[state.collab.phase].terminal &&
  state.turns.some((turn) => turn.collabId === state.collab.id && turn.status === 'waiting_quota');

/** The subject of the decision between the two stances. */
export const stanceSubject = 'stance';

/** The deterministic id of a decision, from what it decides: `stanceSubject` or a gap's id, as in `c42:decision:stance` or `c42:decision:c42:gap:B:0`, so resolving twice makes no copy. */
export const decisionIdOf = (collabId: CollabId, subject: string): string =>
  `${collabId}:decision:${subject}`;

const freshTurn = (id: TurnId, collabId: CollabId, seat: SeatId | null, kind: TurnKind): Turn => ({
  id,
  collabId,
  seat,
  kind,
  status: 'queued',
  attempts: 0,
  leaseUntil: null,
  leaseToken: null,
  route: null,
  tokensIn: 0,
  tokensOut: 0,
  objectIds: [],
  errorCode: null,
  waitingSince: null,
});

/** A fresh outbox row: queued, no attempt, no lease and no push yet. */
export const queuedTurn = (collabId: CollabId, kind: 'position' | 'review', seat: SeatId): Turn =>
  freshTurn(turnIdOf(collabId, kind, seat), collabId, seat, kind);

/** A fresh publish turn for the recording that began at `version`; it belongs to the collab, not to a seat. */
export const publishTurnOf = (collabId: CollabId, version: number): Turn =>
  freshTurn(publishTurnIdOf(collabId, version), collabId, null, 'publish');

/** A fresh answer turn for one ask, run by the seat the ask is to. */
export const answerTurnOf = (ask: Ask): Turn =>
  freshTurn(answerTurnIdOf(ask.id), ask.collabId, ask.toSeat, 'answer');

/**
 * Whether a turn's result is stored: the `position` row of a position turn's collab and seat, the
 * `review` row of a review turn's, or for an answer turn its ask no longer `open`, answered by an
 * attempt or expired by the token ceiling, so the turn has nothing left to do.
 */
export const storedResult = (state: CollabState, turn: Turn): boolean => {
  if (turn.kind === 'answer') {
    return state.asks.some(
      (ask) =>
        ask.collabId === turn.collabId &&
        answerTurnIdOf(ask.id) === turn.id &&
        ask.status !== 'open',
    );
  }
  const rows: readonly { readonly collabId: CollabId; readonly seat: SeatId }[] =
    turn.kind === 'position' ? state.positions : turn.kind === 'review' ? state.reviews : [];
  return rows.some((row) => row.collabId === turn.collabId && row.seat === turn.seat);
};

/** The reveal statement's values: the time and the echo flag it writes with the phase change. */
export interface RevealStep {
  readonly revealedAt: IsoTime;
  readonly echo: boolean;
}

/**
 * The seat that may reopen a decided decision with "I disagree" (Flow 7, rule 9): the seat other
 * than the one that decided it. A seat owner decides as its own seat; an account owner, who holds
 * no seat, stands where `reassign` would hand the decision, the initiator's seat, so the invitee is
 * the one who may reopen it.
 */
export const reopenerOf = (
  state: Pick<CollabState, 'collab'>,
  decision: Pick<Decision, 'owner'>,
): SeatId => {
  const decider = 'seat' in decision.owner ? decision.owner.seat : state.collab.initiatorSeat;
  return decider === 'A' ? 'B' : 'A';
};

/** The second statement of a reopen (Flow 7, fix C): the decision `reopen_decision_id` names, still `decided` before the collab's version, to `reopened`. */
export interface ReopenStep {
  readonly decisionId: string;
  /** The collab's version once the first statement moved it back to `escalated`. */
  readonly version: number;
  readonly reason: string | null;
}

/**
 * The version at which the collab's latest reopen moved it back to `escalated`, or null when it
 * was never reopened: the collab's version while it is `escalated`, since nothing there bumps it,
 * and once the reopened decision is decided again and the collab has moved on, the version that
 * decision was decided at, since recording waits until it is decided at that version.
 */
export const reopenVersionOf = (state: CollabState): number | null => {
  const { collab } = state;
  const reopened = state.decisions.find(
    (row) => row.collabId === collab.id && row.id === collab.reopenDecisionId,
  );
  if (reopened === undefined) return null;
  return collab.phase !== 'escalated' &&
    reopened.status === 'decided' &&
    reopened.decidedVersion !== null
    ? reopened.decidedVersion
    : collab.version;
};

/** What should exist next for one collab, from its stored state alone (Flow 9, step 4). */
export interface Plan {
  /** Missing turns, inserted with `INSERT IGNORE`. */
  readonly insertTurns: readonly Turn[];
  /** Turns waiting for quota since a UTC day that has ended: back to `queued`. */
  readonly resumeTurns: readonly Turn[];
  /** Failed turns whose result is stored: to `done`, after their log entry. Under READ COMMITTED a write that fails a turn can commit beside the insert of its result, since each guard reads a row the other writes without locking it. */
  readonly repairTurns: readonly Turn[];
  /** The conditional move from `sealing` to `reviewing`, once both positions are sealed and each seat's position turn is done, or for an `mcp` seat, which has none, its position's log entry is appended. */
  readonly reveal: RevealStep | null;
  /** Missing `gap` rows, each derived from its seat's one stored review by index. */
  readonly gaps: readonly Gap[];
  /** Missing `ask` rows, each derived from its seat's one stored review by index, at most `replyLimits.asks` per side, `withheld` when its question or gap does not cross. */
  readonly asks: readonly Ask[];
  /** Missing `hold` rows of revealed claims, stances, stored gaps and stored answers that crossing holds, written only after the reveal. */
  readonly holds: readonly Hold[];
  /** Decisions the resolution needs that are not stored yet, inserted only while the collab is `reviewing` (Flow 6). */
  readonly decisions: readonly Decision[];
  /** Ids of the visible gaps without `needsJudgement` still `open`: to `agreed`. */
  readonly agreed: readonly string[];
  /**
   * The conditional phase move: from `reviewing`, once both reviews are stored, both review turns
   * are done, every ask's answer turn has finished (done or failed, or its ask withheld or
   * expired), every gap, ask and hold row is written and every decision the resolution needs is stored,
   * to `escalated` when a decision exists and to `recording` when none does; from `escalated` to
   * `recording` once every decision is decided, the reopened one at the collab's version. Every
   * move to `recording` also requires that no decision is open when it runs.
   */
  readonly advance: 'escalated' | 'recording' | null;
  /** The repair of a collab in `recording` or `closed` beside an open decision, which READ COMMITTED lets a decision insert and the move to `recording` leave: back to `escalated`. */
  readonly reescalate: boolean;
  /** A reopen a crash left half done: the collab is back in `escalated` naming the decision, which is still `decided` before the collab's version; to `reopened`, after the move to `recording` was refused by the version gate. */
  readonly reopen: ReopenStep | null;
  /** Hold rows still `held` once the collab is closed: to `expired`, so they never cross. */
  readonly expire: readonly Hold[];
  /** Log entries the stored state implies but the log lacks, each with its deterministic `effectKey`. */
  readonly log: readonly NewLogEntry[];
  /** Turns to push: queued with no push standing (inserted or resumed now included), or running with an expired lease. */
  readonly push: readonly Turn[];
}

/** A claim of a sealed position with its seat-qualified id, or a position's stance as a claim with no citations, and its crossing decision. */
export interface RevealedClaim {
  readonly seat: SeatId;
  readonly claim: Claim;
  readonly decision: CrossingDecision;
}

/** Every revealed claim with its crossing decision, computed once per claim from stored state. */
export const revealedClaims = (state: CollabState): readonly RevealedClaim[] =>
  state.positions
    .filter((position) => position.collabId === state.collab.id)
    .flatMap((position) =>
      position.claims.map((claim) => ({
        seat: position.seat,
        claim,
        decision: crossing(state, {
          author: position.seat,
          text: claim.text,
          citations: claim.citations,
        }),
      })),
    );

/** Every revealed stance as a claim with id `stanceIdOf(seat)` and no citations, with its crossing decision, so a stance that overlaps its author's private text is held like a claim. */
export const revealedStances = (state: CollabState): readonly RevealedClaim[] =>
  state.positions
    .filter((position) => position.collabId === state.collab.id)
    .map((position) => ({
      seat: position.seat,
      claim: { id: stanceIdOf(position.seat), text: position.stance, citations: [] },
      decision: crossing(state, { author: position.seat, text: position.stance, citations: [] }),
    }));

/** The gap rows each stored review implies, with ids from their index, so every delivery derives the same rows from the one stored reply. */
export const reviewGaps = (state: CollabState): readonly Gap[] =>
  state.reviews
    .filter((review) => review.collabId === state.collab.id)
    .flatMap((review) =>
      review.body.gaps.map((gap, index) => ({
        id: gapIdOf(state.collab.id, review.seat, index),
        collabId: state.collab.id,
        raisedBy: review.seat,
        targetClaim: gap.targetClaim,
        text: gap.text,
        citations: gap.citations,
        severity: gap.severity,
        needsJudgement: gap.needsJudgement,
        status: 'open',
        dismissedReason: null,
      })),
    );

/** A stored gap with its crossing decision. */
export interface RevealedGap {
  readonly gap: Gap;
  readonly decision: CrossingDecision;
}

/** Every stored gap with its crossing decision, computed from the stored row, so a gap citing its raiser's private object is held. */
export const revealedGaps = (state: CollabState): readonly RevealedGap[] =>
  state.gaps
    .filter((gap) => gap.collabId === state.collab.id)
    .map((gap) => ({
      gap,
      decision: crossing(state, { author: gap.raisedBy, text: gap.text, citations: gap.citations }),
    }));

const askHeld = (state: CollabState, seat: SeatId, body: ReviewBody, ask: ReviewAsk): boolean => {
  if (crossing(state, { author: seat, text: ask.question, citations: [] }).outcome !== 'share') {
    return true;
  }
  if (ask.gapIndex === null) return false;
  const gap = body.gaps[ask.gapIndex];
  return (
    gap === undefined ||
    crossing(state, { author: seat, text: gap.text, citations: gap.citations }).outcome !== 'share'
  );
};

/**
 * The ask rows each stored review implies (architecture.md, Flow 5, step 2), with ids from their
 * index, so every delivery derives the same rows from the one stored reply: at most
 * `replyLimits.asks` per side, each to the other seat, about the gap of the same review its
 * `gapIndex` names, and `withheld` when its question, checked like a claim with no citations, or
 * that gap does not cross, so it gets no answer turn. The rest are `open`. An ask that names no
 * gap of its review derives no row, since its answer would have no gap to attach to.
 */
export const reviewAsks = (state: CollabState): readonly Ask[] =>
  state.reviews
    .filter((review) => review.collabId === state.collab.id)
    .flatMap((review) =>
      review.body.asks.slice(0, replyLimits.asks).flatMap((ask, index): readonly Ask[] => {
        if (ask.gapIndex === null || ask.gapIndex >= review.body.gaps.length) return [];
        const held = askHeld(state, review.seat, review.body, ask);
        return [
          {
            id: askIdOf(state.collab.id, review.seat, index),
            collabId: state.collab.id,
            fromSeat: review.seat,
            toSeat: review.seat === 'A' ? 'B' : 'A',
            gapId: gapIdOf(state.collab.id, review.seat, ask.gapIndex),
            question: ask.question,
            status: held ? 'withheld' : 'open',
            answer: null,
            citations: [],
          },
        ];
      }),
    );

/** The stored ask an answer turn answers, and its index in the asker's review, which keys the turn's recorded reply. */
export const answerAskOf = (
  state: CollabState,
  turnId: TurnId,
): { readonly ask: Ask; readonly index: number } | null => {
  for (const review of state.reviews.filter((row) => row.collabId === state.collab.id)) {
    const count = Math.min(review.body.asks.length, replyLimits.asks);
    for (let index = 0; index < count; index += 1) {
      const id = askIdOf(state.collab.id, review.seat, index);
      if (answerTurnIdOf(id) !== turnId) continue;
      const ask = state.asks.find((row) => row.collabId === state.collab.id && row.id === id);
      return ask === undefined ? null : { ask, index };
    }
  }
  return null;
};

/**
 * Whether an ask's question reaches the seat it is to, failing closed: never when it is
 * `withheld`; otherwise only when its question, checked like a claim with no citations, crosses
 * and its gap, if any, is a stored gap of the asker that `crosses` lets through.
 */
export const askCrosses = (state: CollabState, ask: Ask): boolean => {
  if (ask.status === 'withheld') return false;
  const asked = crossing(state, { author: ask.fromSeat, text: ask.question, citations: [] });
  if (asked.outcome !== 'share') return false;
  if (ask.gapId === null) return true;
  const gap = state.gaps.find((row) => row.collabId === state.collab.id && row.id === ask.gapId);
  if (gap === undefined || gap.raisedBy !== ask.fromSeat) return false;
  return crosses(
    crossing(state, { author: gap.raisedBy, text: gap.text, citations: gap.citations }),
    state.holds,
    { collabId: state.collab.id, itemKind: 'gap', itemId: gap.id, owner: gap.raisedBy },
  );
};

/** A stored answer with its crossing decision. */
export interface RevealedAnswer {
  readonly ask: Ask;
  readonly answer: string;
  readonly decision: CrossingDecision;
}

/** Every stored answer with its crossing decision, computed from the stored ask row, never from a consumer's reply, so an answer citing its author's private object is held (Flow 5, step 3). */
export const revealedAnswers = (state: CollabState): readonly RevealedAnswer[] =>
  state.asks.flatMap((ask) =>
    ask.collabId === state.collab.id && ask.status === 'answered' && ask.answer !== null
      ? [
          {
            ask,
            answer: ask.answer,
            decision: crossing(state, {
              author: ask.toSeat,
              text: ask.answer,
              citations: ask.citations,
            }),
          },
        ]
      : [],
  );

/** Whether a stored answer reaches the seat that asked, failing closed on its `hold` rows. */
export const answerCrosses = (state: CollabState, item: RevealedAnswer): boolean =>
  crosses(item.decision, state.holds, {
    collabId: state.collab.id,
    itemKind: 'answer',
    itemId: item.ask.id,
    owner: item.ask.toSeat,
  });

/** The tokens every turn of the collab has spent, read and written. */
export const collabTokens = (state: CollabState): number =>
  state.turns
    .filter((turn) => turn.collabId === state.collab.id)
    .reduce((total, turn) => total + turn.tokensIn + turn.tokensOut, 0);

const claimCrosses = (state: CollabState, item: RevealedClaim): boolean =>
  crosses(item.decision, state.holds, {
    collabId: state.collab.id,
    itemKind: 'claim',
    itemId: item.claim.id,
    owner: item.seat,
  });

/** A gap that takes part in resolution, with the other side's claim it targets and the domain its review gave it. */
export interface ResolvableGap {
  readonly gap: Gap;
  readonly target: Claim;
  readonly domain: string | null;
}

/**
 * The gaps that take part in resolution (Flow 6), each derived from its seat's stored review by
 * index: only a gap that `crosses` lets through to the other side, failing closed, and whose target
 * is a claim of the other side that crosses too. A gap still held, declined or without its hold row
 * stays with its raiser and is neither agreed nor a decision. A gap's domain is read from its review,
 * since the gap row has none.
 */
export const resolvableGaps = (state: CollabState): readonly ResolvableGap[] => {
  const { collab } = state;
  const claims = revealedClaims(state).filter((item) => claimCrosses(state, item));
  return state.reviews
    .filter((review) => review.collabId === collab.id)
    .flatMap((review) =>
      review.body.gaps.flatMap((reviewGap, index): ResolvableGap[] => {
        const id = gapIdOf(collab.id, review.seat, index);
        const gap = state.gaps.find((row) => row.collabId === collab.id && row.id === id);
        if (gap === undefined || gap.raisedBy !== review.seat) return [];
        const target = claims.find(
          (item) => item.seat === otherSeat(gap.raisedBy) && item.claim.id === gap.targetClaim,
        );
        if (target === undefined) return [];
        const decision = crossing(state, {
          author: gap.raisedBy,
          text: gap.text,
          citations: gap.citations,
        });
        const key = {
          collabId: collab.id,
          itemKind: 'gap',
          itemId: gap.id,
          owner: gap.raisedBy,
        } as const;
        if (!crosses(decision, state.holds, key)) return [];
        return [{ gap, target: target.claim, domain: reviewGap.domain }];
      }),
    );
};

/** What Flow 6 resolves from stored state: every decision that must exist and the visible gaps to record as agreed. */
export interface Resolution {
  readonly decisions: readonly Decision[];
  readonly agreed: readonly string[];
}

const openDecision = (
  state: CollabState,
  subject: string,
  title: string,
  owner: DecisionOwner,
  gapIds: readonly string[],
  positions: Readonly<Record<SeatId, string>>,
): Decision => ({
  id: decisionIdOf(state.collab.id, subject),
  collabId: state.collab.id,
  title,
  owner,
  gapIds,
  positions,
  status: 'open',
  choice: null,
  ownText: null,
  reassignedFrom: null,
  decidedBy: null,
  decidedAt: null,
  decidedVersion: null,
  reopenReason: null,
});

/** The title of the decision between the two stances. */
export const stanceDecisionTitle = 'Which stance to take';

/**
 * Resolves in code (architecture.md, Flow 6), from what crosses only: each resolvable gap without
 * `needsJudgement` is agreed; each one with it becomes a decision carrying the gap and the claim it
 * targets, routed by the gap's domain; and the stances, when both cross and they differ, become one
 * decision carrying both, routed with no domain. A stance still held takes no part, as a held gap
 * does not.
 */
export const resolution = (state: CollabState): Resolution => {
  const stances = revealedStances(state).filter((item) => claimCrosses(state, item));
  const stanceA = stances.find((item) => item.seat === 'A')?.claim.text;
  const stanceB = stances.find((item) => item.seat === 'B')?.claim.text;
  const stance =
    stanceA !== undefined && stanceB !== undefined && stanceKey(stanceA) !== stanceKey(stanceB)
      ? [
          openDecision(state, stanceSubject, stanceDecisionTitle, routeOwner(state, null), [], {
            A: stanceA,
            B: stanceB,
          }),
        ]
      : [];
  const gaps = resolvableGaps(state);
  const judged = gaps
    .filter(({ gap }) => gap.needsJudgement)
    .map(({ gap, target, domain }) =>
      openDecision(
        state,
        gap.id,
        gap.text,
        routeOwner(state, domain),
        [gap.id],
        gap.raisedBy === 'A' ? { A: gap.text, B: target.text } : { A: target.text, B: gap.text },
      ),
    );
  return {
    decisions: [...stance, ...judged],
    agreed: gaps
      .filter(({ gap }) => !gap.needsJudgement && gap.status === 'open')
      .map(({ gap }) => gap.id),
  };
};

const unique = (ids: readonly ObjectId[]): readonly ObjectId[] => [...new Set(ids)];

const citationsOf = (position: Position): readonly ObjectId[] =>
  unique(position.claims.flatMap((claim) => claim.citations));

const seats: readonly SeatId[] = ['A', 'B'];

const holdKeyOf = (itemKind: HoldItemKind, itemId: string): string => `${itemKind}:${itemId}`;

const impliedLog = (
  state: CollabState,
  held: ReadonlyMap<string, CrossingDecision>,
  now: IsoTime,
): NewLogEntry[] => {
  const { collab } = state;
  const entry = (
    effectKey: string,
    fields: Omit<NewLogEntry, 'collabId' | 'effectKey'>,
  ): NewLogEntry => ({ collabId: collab.id, effectKey, ...fields });
  const seatRow = (seat: SeatId) =>
    state.seats.find((row) => row.collabId === collab.id && row.seat === seat);
  const accountOf = (seat: SeatId): string => seatRow(seat)?.accountId ?? 'app';
  const entries: NewLogEntry[] = [];
  if (collab.kind === 'real') {
    entries.push(
      entry('invite', {
        at: collab.createdAt,
        actor: accountOf(collab.initiatorSeat),
        effect: 'invite',
        objectIds: [],
        refId: null,
      }),
    );
  }
  for (const seat of seats) {
    if ((seatRow(seat)?.cardStatus ?? null) === null) continue;
    entries.push(
      entry(`read:${seat}`, {
        at: seat === collab.initiatorSeat ? collab.createdAt : now,
        actor: accountOf(seat),
        effect: 'read',
        objectIds: unique(
          state.evidence
            .filter((row) => row.collabId === collab.id && row.seat === seat)
            .map((row) => row.objectId),
        ),
        refId: seat,
      }),
    );
  }
  const invitee: SeatId = collab.initiatorSeat === 'A' ? 'B' : 'A';
  if (collab.kind === 'real' && !['invited', 'declined', 'withdrawn'].includes(collab.phase)) {
    entries.push(
      entry('accept', {
        at: now,
        actor: accountOf(invitee),
        effect: 'accept',
        objectIds: [],
        refId: null,
      }),
    );
  }
  if (collab.phase === 'declined' || collab.phase === 'withdrawn') {
    const effect = collab.phase === 'declined' ? 'decline' : 'withdraw';
    entries.push(
      entry(effect, {
        at: now,
        actor: accountOf(collab.phase === 'declined' ? invitee : collab.initiatorSeat),
        effect,
        objectIds: [],
        refId: null,
      }),
    );
  }
  for (const position of state.positions.filter((row) => row.collabId === collab.id)) {
    entries.push(
      entry(`position:${position.seat}`, {
        at: position.sealedAt,
        actor: `agent:${position.seat}`,
        effect: 'turn',
        objectIds: citationsOf(position),
        refId: isMcpSeat(state, position.seat)
          ? `${mcpRefPrefix}${position.turnId}`
          : position.turnId,
      }),
    );
  }
  if (collab.revealedAt !== null) {
    entries.push(
      entry('reveal', {
        at: collab.revealedAt,
        actor: 'app',
        effect: 'reveal',
        objectIds: [],
        refId: null,
      }),
    );
    if (collab.echo) {
      entries.push(
        entry('echo', {
          at: collab.revealedAt,
          actor: 'app',
          effect: 'echo',
          objectIds: [],
          refId: null,
        }),
      );
    }
  }
  for (const review of state.reviews.filter((row) => row.collabId === collab.id)) {
    entries.push(
      entry(`review:${review.seat}`, {
        at: review.submittedAt,
        actor: `agent:${review.seat}`,
        effect: 'turn',
        objectIds: unique(review.body.gaps.flatMap((gap) => gap.citations)),
        refId: review.turnId,
      }),
    );
  }
  for (const ask of state.asks.filter((row) => row.collabId === collab.id)) {
    const asked =
      state.reviews.find((row) => row.collabId === collab.id && row.seat === ask.fromSeat)
        ?.submittedAt ?? now;
    const withheld = ask.status === 'withheld';
    entries.push(
      entry(withheld ? `hold:ask:${ask.id}` : `ask:${ask.id}`, {
        at: asked,
        actor: `agent:${ask.fromSeat}`,
        effect: withheld ? 'hold' : 'ask',
        objectIds: [],
        refId: ask.id,
      }),
    );
    if (ask.status === 'answered') {
      entries.push(
        entry(`answer:${ask.id}`, {
          at: now,
          actor: `agent:${ask.toSeat}`,
          effect: 'answer',
          objectIds: unique(ask.citations),
          refId: ask.id,
        }),
      );
    }
    if (ask.status === 'expired') {
      entries.push(
        entry(`expire:ask:${ask.id}`, {
          at: now,
          actor: 'app',
          effect: 'expire',
          objectIds: [],
          refId: ask.id,
        }),
      );
    }
  }
  for (const hold of state.holds.filter((row) => row.collabId === collab.id)) {
    const decision = held.get(holdKeyOf(hold.itemKind, hold.itemId));
    entries.push(
      entry(`hold:${hold.itemKind}:${hold.itemId}`, {
        at: hold.changedAt,
        actor: `agent:${hold.seat}`,
        effect: 'hold',
        objectIds: decision !== undefined && decision.outcome === 'hold' ? decision.objectIds : [],
        refId: hold.itemId,
      }),
    );
    if (hold.status === 'shared' || hold.status === 'declined') {
      const effect = hold.status === 'shared' ? 'share' : 'decline';
      entries.push(
        entry(`${effect}:${hold.itemKind}:${hold.itemId}`, {
          at: hold.changedAt,
          actor: accountOf(hold.seat),
          effect,
          objectIds: [],
          refId: hold.itemId,
        }),
      );
    }
    if (hold.status === 'expired') {
      entries.push(
        entry(`expire:${hold.itemKind}:${hold.itemId}`, {
          at: hold.changedAt,
          actor: 'app',
          effect: 'expire',
          objectIds: [],
          refId: hold.itemId,
        }),
      );
    }
  }
  const ownerAccount = (owner: DecisionOwner): AccountId =>
    'seat' in owner ? accountOf(owner.seat) : owner.accountId;
  for (const decision of state.decisions.filter((row) => row.collabId === collab.id)) {
    if (decision.reassignedFrom !== null) {
      entries.push(
        entry(`reassign:${decision.id}`, {
          at: now,
          actor: ownerAccount(decision.reassignedFrom),
          effect: 'reassign',
          objectIds: [],
          refId: decision.id,
        }),
      );
    }
    if (decision.status === 'decided') {
      entries.push(
        entry(`decide:${decision.id}:${String(decision.decidedVersion ?? 0)}`, {
          at: decision.decidedAt ?? now,
          actor: decision.decidedBy ?? 'app',
          effect: 'decide',
          objectIds: [],
          refId: decision.id,
        }),
      );
    }
  }
  const reopenVersion = reopenVersionOf(state);
  const reopened = state.decisions.find(
    (row) => row.collabId === collab.id && row.id === collab.reopenDecisionId,
  );
  if (reopenVersion !== null && reopened !== undefined) {
    entries.push(
      entry(`reopen:${reopened.id}:${String(reopenVersion)}`, {
        at: now,
        actor: accountOf(reopenerOf(state, reopened)),
        effect: 'reopen',
        objectIds: [],
        refId: reopened.id,
      }),
    );
  }
  const logged = new Set(state.log.map((row) => row.effectKey));
  return entries.filter((row) => !logged.has(row.effectKey));
};

/**
 * What should exist next for one collab (architecture.md, Flow 9, step 4), from its stored state and
 * the time alone, so a crash anywhere converges on the next delivery or command:
 *
 * - In `sealing`, a position turn per seat but an `mcp` seat; in `reviewing`, a review turn per
 *   seat and an answer turn, for the seat it is to, per stored ask still `open`.
 * - The reveal, once both positions are stored and each position turn is done, or for an `mcp`
 *   seat its position's log entry is appended, so the reveal never precedes that entry (fix A).
 * - The gap and ask rows of each stored review, by index, so a crash between the review insert and
 *   them re-derives the same rows from the same reply; no ask exists before the reveal.
 * - After the reveal, a `held` hold row for each revealed claim, stance, stored gap and stored
 *   answer that `crossing` holds; until it is written, views fail closed on `crossing` itself.
 * - Once both reviews are stored, both review turns are done, every answer turn has finished (done
 *   or failed, or its ask withheld or expired, a held answer included) and every gap, ask and hold
 *   row is written, the resolution of Flow 6: the missing decisions, inserted only while `reviewing`, the agreed
 *   gaps, then the move to `escalated`, or to `recording` when nothing needs deciding.
 * - From `escalated`, the move to `recording` once every decision is decided; in `recording`, the
 *   publish turn for the version at which recording began, while no decision is open.
 * - The move back to `escalated` of a collab in `recording` or `closed` beside an open decision.
 * - The second statement of a reopen a crash left undone: in `escalated`, the decision
 *   `reopen_decision_id` names, still `decided` before the collab's version, to `reopened`.
 * - Once closed, every hold still `held` to `expired`.
 * - Each log entry the state implies and the log lacks (fix A).
 * - Turns waiting for quota since an ended UTC day, back to `queued`.
 * - Failed turns whose result is stored, to `done`.
 * - A push for each queued turn whose push has lapsed and each running turn whose lease expired.
 */
export const plan = (state: CollabState, now: IsoTime): Plan => {
  const { collab } = state;
  const turns = state.turns.filter((turn) => turn.collabId === collab.id);
  const stored = state.decisions.filter((row) => row.collabId === collab.id);
  const open = stored.some((row) => row.status !== 'decided');
  const revealed = collab.revealedAt !== null;
  const storedAsks = state.asks.filter((ask) => ask.collabId === collab.id);
  const insertTurns = phaseTable[collab.phase].turns
    .flatMap((kind): Turn[] => {
      if (kind === 'position') {
        return seats
          .filter((seat) => !isMcpSeat(state, seat))
          .map((seat) => queuedTurn(collab.id, kind, seat));
      }
      if (kind === 'review') return seats.map((seat) => queuedTurn(collab.id, kind, seat));
      if (kind === 'answer') {
        return revealed ? storedAsks.filter((ask) => ask.status === 'open').map(answerTurnOf) : [];
      }
      return kind === 'publish' && !open ? [publishTurnOf(collab.id, collab.version)] : [];
    })
    .filter((turn) => !turns.some((row) => row.id === turn.id));

  const today = utcDayOf(now);
  const resumeTurns = turns.filter(
    (turn) =>
      turn.status === 'waiting_quota' &&
      (turn.waitingSince === null || utcDayOf(turn.waitingSince) < today),
  );

  const repairTurns = turns.filter((turn) => turn.status === 'failed' && storedResult(state, turn));

  const positionOf = (seat: SeatId) =>
    state.positions.find((row) => row.collabId === collab.id && row.seat === seat);
  const positionTurnDone = (seat: SeatId): boolean =>
    turns.some(
      (turn) => turn.id === turnIdOf(collab.id, 'position', seat) && turn.status === 'done',
    );
  const logged = new Set(
    state.log.filter((row) => row.collabId === collab.id).map((row) => row.effectKey),
  );
  const positionSettled = (seat: SeatId): boolean =>
    isMcpSeat(state, seat)
      ? logged.has(
          resultKeyOf({ id: turnIdOf(collab.id, 'position', seat), kind: 'position', seat }),
        )
      : positionTurnDone(seat);
  const sealedA = positionOf('A');
  const sealedB = positionOf('B');
  const reveal: RevealStep | null =
    collab.phase === 'sealing' &&
    sealedA !== undefined &&
    sealedB !== undefined &&
    seats.every(positionSettled)
      ? { revealedAt: now, echo: echo(sealedA, sealedB).echo }
      : null;

  const storedGapIds = new Set(
    state.gaps.filter((gap) => gap.collabId === collab.id).map((gap) => gap.id),
  );
  const gaps = revealed ? reviewGaps(state).filter((gap) => !storedGapIds.has(gap.id)) : [];
  const storedAskIds = new Set(storedAsks.map((ask) => ask.id));
  const asks = revealed ? reviewAsks(state).filter((ask) => !storedAskIds.has(ask.id)) : [];

  const crossingItems: readonly {
    readonly itemKind: HoldItemKind;
    readonly itemId: string;
    readonly seat: SeatId;
    readonly decision: CrossingDecision;
  }[] = revealed
    ? [
        ...[...revealedClaims(state), ...revealedStances(state)].map((item) => ({
          itemKind: 'claim' as const,
          itemId: item.claim.id,
          seat: item.seat,
          decision: item.decision,
        })),
        ...revealedGaps(state).map((item) => ({
          itemKind: 'gap' as const,
          itemId: item.gap.id,
          seat: item.gap.raisedBy,
          decision: item.decision,
        })),
        ...revealedAnswers(state).map((item) => ({
          itemKind: 'answer' as const,
          itemId: item.ask.id,
          seat: item.ask.toSeat,
          decision: item.decision,
        })),
      ]
    : [];
  const holds: Hold[] = crossingItems
    .filter((item) => item.decision.outcome === 'hold')
    .filter(
      (item) =>
        !state.holds.some(
          (row) =>
            row.collabId === collab.id &&
            row.itemKind === item.itemKind &&
            row.itemId === item.itemId,
        ),
    )
    .map((item) => ({
      collabId: collab.id,
      itemKind: item.itemKind,
      itemId: item.itemId,
      seat: item.seat,
      status: 'held',
      changedAt: now,
    }));

  const reviewOf = (seat: SeatId) =>
    state.reviews.find((row) => row.collabId === collab.id && row.seat === seat);
  const reviewTurnDone = (seat: SeatId): boolean =>
    turns.some((turn) => turn.id === turnIdOf(collab.id, 'review', seat) && turn.status === 'done');
  const answerFinished = (ask: Ask): boolean =>
    ask.status === 'withheld' ||
    ask.status === 'expired' ||
    turns.some(
      (turn) =>
        turn.id === answerTurnIdOf(ask.id) && (turn.status === 'done' || turn.status === 'failed'),
    );
  const resolvable =
    collab.phase === 'reviewing' &&
    gaps.length === 0 &&
    asks.length === 0 &&
    holds.length === 0 &&
    seats.every((seat) => reviewOf(seat) !== undefined && reviewTurnDone(seat)) &&
    storedAsks.every(answerFinished);
  const required: Resolution = resolvable ? resolution(state) : { decisions: [], agreed: [] };
  const storedIds = new Set(stored.map((row) => row.id));
  const decisions = required.decisions.filter((row) => !storedIds.has(row.id));
  const { agreed } = required;
  const reopenSettled =
    collab.reopenDecisionId === null ||
    stored.some(
      (row) =>
        row.id === collab.reopenDecisionId &&
        row.status === 'decided' &&
        row.decidedVersion === collab.version,
    );
  const advance: Plan['advance'] =
    resolvable && decisions.length === 0 && agreed.length === 0
      ? stored.length > 0
        ? 'escalated'
        : 'recording'
      : collab.phase === 'escalated' && !open && reopenSettled
        ? 'recording'
        : null;
  const reescalate = (collab.phase === 'recording' || collab.phase === 'closed') && open;
  const halfReopened = stored.find(
    (row) =>
      row.id === collab.reopenDecisionId &&
      row.status === 'decided' &&
      row.decidedVersion !== null &&
      row.decidedVersion < collab.version,
  );
  const reopen: ReopenStep | null =
    collab.phase === 'escalated' && halfReopened !== undefined
      ? { decisionId: halfReopened.id, version: collab.version, reason: collab.reopenReason }
      : null;
  const expire =
    collab.phase === 'closed'
      ? state.holds.filter((row) => row.collabId === collab.id && row.status === 'held')
      : [];

  const resumed = new Set(resumeTurns.map((turn) => turn.id));
  const push = [
    ...turns.map((turn) =>
      resumed.has(turn.id) ? { ...turn, status: 'queued' as const, leaseUntil: null } : turn,
    ),
    ...insertTurns,
  ].filter(
    (turn) =>
      (turn.status === 'queued' && (turn.leaseUntil === null || turn.leaseUntil < now)) ||
      (turn.status === 'running' && turn.leaseUntil !== null && turn.leaseUntil < now),
  );

  return {
    insertTurns,
    resumeTurns,
    repairTurns,
    reveal,
    gaps,
    asks,
    holds,
    decisions,
    agreed,
    advance,
    reescalate,
    reopen,
    expire,
    log: impliedLog(
      state,
      new Map(crossingItems.map((item) => [holdKeyOf(item.itemKind, item.itemId), item.decision])),
      now,
    ),
    push,
  };
};

/** Whether a plan has anything to do. */
export const planIsEmpty = (step: Plan): boolean =>
  step.insertTurns.length === 0 &&
  step.resumeTurns.length === 0 &&
  step.repairTurns.length === 0 &&
  step.reveal === null &&
  step.gaps.length === 0 &&
  step.asks.length === 0 &&
  step.holds.length === 0 &&
  step.decisions.length === 0 &&
  step.agreed.length === 0 &&
  step.advance === null &&
  !step.reescalate &&
  step.reopen === null &&
  step.expire.length === 0 &&
  step.log.length === 0 &&
  step.push.length === 0;
