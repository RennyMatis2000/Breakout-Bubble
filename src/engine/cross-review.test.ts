import { describe, expect, it } from 'vitest';
import type {
  Gap,
  LensObject,
  ModelCall,
  ModelOutcome,
  ModelPing,
  ObjectId,
  OpenLenses,
  PanelView,
  ReviewBody,
  SeatId,
} from '../domain';
import { createLogger } from '../log';
import {
  FaultyStore,
  FixedClock,
  InjectedCrash,
  InlineQueue,
  InMemoryStore,
  RecordingNotifier,
  RecordingPublisher,
} from '../testing';
import type { StatementInfo } from '../testing';
import { createTurnsWorker } from '../turns';
import type { Actor } from './api';
import { createEngine, createTurnWork } from './ports';
import type { ModelAdapter, Ports, TurnEvent } from './ports';

const collabId = 'c1';
const asA: Actor = { accountId: 'acc-1', actAs: 'A' };
const asB: Actor = { accountId: 'acc-1', actAs: 'B' };

const outputOf = (output: unknown): ModelOutcome => ({
  status: 'output',
  route: 'cloudflare',
  output,
  tokensIn: 100,
  tokensOut: 30,
});

const invalid = outputOf(null);

class TurnModel implements ModelAdapter {
  readonly calls: string[] = [];
  private readonly script: Map<string, ModelOutcome[]>;

  constructor(script: Readonly<Record<string, readonly ModelOutcome[]>>) {
    this.script = new Map(
      Object.entries(script).map(([turnId, replies]) => [turnId, [...replies]]),
    );
  }

  call(call: ModelCall): Promise<ModelOutcome> {
    this.calls.push(call.turnId);
    return Promise.resolve(this.script.get(call.turnId)?.shift() ?? invalid);
  }

  callsOf(turnId: string): number {
    return this.calls.filter((id) => id === turnId).length;
  }

  ping(): Promise<ModelPing> {
    return Promise.resolve({ routes: [], activeCheckSet: null });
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

const demoLenses: OpenLenses = {
  kind: 'demo',
  scenarioId: 'settings-sync',
  workItem: lensObject('jira:KAN-1', 'Settings sync rollout', 'Roll out settings sync.'),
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

const positions: Readonly<Record<SeatId, ModelOutcome>> = {
  A: outputOf({
    stance: 'Ship it behind a flag',
    claims: [
      { text: 'Every rollout step keeps a flag to turn it off', citations: ['confluence:100'] },
    ],
  }),
  B: outputOf({
    stance: 'Wait one sprint',
    claims: [{ text: 'Nobody has run the load test yet', citations: ['confluence:200'] }],
  }),
};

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
  asks: [],
};

const lateReviewA: ReviewBody = {
  gaps: [
    {
      targetClaim: 'B:0',
      text: 'A later reply that must never be stored',
      citations: ['jira:KAN-1'],
      severity: 'low',
      needsJudgement: false,
      domain: null,
    },
    {
      targetClaim: 'B:0',
      text: 'Another gap of the later reply',
      citations: ['confluence:100'],
      severity: 'high',
      needsJudgement: true,
      domain: null,
    },
  ],
  asks: [],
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
  asks: [],
};

const gapsOf = (seat: SeatId, body: ReviewBody): readonly Gap[] =>
  body.gaps.map((gap, index) => ({
    id: `${collabId}:gap:${seat}:${String(index)}`,
    collabId,
    raisedBy: seat,
    targetClaim: gap.targetClaim,
    text: gap.text,
    citations: gap.citations,
    severity: gap.severity,
    needsJudgement: gap.needsJudgement,
    status: 'open',
    dismissedReason: null,
  }));

const turnIdOf = (kind: 'position' | 'review', seat: SeatId) => `${collabId}:${kind}:${seat}`;
const eventOf = (kind: 'position' | 'review', seat: SeatId): TurnEvent => ({
  collabId,
  turnId: turnIdOf(kind, seat),
});

const fullScript = {
  [turnIdOf('position', 'A')]: [positions.A],
  [turnIdOf('position', 'B')]: [positions.B],
  [turnIdOf('review', 'A')]: [outputOf(reviewA)],
  [turnIdOf('review', 'B')]: [outputOf(reviewB)],
};

const setup = (script: Readonly<Record<string, readonly ModelOutcome[]>> = fullScript) => {
  const clock = new FixedClock('2026-12-05T09:00:00.000Z');
  const memory = new InMemoryStore();
  const store = new FaultyStore(memory);
  const queue = new InlineQueue(clock);
  const model = new TurnModel(script);
  const ports: Ports = {
    store,
    queue,
    notifier: new RecordingNotifier(),
    clock,
    model,
    publisher: new RecordingPublisher(),
  };
  let ids = 0;
  const logger = createLogger(() => undefined);
  const options = {
    logger,
    newId: () => {
      ids += 1;
      return `c${String(ids)}`;
    },
  };
  const engine = createEngine(ports, {}, options);
  const work = createTurnWork(ports, options);
  let leases = 0;
  const worker = createTurnsWorker({
    work,
    model,
    logger,
    newLeaseToken: () => {
      leases += 1;
      return `lease-${String(leases)}`;
    },
  });
  const seal = async () => {
    await engine.openCollab({
      workItemKey: 'KAN-1',
      actor: asA,
      other: { kind: 'persona', persona: 'sam' },
      readLenses: () => Promise.resolve(demoLenses),
    });
    const approved = await engine.approveBrief({
      collabId,
      actor: asA,
      removedObjectIds: [],
      readLenses: () => Promise.reject(new Error('lens-read-not-allowed')),
    });
    expect(approved).toMatchObject({ ok: true, phase: 'sealing' });
  };
  const stateOf = async () => {
    const state = await memory.load(collabId);
    if (state === null) throw new Error('no collab');
    return state;
  };
  const panel = (actor: Actor): Promise<PanelView> =>
    engine.panel({ workItemKey: 'KAN-1', collabId, actor });
  return { memory, store, queue, model, engine, work, worker, seal, stateOf, panel };
};

const isReviewInsertOf =
  (seat: SeatId) =>
  ({ method, args }: StatementInfo): boolean =>
    method === 'insertReviewWhileLeased' && (args[0] as { seat: SeatId }).seat === seat;

const isInsertInto =
  (table: 'gap' | 'hold') =>
  ({ method, table: into }: StatementInfo): boolean =>
    method === 'insert' && into === table;

const isLogOf =
  (effectKey: string) =>
  ({ method, args }: StatementInfo): boolean =>
    method === 'appendLog' && (args[0] as { effectKey: string }).effectKey === effectKey;

const expectConverged = async (h: ReturnType<typeof setup>) => {
  const state = await h.stateOf();
  expect(state.reviews.map((row) => [row.seat, row.body])).toEqual(
    expect.arrayContaining([
      ['A', reviewA],
      ['B', reviewB],
    ]),
  );
  expect(state.reviews).toHaveLength(2);
  expect(state.gaps.toSorted((left, right) => left.id.localeCompare(right.id))).toEqual([
    ...gapsOf('A', reviewA),
    ...gapsOf('B', reviewB),
  ]);
  expect(
    state.holds.map(({ itemKind, itemId, seat, status }) => ({
      itemKind,
      itemId,
      seat,
      status,
    })),
  ).toEqual([{ itemKind: 'gap', itemId: `${collabId}:gap:B:0`, seat: 'B', status: 'held' }]);
  const keys = state.log.map((entry) => entry.effectKey);
  expect(keys).toEqual(
    expect.arrayContaining(['review:A', 'review:B', `hold:gap:${collabId}:gap:B:0`]),
  );
  expect(new Set(keys).size).toBe(keys.length);
  expect(state.collab.phase).toBe('escalated');
};

describe('the cross-review', () => {
  it.each([
    ['after the review insert', isReviewInsertOf('A'), 'after'],
    ['before the gap insert', isInsertInto('gap'), 'before'],
    ['after the gap insert', isInsertInto('gap'), 'after'],
    ['before the gap’s hold insert', isInsertInto('hold'), 'before'],
    ['before the review’s log entry', isLogOf('review:A'), 'before'],
  ] as const)(
    're-derives the same gaps from the one stored review when a delivery crashes %s',
    async (_name, match, when) => {
      const h = setup();
      await h.seal();
      h.store.crashAt({ match, when });
      const report = await h.queue.drain(h.worker);
      expect(report.crashed).toBe(1);
      expect(h.model.callsOf(turnIdOf('review', 'A'))).toBe(1);
      expect(h.model.callsOf(turnIdOf('review', 'B'))).toBe(1);
      await expectConverged(h);
    },
  );

  it('keeps a seat’s gaps from one model reply when a stale consumer replies after a crash between the review and its gaps', async () => {
    const h = setup({
      [turnIdOf('position', 'A')]: [positions.A],
      [turnIdOf('position', 'B')]: [positions.B],
      [turnIdOf('review', 'B')]: [outputOf(reviewB)],
    });
    await h.seal();
    await h.worker(eventOf('position', 'A'));
    await h.worker(eventOf('position', 'B'));
    expect((await h.stateOf()).collab.phase).toBe('reviewing');
    const stale = await h.work.begin(eventOf('review', 'A'), 'lease-stale');
    if (stale.kind !== 'claimed') throw new Error(stale.kind);
    h.memory.expireLeases();
    const fresh = await h.work.begin(eventOf('review', 'A'), 'lease-fresh');
    if (fresh.kind !== 'claimed') throw new Error(fresh.kind);
    h.store.crashAt({ match: isReviewInsertOf('A'), when: 'after' });
    await expect(
      h.work.finish(fresh.turn, { outcome: outputOf(reviewA), objectIds: [] }),
    ).rejects.toBeInstanceOf(InjectedCrash);
    expect((await h.stateOf()).gaps).toEqual([]);
    await h.work.finish(stale.turn, { outcome: outputOf(lateReviewA), objectIds: [] });
    await h.queue.drain(h.worker);
    expect(h.model.callsOf(turnIdOf('review', 'A'))).toBe(0);
    await expectConverged(h);
  });

  it('holds a gap citing its raiser’s private object, so the other seat sees it only as withheld, and credits every gap to its raiser', async () => {
    const h = setup();
    await h.seal();
    await h.queue.drain(h.worker);
    await expectConverged(h);
    const gapsFor = async (actor: Actor) => {
      const view = await h.panel(actor);
      if (view.phase !== 'escalated') throw new Error(`expected escalated, got ${view.phase}`);
      return view.gaps;
    };
    const seenByA = await gapsFor(asA);
    expect(
      seenByA.map(({ id, raisedBy, visibility, hold }) => ({ id, raisedBy, visibility, hold })),
    ).toEqual([
      { id: `${collabId}:gap:A:0`, raisedBy: 'A', visibility: 'visible', hold: null },
      {
        id: `${collabId}:gap:B:0`,
        raisedBy: 'B',
        visibility: 'withheld',
        hold: { status: 'held', canShare: false, canDecline: false },
      },
      { id: `${collabId}:gap:B:1`, raisedBy: 'B', visibility: 'visible', hold: null },
    ]);
    expect(JSON.stringify(seenByA)).not.toContain('Paging coverage');
    expect(JSON.stringify(seenByA)).not.toContain('confluence:201');
    const seenByB = await gapsFor(asB);
    expect(seenByB.map(({ visibility }) => visibility)).toEqual(['visible', 'visible', 'visible']);
    expect(seenByB[1]).toMatchObject({
      text: 'Paging coverage is too thin to watch a launch',
      citations: [{ kind: 'object', objectId: 'confluence:201' }],
    });
    const log = await h.engine.log({ collabId, actor: asA });
    if (!log.ok) throw new Error(log.error.code);
    expect(JSON.stringify(log.value)).not.toContain('confluence:201');
  });

  it('stays in reviewing while a review turn has failed, with the other seat’s gaps derived', async () => {
    const h = setup({
      [turnIdOf('position', 'A')]: [positions.A],
      [turnIdOf('position', 'B')]: [positions.B],
      [turnIdOf('review', 'A')]: [outputOf(reviewA)],
      [turnIdOf('review', 'B')]: [invalid, invalid],
    });
    await h.seal();
    await h.queue.drain(h.worker);
    const state = await h.stateOf();
    expect(state.turns.find((turn) => turn.id === turnIdOf('review', 'B'))).toMatchObject({
      status: 'failed',
      attempts: 2,
    });
    expect(state.gaps).toEqual(gapsOf('A', reviewA));
    expect(state.collab.phase).toBe('reviewing');
  });
});
