import type { NextStep } from './panel';
import { crossing } from './sharing';
import type { CrossingDecision } from './sharing';
import type {
  Claim,
  CollabId,
  CollabState,
  Gap,
  Hold,
  HoldItemKind,
  IsoTime,
  NewLogEntry,
  ObjectId,
  Phase,
  Position,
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
  reviewing: { terminal: false, turns: ['review'], next: 'agents' },
  escalated: { terminal: false, turns: [], next: 'decisions' },
  recording: { terminal: false, turns: [], next: 'recording' },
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

/** A fresh outbox row: queued, no attempt, no lease and no push yet. */
export const queuedTurn = (
  collabId: CollabId,
  kind: 'position' | 'review',
  seat: SeatId,
): Turn => ({
  id: turnIdOf(collabId, kind, seat),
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

/** Whether a turn's result is stored: the `position` row of a position turn's collab and seat, or the `review` row of a review turn's. */
export const storedResult = (state: CollabState, turn: Turn): boolean => {
  const rows: readonly { readonly collabId: CollabId; readonly seat: SeatId }[] =
    turn.kind === 'position' ? state.positions : turn.kind === 'review' ? state.reviews : [];
  return rows.some((row) => row.collabId === turn.collabId && row.seat === turn.seat);
};

/** The reveal statement's values: the time and the echo flag it writes with the phase change. */
export interface RevealStep {
  readonly revealedAt: IsoTime;
  readonly echo: boolean;
}

/** What should exist next for one collab, from its stored state alone (Flow 9, step 4). */
export interface Plan {
  /** Missing turns, inserted with `INSERT IGNORE`. */
  readonly insertTurns: readonly Turn[];
  /** Turns waiting for quota since a UTC day that has ended: back to `queued`. */
  readonly resumeTurns: readonly Turn[];
  /** Failed turns whose result is stored: to `done`, after their log entry. Under READ COMMITTED a write that fails a turn can commit beside the insert of its result, since each guard reads a row the other writes without locking it. */
  readonly repairTurns: readonly Turn[];
  /** The conditional move from `sealing` to `reviewing`, once both positions are sealed and both position turns are done. */
  readonly reveal: RevealStep | null;
  /** Missing `gap` rows, each derived from its seat's one stored review by index. */
  readonly gaps: readonly Gap[];
  /** Missing `hold` rows of revealed claims, stances and stored gaps that crossing holds, written only after the reveal. */
  readonly holds: readonly Hold[];
  /** The conditional move from `reviewing` to `escalated`, once both reviews are stored, both review turns are done and every gap is derived. */
  readonly escalate: boolean;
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
        refId: position.turnId,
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
  }
  const logged = new Set(state.log.map((row) => row.effectKey));
  return entries.filter((row) => !logged.has(row.effectKey));
};

/**
 * What should exist next for one collab (architecture.md, Flow 9, step 4), from its stored state and
 * the time alone, so a crash anywhere converges on the next delivery or command:
 *
 * - In `sealing`, a position turn per seat; in `reviewing`, a review turn per seat.
 * - The reveal, once both positions are stored and both position turns are done.
 * - The gap rows of each stored review, by index, so a crash between the review insert and the
 *   gaps re-derives the same rows from the same reply.
 * - After the reveal, a `held` hold row for each revealed claim, stance and stored gap that
 *   `crossing` holds; until it is written, views fail closed on `crossing` itself.
 * - The move to `escalated`, once both reviews are stored, both review turns are done and every gap
 *   is derived.
 * - Each log entry the state implies and the log lacks (fix A).
 * - Turns waiting for quota since an ended UTC day, back to `queued`.
 * - Failed turns whose result is stored, to `done`.
 * - A push for each queued turn whose push has lapsed and each running turn whose lease expired.
 */
export const plan = (state: CollabState, now: IsoTime): Plan => {
  const { collab } = state;
  const turns = state.turns.filter((turn) => turn.collabId === collab.id);
  const insertTurns = phaseTable[collab.phase].turns
    .filter((kind) => kind === 'position' || kind === 'review')
    .flatMap((kind) => seats.map((seat) => queuedTurn(collab.id, kind, seat)))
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
  const reveal: RevealStep | null =
    collab.phase === 'sealing' &&
    seats.every((seat) => positionOf(seat) !== undefined && positionTurnDone(seat))
      ? { revealedAt: now, echo: false }
      : null;

  const revealed = collab.revealedAt !== null;
  const storedGapIds = new Set(
    state.gaps.filter((gap) => gap.collabId === collab.id).map((gap) => gap.id),
  );
  const gaps = revealed ? reviewGaps(state).filter((gap) => !storedGapIds.has(gap.id)) : [];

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
  const escalate =
    collab.phase === 'reviewing' &&
    gaps.length === 0 &&
    seats.every((seat) => reviewOf(seat) !== undefined && reviewTurnDone(seat));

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
    holds,
    escalate,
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
  step.holds.length === 0 &&
  !step.escalate &&
  step.log.length === 0 &&
  step.push.length === 0;
