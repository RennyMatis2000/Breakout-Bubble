import { describe, expect, expectTypeOf, it } from 'vitest';
import type {
  CollabState,
  LensObject,
  LogEffect,
  LogEntry,
  ModelCall,
  ModelOutcome,
  ModelPing,
  NewLogEntry,
  ObjectId,
  ObjectRefView,
  OpenLenses,
  ReviewBody,
  SeatId,
} from '../domain';
import { createLogger } from '../log';
import {
  FixedClock,
  InlineQueue,
  InMemoryStore,
  RecordingNotifier,
  RecordingPublisher,
} from '../testing';
import { createTurnsWorker } from '../turns';
import type { Actor } from './api';
import { createEngine, createTurnWork, uniqueKeys } from './ports';
import type { CollabStore, ModelAdapter, Ports, TableName, UpdatableTable } from './ports';

const collabId = 'c1';
const asA: Actor = { accountId: 'acc-1', actAs: 'A' };
const asB: Actor = { accountId: 'acc-1', actAs: 'B' };
const stranger: Actor = { accountId: 'acc-9', actAs: 'A' };
const ana: Actor = { accountId: 'acc-1', actAs: null };
const ben: Actor = { accountId: 'acc-2', actAs: null };
const askId = (seat: SeatId, index: number) => `${collabId}:ask:${seat}:${String(index)}`;
const answerTurn = (seat: SeatId, index: number) => `${askId(seat, index)}:answer`;
const gapId = (seat: SeatId, index: number) => `${collabId}:gap:${seat}:${String(index)}`;
const turnIdOf = (kind: 'position' | 'review', seat: SeatId) => `${collabId}:${kind}:${seat}`;
const stanceDecision = `${collabId}:decision:stance`;

const outputOf = (output: unknown, tokensIn = 100): ModelOutcome => ({
  status: 'output',
  route: 'cloudflare',
  output,
  tokensIn,
  tokensOut: 30,
});

type Script = Readonly<Record<string, readonly ModelOutcome[]>>;

class TurnModel implements ModelAdapter {
  readonly calls: ModelCall[] = [];
  private readonly script: Map<string, ModelOutcome[]>;

  constructor(script: Script) {
    this.script = new Map(
      Object.entries(script).map(([turnId, replies]) => [turnId, [...replies]]),
    );
  }

  call(call: ModelCall): Promise<ModelOutcome> {
    this.calls.push(call);
    return Promise.resolve(this.script.get(call.turnId)?.shift() ?? outputOf(null));
  }

  ping(): Promise<ModelPing> {
    return Promise.resolve({ routes: [], activeCheckSet: null });
  }
}

class ReversedLogStore extends InMemoryStore {
  override async load(id: string): Promise<CollabState | null> {
    const state = await super.load(id);
    return state === null ? null : { ...state, log: state.log.toReversed() };
  }
}

const lensObject = (objectId: ObjectId, title: string, excerpt: string): LensObject => ({
  objectId,
  seedKey: null,
  kind: objectId.startsWith('jira:') ? 'work_item' : 'page',
  title,
  excerpt,
  sourceUrl: `https://example.invalid/${objectId}`,
  linkedToWorkItem: true,
  restricted: false,
  parentWorkItemKey: null,
});

const workItem = lensObject('jira:KAN-1', 'Settings sync rollout', 'Roll out settings sync.');

const lenses: OpenLenses = {
  kind: 'demo',
  scenarioId: 'settings-sync',
  workItem,
  assignee: null,
  initiator: {
    persona: 'alex',
    displayName: 'Alex',
    domain: 'product',
    lens: {
      objects: [
        lensObject('confluence:100', 'Settings sync rollout plan', 'Each step has a flag.'),
        lensObject('confluence:101', 'Quarter budget memo', 'Spend is capped at forty.'),
      ],
      cardStatus: 'missing',
    },
    readableByOther: ['confluence:100'],
  },
  other: {
    persona: 'sam',
    displayName: 'Sam',
    domain: 'backend',
    lens: {
      objects: [
        lensObject('confluence:200', 'Settings sync load test', 'Load test pending.'),
        lensObject('confluence:201', 'Pager rota', 'On call next week.'),
      ],
      cardStatus: 'missing',
    },
    readableByOther: ['confluence:200'],
  },
};

const position = (stance: string, citation: ObjectId) => ({
  stance,
  claims: [{ text: 'Every rollout step keeps a flag to turn it off', citations: [citation] }],
});

const reviewA: ReviewBody = {
  gaps: [
    {
      targetClaim: 'B:0',
      text: 'The rollout plan already gates each step behind a flag',
      citations: ['confluence:100'],
      severity: 'medium',
      needsJudgement: true,
      domain: 'product',
    },
  ],
  asks: [
    { gapIndex: 0, question: 'Who owns the date of the load test?' },
    { gapIndex: 0, question: 'Is spend capped at forty this quarter?' },
  ],
};

const reviewB: ReviewBody = {
  gaps: [
    {
      targetClaim: 'A:0',
      text: 'Paging coverage is too thin to watch a launch',
      citations: ['confluence:201'],
      severity: 'high',
      needsJudgement: true,
      domain: 'backend',
    },
    {
      targetClaim: 'A:0',
      text: 'The load test is still pending',
      citations: ['confluence:200'],
      severity: 'medium',
      needsJudgement: false,
      domain: null,
    },
  ],
  asks: [
    { gapIndex: 0, question: 'Who watches the launch?' },
    { gapIndex: 1, question: 'When will the load test run?' },
  ],
};

const askScript = (tokensIn = 100): Script => ({
  [turnIdOf('position', 'A')]: [
    outputOf(position('Ship it behind a flag', 'confluence:100'), tokensIn),
  ],
  [turnIdOf('position', 'B')]: [outputOf(position('Wait one sprint', 'confluence:200'), tokensIn)],
  [turnIdOf('review', 'A')]: [outputOf(reviewA, tokensIn)],
  [turnIdOf('review', 'B')]: [outputOf(reviewB, tokensIn)],
  [answerTurn('A', 0)]: [
    outputOf({ answer: 'Nobody is free to own it that week', citations: ['confluence:201'] }),
  ],
  [answerTurn('B', 1)]: [
    outputOf({ answer: 'The plan runs it before each flag flips', citations: ['confluence:100'] }),
  ],
});

const echoScript: Script = {
  [turnIdOf('position', 'A')]: [outputOf(position('Ship it behind a flag.', 'confluence:100'))],
  [turnIdOf('position', 'B')]: [outputOf(position('ship it, behind a flag', 'confluence:100'))],
  [turnIdOf('review', 'A')]: [outputOf({ gaps: [], asks: [] })],
  [turnIdOf('review', 'B')]: [outputOf({ gaps: [], asks: [] })],
};

const setup = (
  options: {
    readonly script?: Script;
    readonly lenses?: OpenLenses;
    readonly memory?: InMemoryStore;
  } = {},
) => {
  const clock = new FixedClock('2026-12-05T09:00:00.000Z');
  const memory = options.memory ?? new InMemoryStore();
  const queue = new InlineQueue(clock);
  const model = new TurnModel(options.script ?? askScript());
  const ports: Ports = {
    store: memory,
    queue,
    notifier: new RecordingNotifier(),
    clock,
    model,
    publisher: new RecordingPublisher(),
  };
  const logger = createLogger(() => undefined);
  const engineOptions = { logger, newId: () => collabId };
  const engine = createEngine(ports, {}, engineOptions);
  const work = createTurnWork(ports, engineOptions);
  let leases = 0;
  const worker = createTurnsWorker({
    work,
    model,
    publisher: ports.publisher,
    logger,
    newLeaseToken: () => {
      leases += 1;
      return `lease-${String(leases)}`;
    },
  });
  const seal = async (removedObjectIds: readonly ObjectId[] = []) => {
    await engine.openCollab({
      workItemKey: 'KAN-1',
      actor: asA,
      other: { kind: 'persona', persona: 'sam' },
      readLenses: () => Promise.resolve(options.lenses ?? lenses),
    });
    const approved = await engine.approveBrief({
      collabId,
      actor: asA,
      removedObjectIds,
      readLenses: () => Promise.reject(new Error('lens-read-not-allowed')),
    });
    expect(approved).toMatchObject({ ok: true, phase: 'sealing' });
  };
  const openReal = () =>
    engine.openCollab({
      workItemKey: 'KAN-1',
      actor: ana,
      other: { kind: 'account', accountId: 'acc-2' },
      readLenses: () =>
        Promise.resolve({
          kind: 'real',
          workItem,
          assignee: null,
          initiator: {
            displayName: 'Ana',
            lens: { objects: lenses.initiator.lens.objects, cardStatus: 'missing' },
          },
          other: { accountId: 'acc-2', displayName: 'Ben' },
        }),
    });
  const acceptReal = () =>
    engine.acceptInvite({
      collabId,
      actor: ben,
      readLenses: () =>
        Promise.resolve({
          invitee: { objects: lenses.other.lens.objects, cardStatus: 'missing' },
          initiatorReadable: ['confluence:100'],
        }),
    });
  const stateOf = async () => {
    const state = await memory.load(collabId);
    if (state === null) throw new Error('no collab');
    return state;
  };
  const decideAll = async () => {
    for (const decision of (await stateOf()).decisions) {
      const owner = 'seat' in decision.owner && decision.owner.seat === 'B' ? asB : asA;
      const decided = await engine.decide({
        collabId,
        actor: owner,
        decisionId: decision.id,
        choice: 'A',
        ownText: null,
      });
      expect(decided.ok).toBe(true);
    }
    await queue.drain(worker);
  };
  const logOf = async (actor: Actor) => {
    const log = await engine.log({ collabId, actor });
    if (!log.ok) throw new Error(log.error.code);
    return log.value.entries;
  };
  return {
    clock,
    memory,
    queue,
    model,
    ports,
    engineOptions,
    engine,
    worker,
    seal,
    openReal,
    acceptReal,
    stateOf,
    decideAll,
    logOf,
  };
};

type Harness = ReturnType<typeof setup>;

const objectIdsOf = (objects: readonly ObjectRefView[]) =>
  objects.map((object) => (object.kind === 'object' ? object.objectId : 'private'));

const entryOf = (state: CollabState, effectKey: string): LogEntry => {
  const found = state.log.find((entry) => entry.effectKey === effectKey);
  if (found === undefined) throw new Error(`no log entry ${effectKey}`);
  return found;
};

const viewOf = async (h: Harness, actor: Actor, effectKey: string) => {
  const { id } = entryOf(await h.stateOf(), effectKey);
  const found = (await h.logOf(actor)).find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`${effectKey} is not in the viewer's log`);
  return found;
};

const tableNames = Object.keys(uniqueKeys) as TableName[];

const newEntryOf = (entry: LogEntry): NewLogEntry => ({
  collabId: entry.collabId,
  at: entry.at,
  actor: entry.actor,
  effect: entry.effect,
  objectIds: entry.objectIds,
  refId: entry.refId,
  effectKey: entry.effectKey,
});

const comparable = (entry: LogEntry) => ({ ...newEntryOf(entry), at: null });

const withoutEntry = async (h: Harness, dropped: LogEntry): Promise<InMemoryStore> => {
  const copy = new InMemoryStore();
  for (const table of tableNames) {
    await copy.insert(table, h.memory.rows(table));
  }
  for (const entry of (await h.stateOf()).log) {
    if (entry.effectKey !== dropped.effectKey) await copy.appendLog(newEntryOf(entry));
  }
  return copy;
};

const repairEvery = async (
  h: Harness,
  superseded: readonly string[] = [],
): Promise<readonly LogEffect[]> => {
  const finished = await h.stateOf();
  expect(finished.log.length).toBeGreaterThan(0);
  const repairable = finished.log.filter((entry) => !superseded.includes(entry.effectKey));
  expect(repairable).toHaveLength(finished.log.length - superseded.length);
  for (const dropped of repairable) {
    const copy = await withoutEntry(h, dropped);
    expect((await copy.load(collabId))?.log.map((entry) => entry.effectKey)).not.toContain(
      dropped.effectKey,
    );
    await createTurnWork({ ...h.ports, store: copy }, h.engineOptions).ensureFollowUps(collabId);
    const repaired = (await copy.load(collabId))?.log ?? [];
    expect(repaired.map((entry) => entry.effectKey).toSorted()).toEqual(
      finished.log.map((entry) => entry.effectKey).toSorted(),
    );
    const restored = repaired.find((entry) => entry.effectKey === dropped.effectKey);
    expect(restored === undefined ? undefined : comparable(restored)).toEqual(comparable(dropped));
  }
  return repairable.map((entry) => entry.effect);
};

const everyEffect = {
  invite: true,
  accept: true,
  decline: true,
  withdraw: true,
  read: true,
  share: true,
  hold: true,
  expire: true,
  ask: true,
  answer: true,
  decide: true,
  reassign: true,
  reopen: true,
  reveal: true,
  echo: true,
  turn: true,
} as const satisfies Record<LogEffect, boolean>;

const renderedObjects = (call: ModelCall): readonly string[] => {
  const text = `${call.prompt.system}\n${call.prompt.user}`;
  return [
    ...[...text.matchAll(/(\S+) \((?:work_item|comment|page|card|memory)\) /g)].map(
      (match) => match[1] ?? '',
    ),
    ...[...text.matchAll(/^- \S+: .*\[([^\]]+)\]$/gm)].flatMap((match) =>
      (match[1] ?? '').split(', '),
    ),
  ];
};

describe('the append-only log', () => {
  it('gives CollabStore no update or delete of log_entry, only the append', () => {
    expectTypeOf<Extract<TableName, 'log_entry'>>().toBeNever();
    expectTypeOf<Extract<UpdatableTable, 'log_entry'>>().toBeNever();
    expectTypeOf<keyof CollabStore>().toEqualTypeOf<
      | 'load'
      | 'findCollabs'
      | 'findSeats'
      | 'readUsage'
      | 'recentDecisions'
      | 'insert'
      | 'insertPositionWhileLeased'
      | 'insertExternalPosition'
      | 'insertReviewWhileLeased'
      | 'insertDecisionsWhileReviewing'
      | 'update'
      | 'appendLog'
      | 'addUsage'
    >();
    expectTypeOf<Parameters<CollabStore['update']>[0]>().not.toEqualTypeOf<'log_entry'>();
    const store: CollabStore = new InMemoryStore();
    const tryEdit = () =>
      // @ts-expect-error log_entry is not an updatable table, so an edit of it does not compile
      store.update('log_entry', { collabId }, { effect: 'decide' });
    const tryInsert = () =>
      // @ts-expect-error log_entry is not an insertable table, so only appendLog adds a row
      store.insert('log_entry', []);
    expect(typeof tryEdit).toBe('function');
    expect(typeof tryInsert).toBe('function');
  });

  it('rejects an update or insert of log_entry forced past the types, and leaves the log as it was', async () => {
    const h = setup();
    await h.seal();
    const before = (await h.stateOf()).log;
    const forced = h.memory as unknown as {
      update(table: string, guard: object, patch: object): Promise<number>;
      insert(table: string, rows: readonly object[]): Promise<number>;
    };
    await expect(forced.update('log_entry', { collabId }, { effect: 'decide' })).rejects.toThrow(
      'log_entry is append-only: no update',
    );
    await expect(forced.insert('log_entry', [newEntryOf(before[0] as LogEntry)])).rejects.toThrow(
      'log_entry is append-only: no insert',
    );
    expect((await h.stateOf()).log).toEqual(before);
    expect(
      await h.memory.appendLog({ ...newEntryOf(before[0] as LogEntry), refId: 'rewritten' }),
    ).toBe(false);
    expect((await h.stateOf()).log).toEqual(before);
  });

  it('lists the log in (at, id) order under parallel appends, whatever order the store returns', async () => {
    const memory = new ReversedLogStore();
    const h = setup({ memory });
    await h.seal();
    const times = ['09:00:03', '09:00:01', '09:00:02', '09:00:01', '09:00:03', '09:00:02'];
    const appended = await Promise.all(
      times.map((time, index) =>
        memory.appendLog({
          collabId,
          at: `2026-12-05T${time}.000Z`,
          actor: 'app',
          effect: 'turn',
          objectIds: [],
          refId: null,
          effectKey: `parallel:${String(index)}`,
        }),
      ),
    );
    expect(appended).toEqual(times.map(() => true));
    const entries = await h.logOf(asA);
    const order = entries.map((entry) => [entry.at, entry.id] as const);
    expect(order).toEqual(
      order.toSorted(([leftAt, leftId], [rightAt, rightId]) =>
        leftAt === rightAt ? leftId - rightId : leftAt < rightAt ? -1 : 1,
      ),
    );
    const ids = new Map((await h.stateOf()).log.map((entry) => [entry.id, entry.effectKey]));
    const parallel = entries.filter((entry) => ids.get(entry.id)?.startsWith('parallel:'));
    expect(parallel.map((entry) => entry.at.slice(11, 19))).toEqual([
      '09:00:01',
      '09:00:01',
      '09:00:02',
      '09:00:02',
      '09:00:03',
      '09:00:03',
    ]);
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(entries.length);
  });

  it('keeps each entry once and in (at, id) order when readers repair the log in parallel', async () => {
    const h = setup();
    await h.seal();
    await h.queue.drain(h.worker);
    const copy = await withoutEntry(h, entryOf(await h.stateOf(), 'reveal'));
    const work = createTurnWork({ ...h.ports, store: copy }, h.engineOptions);
    await Promise.all([1, 2, 3, 4].map(() => work.ensureFollowUps(collabId)));
    const log = (await copy.load(collabId))?.log ?? [];
    const keys = log.map((entry) => entry.effectKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain('reveal');
    const order = log.map((entry) => [entry.at, entry.id] as const);
    expect(order).toEqual(
      order.toSorted(([leftAt, leftId], [rightAt, rightId]) =>
        leftAt === rightAt ? leftId - rightId : leftAt < rightAt ? -1 : 1,
      ),
    );
  });

  it('shows each seat the other seat’s unreadable objects only as private objects', async () => {
    const h = setup();
    await h.seal();
    await h.queue.drain(h.worker);
    expect(objectIdsOf((await viewOf(h, asA, 'read:B')).objects)).toEqual([
      'jira:KAN-1',
      'confluence:200',
      'private',
    ]);
    expect(objectIdsOf((await viewOf(h, asB, 'read:B')).objects)).toEqual([
      'jira:KAN-1',
      'confluence:200',
      'confluence:201',
    ]);
    expect(objectIdsOf((await viewOf(h, asB, 'read:A')).objects)).toEqual(
      expect.arrayContaining(['confluence:100', 'private']),
    );
    expect(objectIdsOf((await viewOf(h, asB, 'read:A')).objects)).not.toContain('confluence:101');
    const seenByA = JSON.stringify(await h.logOf(asA));
    expect(seenByA).not.toContain('confluence:201');
    expect(seenByA).not.toContain('Pager rota');
    const seenByB = JSON.stringify(await h.logOf(asB));
    expect(seenByB).not.toContain('confluence:101');
    expect(seenByB).not.toContain('Quarter budget memo');
    expect(await h.engine.log({ collabId, actor: stranger })).toMatchObject({
      ok: false,
      error: { code: 'not-found' },
    });
    expect(await h.engine.log({ collabId, actor: ana })).toMatchObject({
      ok: false,
      error: { code: 'not-allowed' },
    });
  });

  it('redacts per account on a real breakout: each person sees the other’s unreadable objects as private', async () => {
    const h = setup();
    expect(await h.openReal()).toMatchObject({ ok: true });
    expect(await h.acceptReal()).toMatchObject({ ok: true });
    const anaSees = await h.logOf(ana);
    const benSees = await h.logOf(ben);
    const readOf = async (actor: Actor, seat: SeatId) =>
      objectIdsOf((await viewOf(h, actor, `read:${seat}`)).objects);
    expect(await readOf(ben, 'A')).toContain('private');
    expect(await readOf(ben, 'A')).not.toContain('confluence:101');
    expect(await readOf(ana, 'A')).toEqual(expect.arrayContaining(['confluence:101']));
    expect(await readOf(ana, 'B')).toContain('private');
    expect(await readOf(ana, 'B')).not.toContain('confluence:201');
    expect(JSON.stringify(anaSees)).not.toContain('Pager rota');
    expect(JSON.stringify(benSees)).not.toContain('Quarter budget memo');
    expect(anaSees.map((entry) => entry.effect)).toEqual(
      expect.arrayContaining(['invite', 'read', 'accept']),
    );
  });

  it('names the persona that acted on a demo breakout, as the panel does, though one account holds both seats', async () => {
    const h = setup();
    await h.seal();
    await h.queue.drain(h.worker);
    const answer = { collabId, itemKind: 'answer', itemId: askId('A', 0) } as const;
    expect((await h.stateOf()).holds).toContainEqual(
      expect.objectContaining({ itemKind: 'answer', itemId: askId('A', 0), seat: 'B' }),
    );
    expect(await h.engine.share({ ...answer, actor: asB })).toMatchObject({ ok: true });
    expect(
      await h.engine.reassign({ collabId, actor: asA, decisionId: stanceDecision }),
    ).toMatchObject({ ok: true });
    await h.decideAll();
    for (const viewer of [asA, asB]) {
      const actorOf = async (effectKey: string) => (await viewOf(h, viewer, effectKey)).actor;
      expect(await actorOf('read:A')).toBe('Alex');
      expect(await actorOf('read:B')).toBe('Sam');
      expect(await actorOf(`share:answer:${askId('A', 0)}`)).toBe('Sam');
      expect(await actorOf(`reassign:${stanceDecision}`)).toBe('Alex');
      const decided = (await h.stateOf()).log.filter((entry) => entry.effect === 'decide');
      const byDecision = new Map(
        await Promise.all(
          decided.map(async (entry) => [entry.refId, await actorOf(entry.effectKey)] as const),
        ),
      );
      expect(byDecision.get(stanceDecision)).toBe('Sam');
      expect(byDecision.get(`${collabId}:decision:${gapId('A', 0)}`)).toBe('Alex');
      const panel = await h.engine.panel({ workItemKey: 'KAN-1', collabId, actor: viewer });
      if (!('decisions' in panel)) throw new Error(`no decisions in ${panel.phase}`);
      for (const decision of panel.decisions) {
        expect(byDecision.get(decision.id)).toBe(decision.decidedBy);
      }
    }
  });

  it('names the assignee who decided on a real breakout, as the panel does, and each seat’s person for its own acts', async () => {
    const h = setup({
      script: {
        [turnIdOf('position', 'A')]: [
          outputOf(position('Ship it behind a flag', 'confluence:100')),
        ],
        [turnIdOf('position', 'B')]: [outputOf(position('Wait one sprint', 'confluence:200'))],
        [turnIdOf('review', 'A')]: [outputOf({ gaps: [], asks: [] })],
        [turnIdOf('review', 'B')]: [outputOf({ gaps: [], asks: [] })],
      },
    });
    const cara: Actor = { accountId: 'acc-3', actAs: null };
    expect(
      await h.engine.openCollab({
        workItemKey: 'KAN-1',
        actor: ana,
        other: { kind: 'account', accountId: 'acc-2' },
        readLenses: () =>
          Promise.resolve({
            kind: 'real',
            workItem,
            assignee: { accountId: 'acc-3', displayName: 'Cara' },
            initiator: {
              displayName: 'Ana',
              lens: { objects: lenses.initiator.lens.objects, cardStatus: 'missing' },
            },
            other: { accountId: 'acc-2', displayName: 'Ben' },
          }),
      }),
    ).toMatchObject({ ok: true });
    expect(await h.acceptReal()).toMatchObject({ ok: true });
    expect(
      await h.engine.approveBrief({
        collabId,
        actor: ana,
        removedObjectIds: [],
        readLenses: () => Promise.resolve({ inviteeReadable: ['confluence:200'] }),
      }),
    ).toMatchObject({ ok: true });
    await h.queue.drain(h.worker);
    const decisions = (await h.stateOf()).decisions;
    expect(decisions.map((row) => row.owner)).toContainEqual({ accountId: 'acc-3' });
    for (const decision of decisions) {
      expect(
        await h.engine.decide({
          collabId,
          actor: cara,
          decisionId: decision.id,
          choice: 'A',
          ownText: null,
        }),
      ).toMatchObject({ ok: true });
    }
    for (const viewer of [ana, ben]) {
      const log = await h.logOf(viewer);
      const actorOf = (effect: LogEffect) =>
        log.filter((entry) => entry.effect === effect).map((entry) => entry.actor);
      expect(actorOf('invite')).toEqual(['Ana']);
      expect(actorOf('accept')).toEqual(['Ben']);
      expect(actorOf('decide')).toEqual(decisions.map(() => 'Cara'));
      const panel = await h.engine.panel({ workItemKey: 'KAN-1', collabId, actor: viewer });
      if (!('decisions' in panel)) throw new Error(`no decisions in ${panel.phase}`);
      expect(panel.decisions.map((row) => row.decidedBy)).toEqual(decisions.map(() => 'Cara'));
    }
  });
});

describe('what each agent could see', () => {
  const page = (seat: string, n: number): LensObject =>
    lensObject(
      `confluence:${seat}${String(n).padStart(3, '0')}`,
      `Page ${seat}-${String(n)} ${'lorem ipsum dolor sit amet '.repeat(6)}`.slice(0, 160),
      `Body ${String(n)} ${'consectetur adipiscing elit sed do '.repeat(20)}`.slice(0, 600),
    );
  const pages = (seat: string) => Array.from({ length: 14 }, (_, n) => page(seat, n));
  const fullLenses: OpenLenses = {
    ...lenses,
    initiator: {
      ...lenses.initiator,
      lens: { objects: pages('1'), cardStatus: 'missing' },
      readableByOther: pages('1')
        .slice(0, 4)
        .map((row) => row.objectId),
    },
    other: {
      ...lenses.other,
      lens: { objects: pages('2'), cardStatus: 'missing' },
      readableByOther: pages('2')
        .slice(0, 4)
        .map((row) => row.objectId),
    },
  };
  const fullScript: Script = {
    [turnIdOf('position', 'A')]: [outputOf(position('Ship it', 'confluence:1000'))],
    [turnIdOf('position', 'B')]: [outputOf(position('Wait', 'confluence:2000'))],
    [turnIdOf('review', 'A')]: [outputOf({ gaps: [], asks: [] })],
    [turnIdOf('review', 'B')]: [outputOf({ gaps: [], asks: [] })],
  };

  it('reports exactly the objects each turn’s post-trim prompt held, never a trimmed or removed one', async () => {
    const h = setup({ script: fullScript, lenses: fullLenses });
    const removed = (await (async () => {
      await h.engine.openCollab({
        workItemKey: 'KAN-1',
        actor: asA,
        other: { kind: 'persona', persona: 'sam' },
        readLenses: () => Promise.resolve(fullLenses),
      });
      const proposed = (await h.stateOf()).briefItems.map((item) => item.objectId);
      return proposed.find(
        (objectId) => objectId !== 'jira:KAN-1' && objectId !== 'confluence:1000',
      );
    })()) as ObjectId;
    expect(removed).toBeDefined();
    expect(
      await h.engine.approveBrief({
        collabId,
        actor: asA,
        removedObjectIds: [removed],
        readLenses: () => Promise.reject(new Error('lens-read-not-allowed')),
      }),
    ).toMatchObject({ ok: true, phase: 'sealing' });
    await h.queue.drain(h.worker);
    const state = await h.stateOf();
    expect(state.turns.map((turn) => turn.status)).toEqual(state.turns.map(() => 'done'));
    let trimmed = 0;
    for (const turn of state.turns.filter((row) => row.kind !== 'publish')) {
      const calls = h.model.calls.filter((call) => call.turnId === turn.id);
      expect(calls).toHaveLength(1);
      const [call] = calls;
      if (call === undefined || turn.seat === null) throw new Error(`no call for ${turn.id}`);
      const inPrompt = renderedObjects(call);
      expect(inPrompt.length).toBeGreaterThan(1);
      expect(turn.objectIds.toSorted()).toEqual([...new Set(inPrompt)].toSorted());
      expect(turn.objectIds).not.toContain(removed);
      const own = state.evidence.filter((row) => row.seat === turn.seat).map((row) => row.objectId);
      trimmed += own.filter((objectId) => !turn.objectIds.includes(objectId)).length;
      const owner = turn.seat === 'A' ? asA : asB;
      const seen = await h.engine.agentView({ collabId, actor: owner, turnId: turn.id });
      if (!seen.ok) throw new Error(seen.error.code);
      expect(objectIdsOf(seen.value.objects.map((item) => item.object)).toSorted()).toEqual(
        turn.objectIds.toSorted(),
      );
      const peer = await h.engine.agentView({
        collabId,
        actor: turn.seat === 'A' ? asB : asA,
        turnId: turn.id,
      });
      if (!peer.ok) throw new Error(peer.error.code);
      expect(peer.value.objects).toHaveLength(turn.objectIds.length);
      const ownerLens = fullLenses[turn.seat === 'A' ? 'initiator' : 'other'];
      const peerLens = fullLenses[turn.seat === 'A' ? 'other' : 'initiator'];
      const peerMayRead = new Set<string>([
        'jira:KAN-1',
        ...ownerLens.readableByOther,
        ...peerLens.lens.objects.map((row) => row.objectId),
      ]);
      for (const objectId of objectIdsOf(peer.value.objects.map((item) => item.object))) {
        if (objectId !== 'private') expect(peerMayRead).toContain(objectId);
      }
      expect(objectIdsOf(peer.value.objects.map((item) => item.object))).toContain('private');
    }
    expect(trimmed).toBeGreaterThan(0);
  });

  it('counts a page a review cites from the other side’s claim among the objects its prompt showed', async () => {
    const reviewTurn = turnIdOf('review', 'A');
    const h = setup({
      script: {
        ...askScript(),
        [reviewTurn]: [
          outputOf({
            gaps: [
              {
                targetClaim: 'B:0',
                text: 'The load test the other side cites has not run yet',
                citations: ['confluence:200'],
                severity: 'medium',
                needsJudgement: false,
                domain: null,
              },
            ],
            asks: [],
          }),
        ],
      },
    });
    await h.seal();
    await h.queue.drain(h.worker);
    const state = await h.stateOf();
    const turn = state.turns.find((row) => row.id === reviewTurn);
    const call = h.model.calls.find((row) => row.turnId === reviewTurn);
    if (turn === undefined || call === undefined) throw new Error('no review turn for A');
    expect(turn.status).toBe('done');
    expect(call.prompt.user).toContain('[confluence:200]');
    expect(state.gaps.filter((gap) => gap.raisedBy === 'A').map((gap) => gap.citations)).toEqual([
      ['confluence:200'],
    ]);
    expect(turn.objectIds.toSorted()).toEqual([...new Set(renderedObjects(call))].toSorted());
    expect(turn.objectIds).toContain('confluence:200');
    const seenBy = async (actor: Actor) => {
      const seen = await h.engine.agentView({ collabId, actor, turnId: reviewTurn });
      if (!seen.ok) throw new Error(seen.error.code);
      return objectIdsOf(seen.value.objects.map((item) => item.object));
    };
    expect((await seenBy(asA)).toSorted()).toEqual(turn.objectIds.toSorted());
    const peerSees = await seenBy(asB);
    expect(peerSees).toContain('confluence:200');
    expect(peerSees).toContain('private');
    expect(peerSees).not.toContain('confluence:101');
    expect(objectIdsOf((await viewOf(h, asA, 'review:A')).objects)).toEqual(['confluence:200']);
  });

  it('shows no inputs of a turn that is not done, or to a viewer acting as no seat', async () => {
    const h = setup({ script: {} });
    await h.seal();
    const turnId = turnIdOf('position', 'A');
    expect(await h.engine.agentView({ collabId, actor: asA, turnId })).toMatchObject({
      ok: false,
      error: { code: 'not-allowed' },
    });
    expect(await h.engine.agentView({ collabId, actor: stranger, turnId })).toMatchObject({
      ok: false,
      error: { code: 'not-found' },
    });
    expect(
      await h.engine.agentView({ collabId, actor: asA, turnId: `${collabId}:position:C` }),
    ).toMatchObject({ ok: false, error: { code: 'not-found' } });
  });
});

describe('the log repair (Fix A)', () => {
  it('restores every entry the engine writes, with the same effect key, from stored state alone', async () => {
    const effects = new Set<LogEffect>();
    const run = async (build: (h: Harness) => Promise<void>, options = {}) => {
      const h = setup(options);
      await build(h);
      for (const effect of await repairEvery(h)) effects.add(effect);
    };

    await run(async (h) => {
      await h.seal();
      await h.queue.drain(h.worker);
      const answer = { collabId, itemKind: 'answer', itemId: askId('A', 0) } as const;
      expect(await h.engine.share({ ...answer, actor: asB })).toMatchObject({ ok: true });
      expect(
        await h.engine.reassign({ collabId, actor: asA, decisionId: stanceDecision }),
      ).toMatchObject({ ok: true });
      await h.decideAll();
      expect((await h.stateOf()).collab.phase).toBe('closed');
    });

    const reopened = setup();
    await reopened.seal();
    await reopened.queue.drain(reopened.worker);
    expect(
      await reopened.engine.reassign({ collabId, actor: asA, decisionId: stanceDecision }),
    ).toMatchObject({ ok: true });
    await reopened.decideAll();
    const firstDecision = (await reopened.stateOf()).decisions.find(
      (row) => row.id === stanceDecision,
    );
    expect(
      await reopened.engine.reopen({
        collabId,
        actor: asA,
        decisionId: stanceDecision,
        reason: 'The flag plan covers the load test',
      }),
    ).toMatchObject({ ok: true, phase: 'escalated' });
    await reopened.decideAll();
    expect((await reopened.stateOf()).collab.phase).toBe('closed');
    for (const effect of await repairEvery(reopened, [
      `decide:${stanceDecision}:${String(firstDecision?.decidedVersion)}`,
    ])) {
      effects.add(effect);
    }

    await run(
      async (h) => {
        await h.seal();
        await h.queue.drain(h.worker);
        const gap = { collabId, itemKind: 'gap', itemId: gapId('B', 0) } as const;
        expect(await h.engine.decline({ ...gap, actor: asB })).toMatchObject({ ok: true });
        expect((await h.stateOf()).asks.map((ask) => ask.status)).toContain('expired');
      },
      { script: askScript(12_500) },
    );

    await run(
      async (h) => {
        await h.seal();
        await h.queue.drain(h.worker);
        expect((await h.stateOf()).collab).toMatchObject({ echo: true, phase: 'closed' });
      },
      { script: echoScript },
    );

    await run(async (h) => {
      expect(await h.openReal()).toMatchObject({ ok: true });
      expect(await h.acceptReal()).toMatchObject({ ok: true });
    });

    await run(async (h) => {
      expect(await h.openReal()).toMatchObject({ ok: true });
      expect(await h.engine.declineInvite({ collabId, actor: ben })).toMatchObject({ ok: true });
    });

    await run(async (h) => {
      expect(await h.openReal()).toMatchObject({ ok: true });
      expect(await h.engine.withdraw({ collabId, actor: ana })).toMatchObject({ ok: true });
    });

    expect([...effects].toSorted()).toEqual(
      Object.entries(everyEffect)
        .filter(([, written]) => written)
        .map(([effect]) => effect)
        .toSorted(),
    );
  });
});
