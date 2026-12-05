import { buildBrief, phaseTable, storedResult } from '../domain';
import type {
  AcceptLenses,
  ApproveLenses,
  Collab,
  CollabState,
  CommandResult,
  EvidenceObject,
  IsoTime,
  LensObject,
  LensReads,
  ObjectId,
  OpenLenses,
  OtherSeat,
  Phase,
  PersonaId,
  ReaderCheck,
  Readers,
  Seat,
  SeatId,
  SeatKind,
  SeededHistory,
  TurnId,
} from '../domain';
import type { Actor, CollabInput } from './api';
import { refused, succeeded } from './core';
import type { Core } from './core';
import { readMemory } from './memory';
import type { MemoryItem, MemorySeat } from './memory';
import { actingSeat, inviteeOf, lensesComplete } from './seats';

const otherPersona: Readonly<Record<PersonaId, PersonaId>> = { alex: 'sam', sam: 'alex' };

const phaseOrder: readonly Phase[] = [
  'invited',
  'briefing',
  'sealing',
  'reviewing',
  'escalated',
  'recording',
  'closed',
];

const isPast = (phase: Phase, step: Phase): boolean =>
  phaseOrder.includes(phase) && phaseOrder.indexOf(phase) > phaseOrder.indexOf(step);

const activeKeyOf = (workItemKey: string, actor: Actor, other: OtherSeat): string => {
  const pair =
    other.kind === 'persona'
      ? [`${otherPersona[other.persona]}@${actor.accountId}`, `${other.persona}@${actor.accountId}`]
      : [actor.accountId, other.accountId];
  return [workItemKey, ...pair.toSorted()].join(':');
};

const failureCode = (error: unknown): string =>
  error instanceof Error && /^[a-z0-9:-]{1,64}$/.test(error.message)
    ? error.message
    : 'lens-read-failed';

const evidenceRows = (
  collabId: string,
  seat: SeatId,
  objects: readonly LensObject[],
  readers: (object: LensObject) => Readers,
  fetchedAt: IsoTime,
): EvidenceObject[] => {
  const seen = new Set<ObjectId>();
  return objects.flatMap((object) => {
    if (seen.has(object.objectId)) return [];
    seen.add(object.objectId);
    return [
      {
        collabId,
        seat,
        objectId: object.objectId,
        seedKey: object.seedKey,
        kind: object.kind,
        title: object.title,
        excerpt: object.excerpt,
        sourceUrl: object.sourceUrl,
        linkedToWorkItem: object.linkedToWorkItem,
        restricted: object.restricted,
        parentWorkItemKey: object.parentWorkItemKey,
        readers: readers(object),
        fetchedAt,
      },
    ];
  });
};

const both: Readers = { A: true, B: true };
const ownOnly = (seat: SeatId): Readers => ({ A: seat === 'A', B: seat === 'B' });
const withOther = (seat: SeatId, readable: readonly ObjectId[]) => (object: LensObject) =>
  readable.includes(object.objectId) ? both : ownOnly(seat);

const seatEvidence = (
  collabId: string,
  seat: SeatId,
  workItem: LensObject | null,
  lens: readonly LensObject[],
  memory: readonly MemoryItem[],
  readers: (object: LensObject) => Readers,
  at: IsoTime,
): EvidenceObject[] => {
  const memoryReaders = new Map(memory.map((item) => [item.object.objectId, item.readers]));
  return evidenceRows(
    collabId,
    seat,
    [
      ...(workItem === null ? [] : [workItem]),
      ...lens.filter((object) => object.kind === 'card'),
      ...memory.map((item) => item.object),
      ...lens.filter((object) => object.kind !== 'card'),
    ],
    (object) =>
      (object.objectId === workItem?.objectId ? null : memoryReaders.get(object.objectId)) ??
      readers(object),
    at,
  );
};

interface OpenRows {
  readonly collab: Collab;
  readonly seats: readonly Seat[];
  readonly evidence: readonly EvidenceObject[];
}

const openRows = (
  id: string,
  activeKey: string,
  workItemKey: string,
  actor: Actor,
  lenses: OpenLenses,
  memory: Readonly<Record<SeatId, readonly MemoryItem[]>>,
  at: IsoTime,
  initiatorKind: SeatKind,
): OpenRows => {
  const collab: Collab = {
    id,
    workItemKey,
    activeKey,
    kind: lenses.kind,
    replayed: false,
    scenarioId: lenses.kind === 'demo' ? lenses.scenarioId : null,
    assignee: lenses.assignee,
    initiatorSeat: 'A',
    phase: lenses.kind === 'demo' ? 'briefing' : 'invited',
    version: 1,
    echo: false,
    revealedAt: null,
    closedAt: null,
    pageId: null,
    pageVersion: null,
    reopenDecisionId: null,
    reopenReason: null,
    createdAt: at,
  };
  if (lenses.kind === 'demo') {
    const seatOf = (seat: SeatId, persona: typeof lenses.initiator): Seat => ({
      collabId: id,
      seat,
      kind: 'persona',
      persona: persona.persona,
      accountId: actor.accountId,
      displayName: persona.displayName,
      domain: persona.domain,
      cardStatus: persona.lens.cardStatus,
    });
    const lensOf = (seat: SeatId, persona: typeof lenses.initiator): EvidenceObject[] =>
      seatEvidence(
        id,
        seat,
        lenses.workItem,
        persona.lens.objects,
        memory[seat],
        (object) =>
          object.objectId === lenses.workItem.objectId
            ? both
            : withOther(seat, persona.readableByOther)(object),
        at,
      );
    return {
      collab,
      seats: [seatOf('A', lenses.initiator), seatOf('B', lenses.other)],
      evidence: [...lensOf('A', lenses.initiator), ...lensOf('B', lenses.other)],
    };
  }
  return {
    collab,
    seats: [
      {
        collabId: id,
        seat: 'A',
        kind: initiatorKind,
        persona: null,
        accountId: actor.accountId,
        displayName: lenses.initiator.displayName,
        domain: null,
        cardStatus: lenses.initiator.lens.cardStatus,
      },
      {
        collabId: id,
        seat: 'B',
        kind: 'account',
        persona: null,
        accountId: lenses.other.accountId,
        displayName: lenses.other.displayName,
        domain: null,
        cardStatus: null,
      },
    ],
    evidence: seatEvidence(
      id,
      'A',
      lenses.workItem,
      lenses.initiator.lens.objects,
      memory.A,
      () => ownOnly('A'),
      at,
    ),
  };
};

const checksOf = (state: CollabState, seat: SeatId): ReaderCheck[] =>
  state.evidence
    .filter((row) => row.collabId === state.collab.id && row.seat === seat)
    .map(({ objectId, restricted, parentWorkItemKey }) => ({
      objectId,
      restricted,
      parentWorkItemKey,
    }));

/** The commands of Flows 2, 3 and 9 that this engine runs: each a short series of single statements, safe to repeat. */
export interface Commands {
  openCollab(input: {
    readonly workItemKey: string;
    readonly actor: Actor;
    readonly other: OtherSeat;
    readonly readLenses: LensReads['readForOpen'];
    readonly mcp?: boolean;
  }): Promise<CommandResult>;
  acceptInvite(
    input: CollabInput & {
      readonly readLenses: LensReads['readForAccept'];
      readonly mcp?: boolean;
    },
  ): Promise<CommandResult>;
  declineInvite(input: CollabInput): Promise<CommandResult>;
  withdraw(input: CollabInput): Promise<CommandResult>;
  approveBrief(
    input: CollabInput & {
      readonly removedObjectIds: readonly ObjectId[];
      readonly readLenses: LensReads['readForApprove'];
    },
  ): Promise<CommandResult>;
  retryTurn(input: CollabInput & { readonly turnId: TurnId }): Promise<CommandResult>;
}

/** Builds the commands over the shared core and the scenarios' seeded history, which `openCollab` merges into each persona seat's memory. */
export const createCommands = (core: Core, seededHistory: SeededHistory): Commands => {
  const { store } = core;

  const settle = async (collabId: string, fallback: Collab): Promise<CommandResult> => {
    const state = await core.ensureFollowUps(collabId);
    return succeeded(state?.collab ?? fallback);
  };

  const joinExisting = async (activeKey: string): Promise<CommandResult | null> => {
    const [found] = await store.findCollabs({ activeKey });
    return found === undefined ? null : settle(found.id, found);
  };

  const loadFor = async (
    input: CollabInput,
  ): Promise<{ state: CollabState; seat: SeatId | null } | CommandResult> => {
    const state = await store.load(input.collabId);
    if (state === null) return refused('not-found', 'No such breakout.');
    return { state, seat: actingSeat(state, input.actor) };
  };

  const moveFrom = async (
    state: CollabState,
    from: Phase,
    to: Phase,
    clearKey: boolean,
  ): Promise<boolean> => {
    const moved = await store.update(
      'collab',
      { id: state.collab.id, phase: from },
      clearKey
        ? { phase: to, version: { add: 1 }, activeKey: null }
        : { phase: to, version: { add: 1 } },
    );
    return moved > 0;
  };

  const finish = async (collabId: string, fallback: Collab, moved: boolean) => {
    const state = await core.ensureFollowUps(collabId);
    if (moved && state !== null) await core.notify(state.collab);
    return succeeded(state?.collab ?? fallback);
  };

  const openMemory = async (
    actor: Actor,
    lenses: OpenLenses,
  ): Promise<Readonly<Record<SeatId, readonly MemoryItem[]>>> => {
    if (lenses.kind === 'real') {
      const seat: MemorySeat = {
        kind: 'account',
        seat: 'A',
        accountId: actor.accountId,
        other: lenses.other.accountId,
      };
      return { A: await readMemory(store, seededHistory, seat, new Map()), B: [] };
    }
    const links = new Map(
      [lenses.workItem, ...lenses.initiator.lens.objects, ...lenses.other.lens.objects].flatMap(
        (object) => (object.seedKey === null ? [] : [[object.seedKey, object.sourceUrl] as const]),
      ),
    );
    const personaSeat = (seat: SeatId, persona: PersonaId): MemorySeat => ({
      kind: 'persona',
      seat,
      persona,
      other: otherPersona[persona],
      scenarioId: lenses.scenarioId,
      player: actor.accountId,
    });
    const [A, B] = await Promise.all([
      readMemory(store, seededHistory, personaSeat('A', lenses.initiator.persona), links),
      readMemory(store, seededHistory, personaSeat('B', lenses.other.persona), links),
    ]);
    return { A, B };
  };

  const openCollab: Commands['openCollab'] = async ({
    workItemKey,
    actor,
    other,
    readLenses,
    mcp = false,
  }) => {
    if (mcp && other.kind === 'persona') {
      return refused('invalid-input', 'Only a real breakout can seat an outside MCP client.');
    }
    if (other.kind === 'account' && other.accountId === actor.accountId) {
      return refused('invalid-input', 'A breakout needs two different people.');
    }
    const activeKey = activeKeyOf(workItemKey, actor, other);
    const existing = await joinExisting(activeKey);
    if (existing !== null) return existing;
    const budget = await core.budget();
    if (budget.startsLeft <= 0) {
      return refused('budget-spent', "The site's breakouts for today are spent.", budget.resetsAt);
    }
    let lenses: OpenLenses;
    try {
      lenses = await readLenses({ workItemKey, initiator: actor.accountId, other });
    } catch (error) {
      return refused('unavailable', failureCode(error));
    }
    if (
      (lenses.kind === 'demo') !== (other.kind === 'persona') ||
      (lenses.kind === 'demo' &&
        other.kind === 'persona' &&
        (lenses.other.persona !== other.persona ||
          lenses.initiator.persona !== otherPersona[other.persona]))
    ) {
      return refused('invalid-input', 'The lens read does not match the seats asked for.');
    }
    const memory = await openMemory(actor, lenses);
    if (!(await core.takeStart())) {
      return refused('budget-spent', "The site's breakouts for today are spent.", budget.resetsAt);
    }
    const rows = openRows(
      core.newId(),
      activeKey,
      workItemKey,
      actor,
      lenses,
      memory,
      core.now(),
      mcp ? 'mcp' : 'account',
    );
    await store.insert('seat', rows.seats);
    await store.insert('evidence', rows.evidence);
    if (lenses.kind === 'demo') {
      await store.insert(
        'brief_item',
        buildBrief({ collab: rows.collab, evidence: rows.evidence }),
      );
    }
    if ((await store.insert('collab', [rows.collab])) === 0) {
      await core.refundStart();
      return (
        (await joinExisting(activeKey)) ??
        refused('conflict', 'Another breakout took this pair of seats; try again.')
      );
    }
    return finish(rows.collab.id, rows.collab, true);
  };

  const acceptInvite: Commands['acceptInvite'] = async (input) => {
    const loaded = await loadFor(input);
    if (!('state' in loaded)) return loaded;
    const { state, seat } = loaded;
    const invitee = inviteeOf(state);
    if (input.mcp === true && state.collab.kind !== 'real') {
      return refused('invalid-input', 'Only a real breakout can seat an outside MCP client.');
    }
    if (state.collab.kind !== 'real' || seat !== invitee) {
      return refused('not-allowed', 'Only the invited person can accept.');
    }
    const inviteeSeat = state.seats.find((row) => row.seat === invitee);
    const { phase } = state.collab;
    const pending =
      phase === 'invited' || (phase === 'briefing' && inviteeSeat?.cardStatus === null);
    if (!pending) {
      return isPast(phase, 'invited')
        ? settle(state.collab.id, state.collab)
        : refused('wrong-phase', 'This invitation is no longer open.');
    }
    let lenses: AcceptLenses;
    try {
      lenses = await input.readLenses({
        workItemKey: state.collab.workItemKey,
        invitee: input.actor.accountId,
        initiatorObjects: checksOf(state, state.collab.initiatorSeat),
      });
    } catch (error) {
      return refused('unavailable', failureCode(error));
    }
    const memory = await readMemory(
      store,
      seededHistory,
      {
        kind: 'account',
        seat: invitee,
        accountId: input.actor.accountId,
        other:
          state.seats.find((row) => row.seat === state.collab.initiatorSeat)?.accountId ?? null,
      },
      new Map(),
    );
    const moved = phase === 'invited' && (await moveFrom(state, 'invited', 'briefing', false));
    if (phase === 'invited' && !moved) {
      const now = await store.load(state.collab.id);
      if (now?.collab.phase !== 'briefing') {
        return refused('wrong-phase', 'This invitation is no longer open.');
      }
    }
    const at = core.now();
    const workItemId: ObjectId = `jira:${state.collab.workItemKey}`;
    const workItem = state.evidence.find(
      (row) => row.seat === state.collab.initiatorSeat && row.objectId === workItemId,
    );
    await store.insert('evidence', [
      ...(workItem === undefined
        ? []
        : [{ ...workItem, seat: invitee, readers: both, fetchedAt: at }]),
      ...seatEvidence(
        state.collab.id,
        invitee,
        null,
        lenses.invitee.objects,
        memory,
        () => ownOnly(invitee),
        at,
      ),
    ]);
    const readable = [...lenses.initiatorReadable, workItemId];
    await store.update(
      'evidence',
      { collabId: state.collab.id, seat: state.collab.initiatorSeat, objectId: { in: readable } },
      { readers: both },
    );
    const read = await store.load(state.collab.id);
    if (read !== null) await store.insert('brief_item', buildBrief(read));
    await store.update(
      'seat',
      { collabId: state.collab.id, seat: invitee, cardStatus: null },
      input.mcp === true
        ? { cardStatus: lenses.invitee.cardStatus, kind: 'mcp' }
        : { cardStatus: lenses.invitee.cardStatus },
    );
    return finish(state.collab.id, state.collab, moved);
  };

  const endInvite =
    (who: 'invitee' | 'initiator', to: 'declined' | 'withdrawn') =>
    async (input: CollabInput): Promise<CommandResult> => {
      const loaded = await loadFor(input);
      if (!('state' in loaded)) return loaded;
      const { state, seat } = loaded;
      const allowed = who === 'invitee' ? inviteeOf(state) : state.collab.initiatorSeat;
      if (state.collab.kind !== 'real' || seat !== allowed) {
        return refused('not-allowed', `Only the ${who} can do this.`);
      }
      if (state.collab.phase === to) return settle(state.collab.id, state.collab);
      if (state.collab.phase !== 'invited') {
        return refused('wrong-phase', 'This invitation is no longer open.');
      }
      const moved = await moveFrom(state, 'invited', to, true);
      if (!moved) {
        const now = await store.load(state.collab.id);
        if (now?.collab.phase !== to) {
          return refused('wrong-phase', 'This invitation is no longer open.');
        }
      }
      return finish(state.collab.id, state.collab, moved);
    };

  const approveBrief: Commands['approveBrief'] = async (input) => {
    const loaded = await loadFor(input);
    if (!('state' in loaded)) return loaded;
    const { state, seat } = loaded;
    const { collab } = state;
    if (seat !== collab.initiatorSeat) {
      return refused('not-allowed', 'Only the person who started the breakout approves the brief.');
    }
    if (isPast(collab.phase, 'briefing')) return settle(collab.id, collab);
    if (collab.phase !== 'briefing' || !lensesComplete(state)) {
      return refused('wrong-phase', 'The brief is not ready to approve.');
    }
    if (collab.kind === 'real') {
      const invitee = inviteeOf(state);
      let lenses: ApproveLenses;
      try {
        lenses = await input.readLenses({
          workItemKey: collab.workItemKey,
          initiator: input.actor.accountId,
          inviteeObjects: checksOf(state, invitee),
        });
      } catch (error) {
        return refused('unavailable', failureCode(error));
      }
      await store.update(
        'evidence',
        { collabId: collab.id, seat: invitee, objectId: { in: lenses.inviteeReadable } },
        { readers: both },
      );
    }
    const briefIds = new Set(
      state.briefItems.filter((item) => item.collabId === collab.id).map((item) => item.objectId),
    );
    const removed = input.removedObjectIds.filter((objectId) => briefIds.has(objectId));
    if (removed.length > 0) {
      await store.update(
        'brief_item',
        {
          collabId: collab.id,
          objectId: { in: removed },
          status: { in: ['proposed', 'withheld'] },
        },
        { status: 'removed' },
      );
    }
    await store.update(
      'brief_item',
      { collabId: collab.id, status: 'proposed' },
      { status: 'approved' },
    );
    const moved = await moveFrom(state, 'briefing', 'sealing', false);
    return finish(collab.id, collab, moved);
  };

  const retryTurn: Commands['retryTurn'] = async (input) => {
    const loaded = await loadFor(input);
    if (!('state' in loaded)) return loaded;
    const { state, seat } = loaded;
    if (seat === null) return refused('not-allowed', 'Only a participant can retry a turn.');
    const turn = state.turns.find((row) => row.id === input.turnId);
    if (turn === undefined) return refused('not-found', 'No such turn.');
    if (phaseTable[state.collab.phase].terminal) {
      return refused('wrong-phase', 'This breakout has ended.');
    }
    if (turn.status !== 'failed' || storedResult(state, turn)) {
      return settle(state.collab.id, state.collab);
    }
    if (!(await core.takeStart())) {
      const budget = await core.budget();
      return refused(
        'budget-spent',
        "The site's breakouts for today are spent; Retry is available after 00:00 UTC.",
        budget.resetsAt,
      );
    }
    const reset = await store.update(
      'turn',
      { id: turn.id, status: 'failed', noStoredResult: true },
      {
        status: 'queued',
        attempts: 0,
        leaseUntil: null,
        leaseToken: null,
        errorCode: null,
      },
    );
    if (reset === 0) await core.refundStart();
    return finish(state.collab.id, state.collab, reset > 0);
  };

  return {
    openCollab,
    acceptInvite,
    declineInvite: endInvite('invitee', 'declined'),
    withdraw: endInvite('initiator', 'withdrawn'),
    approveBrief,
    retryTurn,
  };
};
