import {
  answerCrosses,
  askCrosses,
  crosses,
  isShareable,
  otherSeat,
  phaseTable,
  plan,
  planIsEmpty,
  rankObjects,
  revealedAnswers,
  revealedClaims,
  revealedGaps,
  revealedStances,
  sharedReaders,
  stanceIdOf,
} from '../domain';
import type {
  AccountId,
  AgentView,
  AnswerView,
  AskView,
  BreakoutSummary,
  BriefItemView,
  ClaimView,
  CollabBase,
  CollabId,
  CollabState,
  CrossingDecision,
  DecisionView,
  EvidenceObject,
  GapView,
  HoldItemKind,
  HoldView,
  LogView,
  NoBreakoutView,
  ObjectId,
  ObjectRefView,
  PanelBase,
  PanelView,
  PersonaId,
  PhaseSummary,
  PositionView,
  QueryResult,
  Readers,
  RevealedBase,
  RevealedClaim,
  SeatId,
  SeatView,
  StanceView,
  TurnId,
  TurnView,
  WaitingDecisionSummary,
} from '../domain';
import type { Actor, CollabInput } from './api';
import type { Core, DayBudget } from './core';
import { decisionOfGap, deciderName, ownerName } from './decision';
import {
  actingSeat,
  inviteeOf,
  isOwner,
  isParticipant,
  lensesComplete,
  ownsDecisionAsAccount,
} from './seats';

const personas: readonly { readonly persona: PersonaId; readonly displayName: string }[] = [
  { persona: 'alex', displayName: 'Alex' },
  { persona: 'sam', displayName: 'Sam' },
];

/** The read queries over stored state, each built for one viewer. */
export interface Queries {
  panel(input: {
    readonly workItemKey: string;
    readonly collabId: CollabId | null;
    readonly actor: Actor;
  }): Promise<PanelView>;
  agentView(input: CollabInput & { readonly turnId: TurnId }): Promise<QueryResult<AgentView>>;
  log(input: CollabInput): Promise<QueryResult<LogView>>;
  phase(input: {
    readonly workItemKey: string;
    readonly accountId: AccountId;
  }): Promise<readonly PhaseSummary[]>;
  waitingDecisions(input: {
    readonly accountId: AccountId;
  }): Promise<readonly WaitingDecisionSummary[]>;
}

const notAllowed = <T>(message: string): QueryResult<T> => ({
  ok: false,
  error: { code: 'not-allowed', message, retryAt: null },
});

const notFound = <T>(): QueryResult<T> => ({
  ok: false,
  error: { code: 'not-found', message: 'No such breakout.', retryAt: null },
});

const objectsFor = (state: CollabState, viewer: SeatId | null) => {
  const readers = new Map<ObjectId, Readers>();
  const readersOf = (objectId: ObjectId): Readers => {
    const known = readers.get(objectId);
    if (known !== undefined) return known;
    const found = sharedReaders(state, objectId);
    readers.set(objectId, found);
    return found;
  };
  const rowOf = (objectId: ObjectId): EvidenceObject | undefined => {
    const rows = state.evidence.filter(
      (row) => row.collabId === state.collab.id && row.objectId === objectId,
    );
    return rows.find((row) => row.seat === viewer) ?? rows[0];
  };
  const ref = (objectId: ObjectId): ObjectRefView => {
    const row = rowOf(objectId);
    if (viewer === null || row === undefined || !readersOf(objectId)[viewer]) {
      return { kind: 'private' };
    }
    return {
      kind: 'object',
      objectId,
      objectKind: row.kind,
      title: row.title,
      url: row.sourceUrl,
    };
  };
  return { ref, rowOf };
};

const seatNamesOf = (state: CollabState): Readonly<Record<SeatId, string>> => ({
  A: state.seats.find((row) => row.seat === 'A')?.displayName ?? '',
  B: state.seats.find((row) => row.seat === 'B')?.displayName ?? '',
});

const summaryOf = (state: CollabState): BreakoutSummary => ({
  collabId: state.collab.id,
  phase: state.collab.phase,
  version: state.collab.version,
  kind: state.collab.kind,
  replayed: state.collab.replayed,
  seatNames: seatNamesOf(state),
  createdAt: state.collab.createdAt,
});

const actorName = (state: CollabState, actor: string): string => {
  if (actor === 'app') return 'Breakout Bubble';
  if (actor.startsWith('agent:')) {
    const seat = state.seats.find((row) => `agent:${row.seat}` === actor);
    return seat === undefined ? 'An agent' : `${seat.displayName}'s agent`;
  }
  return state.seats.find((row) => row.accountId === actor)?.displayName ?? 'Someone';
};

const turnViewOf = (
  state: CollabState,
  acting: SeatId | null,
  budget: DayBudget,
): readonly TurnView[] =>
  state.turns
    .filter((turn) => turn.collabId === state.collab.id)
    .map((turn) => ({
      turnId: turn.id,
      seat: turn.seat,
      kind: turn.kind,
      status: turn.status,
      attempts: turn.attempts,
      route: turn.route,
      errorCode: turn.errorCode,
      retry:
        turn.status === 'failed'
          ? {
              allowed: acting !== null && budget.startsLeft > 0,
              availableAt: budget.startsLeft > 0 ? null : budget.resetsAt,
            }
          : null,
      quota:
        turn.status === 'waiting_quota' && turn.waitingSince !== null
          ? { waitingSince: turn.waitingSince, resumesAt: budget.resetsAt }
          : null,
      canSeeInputs: turn.status === 'done' && acting !== null,
    }));

const holdViewOf = (
  state: CollabState,
  acting: SeatId | null,
  itemKind: HoldItemKind,
  itemId: string,
  decision: CrossingDecision | undefined,
): HoldView | null => {
  const row = state.holds.find(
    (hold) =>
      hold.collabId === state.collab.id && hold.itemKind === itemKind && hold.itemId === itemId,
  );
  if (row === undefined) return null;
  const owns =
    row.status === 'held' &&
    acting === row.seat &&
    !phaseTable[state.collab.phase].terminal &&
    decision !== undefined &&
    isShareable(decision);
  return { status: row.status, canShare: owns, canDecline: owns };
};

const answersOf = (
  state: CollabState,
  acting: SeatId | null,
  ref: (objectId: ObjectId) => ObjectRefView,
  gapId: string,
): readonly AnswerView[] =>
  revealedAnswers(state)
    .filter((item) => item.ask.gapId === gapId)
    .toSorted((left, right) => left.ask.id.localeCompare(right.ask.id))
    .map((item): AnswerView => {
      const { ask } = item;
      const hold = holdViewOf(state, acting, 'answer', ask.id, item.decision);
      return acting === ask.toSeat || (acting !== null && answerCrosses(state, item))
        ? {
            askId: ask.id,
            hold,
            visibility: 'visible',
            text: item.answer,
            citations: ask.citations.map(ref),
          }
        : { askId: ask.id, hold, visibility: 'withheld' };
    });

const asksOf = (state: CollabState, acting: SeatId | null): readonly AskView[] =>
  state.asks
    .filter((ask) => ask.collabId === state.collab.id)
    .toSorted((left, right) => left.id.localeCompare(right.id))
    .map((ask) => ({
      id: ask.id,
      fromSeat: ask.fromSeat,
      toSeat: ask.toSeat,
      gapId: ask.gapId,
      status: ask.status,
      question:
        acting === ask.fromSeat || (acting !== null && askCrosses(state, ask))
          ? { visibility: 'visible', text: ask.question }
          : { visibility: 'withheld' },
    }));

const gapsOf = (
  state: CollabState,
  actor: Actor,
  acting: SeatId | null,
  ref: (objectId: ObjectId) => ObjectRefView,
): readonly GapView[] =>
  revealedGaps(state).map(({ gap, decision }): GapView => {
    const waitsOn = decisionOfGap(state, gap.id);
    const common = {
      id: gap.id,
      raisedBy: gap.raisedBy,
      status: gap.status,
      dismissedReason: gap.dismissedReason,
      canDismiss:
        state.collab.phase === 'escalated' &&
        gap.status === 'open' &&
        waitsOn !== undefined &&
        waitsOn.status !== 'decided' &&
        isOwner(state, actor, waitsOn.owner),
      hold: holdViewOf(state, acting, 'gap', gap.id, decision),
      answers: answersOf(state, acting, ref, gap.id),
    };
    const key = {
      collabId: state.collab.id,
      itemKind: 'gap',
      itemId: gap.id,
      owner: gap.raisedBy,
    } as const;
    const targetsPeerClaim = state.positions.some(
      (position) =>
        position.collabId === state.collab.id &&
        position.seat === otherSeat(gap.raisedBy) &&
        position.claims.some((claim) => claim.id === gap.targetClaim),
    );
    const seen =
      acting === gap.raisedBy ||
      (acting !== null &&
        state.collab.revealedAt !== null &&
        targetsPeerClaim &&
        crosses(decision, state.holds, key));
    return seen
      ? {
          ...common,
          visibility: 'visible',
          targetClaimId: gap.targetClaim,
          text: gap.text,
          citations: gap.citations.map(ref),
          severity: gap.severity,
          needsJudgement: gap.needsJudgement,
        }
      : { ...common, visibility: 'withheld' };
  });

const seenBy = (state: CollabState, acting: SeatId | null, item: RevealedClaim): boolean => {
  if (acting === item.seat) return true;
  if (acting === null || state.collab.revealedAt === null) return false;
  const key = {
    collabId: state.collab.id,
    itemKind: 'claim',
    itemId: item.claim.id,
    owner: item.seat,
  } as const;
  return crosses(item.decision, state.holds, key);
};

const crossingCitations = (
  state: CollabState,
  acting: SeatId | null,
  seat: SeatId,
): ReadonlySet<ObjectId> =>
  new Set(
    revealedClaims(state)
      .filter((item) => item.seat === seat && seenBy(state, acting, item))
      .flatMap((item) => item.claim.citations),
  );

const positionsOf = (
  state: CollabState,
  acting: SeatId | null,
  ref: (objectId: ObjectId) => ObjectRefView,
): Readonly<Record<SeatId, PositionView>> => {
  const claims = revealedClaims(state);
  const stances = revealedStances(state);
  const stanceOf = (seat: SeatId): StanceView => {
    const item = stances.find((row) => row.seat === seat);
    const id = stanceIdOf(seat);
    const hold = holdViewOf(state, acting, 'claim', id, item?.decision);
    return item !== undefined && seenBy(state, acting, item)
      ? { id, hold, visibility: 'visible', text: item.claim.text }
      : { id, hold, visibility: 'withheld' };
  };
  const positionOf = (seat: SeatId): PositionView => {
    const position = state.positions.find(
      (row) => row.collabId === state.collab.id && row.seat === seat,
    );
    return {
      seat,
      stance: stanceOf(seat),
      sealedAt: position?.sealedAt ?? state.collab.revealedAt ?? state.collab.createdAt,
      claims: claims
        .filter((item) => item.seat === seat)
        .map((item): ClaimView => {
          const { claim } = item;
          const hold = holdViewOf(state, acting, 'claim', claim.id, item.decision);
          return seenBy(state, acting, item)
            ? {
                id: claim.id,
                hold,
                visibility: 'visible',
                text: claim.text,
                citations: claim.citations.map(ref),
              }
            : { id: claim.id, hold, visibility: 'withheld' };
        }),
    };
  };
  return { A: positionOf('A'), B: positionOf('B') };
};

const decisionsOf = (state: CollabState, actor: Actor): readonly DecisionView[] =>
  state.decisions
    .filter((row) => row.collabId === state.collab.id)
    .map((row) => {
      const seat = 'seat' in row.owner ? row.owner.seat : null;
      const owns = isOwner(state, actor, row.owner);
      const pending = state.collab.phase === 'escalated' && row.status !== 'decided' && owns;
      return {
        id: row.id,
        title: row.title,
        owner: { seat, displayName: ownerName(state, row.owner), isViewer: owns },
        positions: row.positions,
        gapIds: row.gapIds,
        status: row.status,
        choice: row.choice,
        ownText: row.ownText,
        decidedBy: deciderName(state, row),
        decidedAt: row.decidedAt,
        reassignedFrom: row.reassignedFrom === null ? null : ownerName(state, row.reassignedFrom),
        reopenReason: row.reopenReason,
        canDecide: pending,
        canReassign: pending && row.reassignedFrom === null,
        canReopen: false,
      };
    });

/** Builds the read queries over the shared core. */
export const createQueries = (core: Core): Queries => {
  const { store } = core;

  const participantStates = async (accountId: AccountId): Promise<readonly CollabState[]> => {
    const collabs = await store.findCollabs({ participant: accountId });
    const states = await Promise.all(collabs.map((collab) => store.load(collab.id)));
    return states.filter((state): state is CollabState => state !== null);
  };

  const viewerStates = async (accountId: AccountId): Promise<readonly CollabState[]> => {
    const owned = await store.findCollabs({ decisionOwner: accountId });
    const participating = await participantStates(accountId);
    const known = new Set(participating.map((state) => state.collab.id));
    const extra = await Promise.all(
      owned.filter((collab) => !known.has(collab.id)).map((collab) => store.load(collab.id)),
    );
    return [
      ...participating,
      ...extra.filter((state): state is CollabState => state !== null),
    ].toSorted((left, right) => left.collab.createdAt.localeCompare(right.collab.createdAt));
  };

  const collabView = (
    state: CollabState,
    actor: Actor,
    base: PanelBase,
    budget: DayBudget,
  ): PanelView => {
    const { collab } = state;
    const acting = actingSeat(state, actor);
    const { ref, rowOf } = objectsFor(state, acting);
    const seatView = (seat: SeatId): SeatView => {
      const row = state.seats.find((candidate) => candidate.seat === seat);
      return {
        seat,
        kind: row?.kind ?? 'account',
        displayName: row?.displayName ?? '',
        persona: row?.persona ?? null,
        domain: row?.domain ?? null,
        actable: row !== undefined && row.accountId === actor.accountId,
        cardStatus: row?.cardStatus ?? null,
      };
    };
    const common: CollabBase = {
      ...base,
      viewer: { accountId: actor.accountId, actingAs: acting },
      collabId: collab.id,
      version: collab.version,
      kind: collab.kind,
      replayed: collab.replayed,
      scenarioId: collab.scenarioId,
      initiatorSeat: collab.initiatorSeat,
      seats: { A: seatView('A'), B: seatView('B') },
      createdAt: collab.createdAt,
      turns: turnViewOf(state, acting, budget),
      canWithdraw:
        collab.kind === 'real' && collab.phase === 'invited' && acting === collab.initiatorSeat,
      canWatchReplay: false,
      canSeeLog: acting !== null,
    };
    if (collab.phase === 'invited') {
      const canAnswer = collab.kind === 'real' && acting === inviteeOf(state);
      return { ...common, phase: 'invited', canAccept: canAnswer, canDecline: canAnswer };
    }
    if (collab.phase === 'declined' || collab.phase === 'withdrawn') {
      return { ...common, phase: collab.phase };
    }
    const workItemId: ObjectId = `jira:${collab.workItemKey}`;
    const workItemRow = rowOf(workItemId);
    const items = state.briefItems.filter((item) => item.collabId === collab.id);
    const statusOf = new Map(items.map((item) => [item.objectId, item.status]));
    const ranked = rankObjects(
      {
        workItemKey: collab.workItemKey,
        title: workItemRow?.title ?? '',
        excerpt: workItemRow?.excerpt ?? '',
      },
      state.evidence.filter(
        (row) =>
          row.collabId === collab.id &&
          row.seat === collab.initiatorSeat &&
          statusOf.has(row.objectId),
      ),
    );
    const brief: readonly BriefItemView[] = ranked.map((row) => ({
      object: ref(row.objectId),
      status: statusOf.get(row.objectId) ?? 'withheld',
      linkedToWorkItem: row.linkedToWorkItem,
    }));
    const briefed = { ...common, workItem: ref(workItemId), brief };
    if (collab.phase === 'briefing') {
      const canEdit = acting === collab.initiatorSeat && lensesComplete(state);
      return { ...briefed, phase: 'briefing', canEditBrief: canEdit, canApprove: canEdit };
    }
    if (collab.phase === 'sealing') {
      const sealed = (seat: SeatId): boolean =>
        state.positions.some((row) => row.collabId === collab.id && row.seat === seat);
      return { ...briefed, phase: 'sealing', sealed: { A: sealed('A'), B: sealed('B') } };
    }
    const revealed: RevealedBase = {
      ...briefed,
      revealedAt: collab.revealedAt ?? collab.createdAt,
      echo: { detected: collab.echo, mode: collab.echo ? 'devils-advocate' : 'normal' },
      positions: positionsOf(state, acting, ref),
      gaps: gapsOf(state, actor, acting, ref),
      asks: asksOf(state, acting),
    };
    if (collab.phase === 'reviewing') return { ...revealed, phase: 'reviewing' };
    const decisions = decisionsOf(state, actor);
    if (collab.phase === 'escalated') return { ...revealed, phase: 'escalated', decisions };
    const page =
      collab.pageId === null
        ? collab.phase === 'closed'
          ? ({ status: 'skipped' } as const)
          : ({ status: 'pending' } as const)
        : ({
            status: 'published',
            url: `/wiki/pages/viewpage.action?pageId=${collab.pageId}`,
            version: collab.pageVersion ?? 1,
          } as const);
    if (collab.phase === 'recording') return { ...revealed, phase: 'recording', decisions, page };
    return {
      ...revealed,
      phase: 'closed',
      decisions,
      page,
      closedAt: collab.closedAt ?? collab.createdAt,
    };
  };

  const panel: Queries['panel'] = async ({ workItemKey, collabId, actor }) => {
    const budget = await core.budget();
    const states = (await viewerStates(actor.accountId)).filter(
      (state) => state.collab.workItemKey === workItemKey,
    );
    const base: PanelBase = {
      workItemKey,
      viewer: { accountId: actor.accountId, actingAs: null },
      breakouts: states.map(summaryOf),
      budget: {
        startsPerDay: budget.startsPerDay,
        startsLeft: budget.startsLeft,
        resetsAt: budget.resetsAt,
      },
    };
    const none: NoBreakoutView = {
      ...base,
      phase: 'none',
      start: {
        allowed: budget.startsLeft > 0,
        blockedBy: budget.startsLeft > 0 ? null : 'budget-spent',
        personas,
      },
    };
    if (collabId === null) return none;
    let state = await store.load(collabId);
    if (
      state === null ||
      state.collab.workItemKey !== workItemKey ||
      (!isParticipant(state, actor) && !ownsDecisionAsAccount(state, actor))
    ) {
      return none;
    }
    if (!planIsEmpty(plan(state, core.now()))) {
      state = (await core.ensureFollowUps(collabId)) ?? state;
    }
    return collabView(state, actor, base, budget);
  };

  const agentView: Queries['agentView'] = async (input) => {
    const state = await store.load(input.collabId);
    if (state === null || !isParticipant(state, input.actor)) return notFound();
    const turn = state.turns.find((row) => row.id === input.turnId);
    if (turn === undefined) return notFound();
    const acting = actingSeat(state, input.actor);
    if (turn.status !== 'done' || acting === null) {
      return notAllowed('This turn has no inputs to show you.');
    }
    const { ref } = objectsFor(state, acting);
    const kindOf = (objectId: ObjectId) =>
      state.evidence.find(
        (row) =>
          row.collabId === state.collab.id && row.objectId === objectId && row.seat === turn.seat,
      )?.kind ??
      state.evidence.find((row) => row.collabId === state.collab.id && row.objectId === objectId)
        ?.kind ??
      'page';
    const seen = turn.objectIds.map((objectId) => ({
      kind: kindOf(objectId),
      object: ref(objectId),
    }));
    const order = (kind: string): number => (kind === 'card' ? 0 : kind === 'memory' ? 1 : 2);
    return {
      ok: true,
      value: {
        collabId: state.collab.id,
        turnId: turn.id,
        seat: turn.seat,
        kind: turn.kind,
        route: turn.route,
        tokensIn: turn.tokensIn,
        tokensOut: turn.tokensOut,
        objects: seen.toSorted((left, right) => order(left.kind) - order(right.kind)),
      },
    };
  };

  const log: Queries['log'] = async (input) => {
    const state = await store.load(input.collabId);
    if (state === null || !isParticipant(state, input.actor)) return notFound();
    const acting = actingSeat(state, input.actor);
    if (acting === null) return notAllowed('Act as a seat of this breakout to read its log.');
    const { ref } = objectsFor(state, acting);
    const peer = otherSeat(acting);
    const peerCitations =
      peer === null ? new Set<ObjectId>() : crossingCitations(state, acting, peer);
    const byPeer = (actor: string): boolean =>
      actor.startsWith('agent:') && actor !== `agent:${acting}`;
    return {
      ok: true,
      value: {
        collabId: state.collab.id,
        entries: state.log
          .filter((entry) => !byPeer(entry.actor) || state.collab.revealedAt !== null)
          .map((entry) => ({
            id: entry.id,
            at: entry.at,
            actor: actorName(state, entry.actor),
            effect: entry.effect,
            objects: (byPeer(entry.actor)
              ? entry.objectIds.filter((objectId) => peerCitations.has(objectId))
              : entry.objectIds
            ).map(ref),
            refId: entry.refId,
          })),
      },
    };
  };

  const phase: Queries['phase'] = async ({ workItemKey, accountId }) =>
    (await participantStates(accountId))
      .filter((state) => state.collab.workItemKey === workItemKey)
      .map((state) => ({
        collabId: state.collab.id,
        workItemKey,
        phase: state.collab.phase,
        version: state.collab.version,
        kind: state.collab.kind,
        replayed: state.collab.replayed,
        seatNames: seatNamesOf(state),
        next: phaseTable[state.collab.phase].next,
      }));

  const waitingDecisions: Queries['waitingDecisions'] = async ({ accountId }) => {
    const owned = await store.findCollabs({ decisionOwner: accountId });
    const states = [
      ...(await participantStates(accountId)),
      ...(await Promise.all(owned.map((collab) => store.load(collab.id)))).filter(
        (state): state is CollabState => state !== null,
      ),
    ];
    const seen = new Set<string>();
    return states.flatMap((state) =>
      state.decisions
        .filter((decision) => decision.collabId === state.collab.id)
        .filter((decision) => decision.status !== 'decided' && state.collab.phase === 'escalated')
        .filter(({ owner }) =>
          'accountId' in owner
            ? owner.accountId === accountId
            : state.seats.some((seat) => seat.seat === owner.seat && seat.accountId === accountId),
        )
        .filter((decision) => {
          const key = `${state.collab.id}:${decision.id}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .map((decision) => ({
          collabId: state.collab.id,
          workItemKey: state.collab.workItemKey,
          decisionId: decision.id,
          title: decision.title,
          since: state.collab.revealedAt ?? state.collab.createdAt,
        })),
    );
  };

  return { panel, agentView, log, phase, waitingDecisions };
};
