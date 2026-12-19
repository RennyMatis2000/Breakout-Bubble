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
  ReviewGap,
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
import { promptBudget } from '../domain';
import { callTokens, createTurnsWorker } from '../turns';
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
  readonly calls: ModelCall[] = [];
  private readonly script: Map<string, ModelOutcome[]>;

  constructor(script: Readonly<Record<string, readonly ModelOutcome[]>>) {
    this.script = new Map(
      Object.entries(script).map(([turnId, replies]) => [turnId, [...replies]]),
    );
  }

  call(call: ModelCall): Promise<ModelOutcome> {
    this.calls.push(call);
    return Promise.resolve(this.script.get(call.turnId)?.shift() ?? invalid);
  }

  callsOf(turnId: string): number {
    return this.calls.filter((call) => call.turnId === turnId).length;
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

const loadTestGap: ReviewGap = {
  targetClaim: 'A:0',
  text: 'The load test is still pending',
  citations: ['confluence:200'],
  severity: 'medium',
  needsJudgement: false,
  domain: null,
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
    loadTestGap,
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

const setup = (
  script: Readonly<Record<string, readonly ModelOutcome[]>> = fullScript,
  lenses: OpenLenses = demoLenses,
) => {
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
    publisher: ports.publisher,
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
      readLenses: () => Promise.resolve(lenses),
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
  expect(state.gaps.toSorted((left, right) => left.id.localeCompare(right.id))).toEqual(
    [...gapsOf('A', reviewA), ...gapsOf('B', reviewB)].map((gap) =>
      gap.id === `${collabId}:gap:B:1` ? { ...gap, status: 'agreed' } : gap,
    ),
  );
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

  it('rejects a gap whose target is not a claim id the review prompt showed from the other side, so no model text reaches the other seat through it', async () => {
    const leakyTarget: ReviewBody = {
      gaps: [{ ...loadTestGap, targetClaim: 'A:0 (see confluence:201: on call next week)' }],
      asks: [],
    };
    const ownTarget: ReviewBody = {
      gaps: [{ ...loadTestGap, targetClaim: 'B:0' }],
      asks: [],
    };
    const h = setup({
      [turnIdOf('position', 'A')]: [positions.A],
      [turnIdOf('position', 'B')]: [positions.B],
      [turnIdOf('review', 'A')]: [outputOf(reviewA)],
      [turnIdOf('review', 'B')]: [outputOf(leakyTarget), outputOf(ownTarget)],
    });
    await h.seal();
    await h.queue.drain(h.worker);
    const state = await h.stateOf();
    expect(state.turns.find((turn) => turn.id === turnIdOf('review', 'B'))).toMatchObject({
      status: 'failed',
      attempts: 2,
      errorCode:
        'reply:gaps[0].targetClaim is not the id of a claim of the other side shown in this prompt',
    });
    const retried = h.model.calls.filter((call) => call.turnId === turnIdOf('review', 'B'))[1];
    expect(retried?.prompt.system).toContain(
      'gaps[0].targetClaim is not the id of a claim of the other side shown in this prompt',
    );
    expect(state.reviews.map((row) => row.seat)).toEqual(['A']);
    expect(state.gaps).toEqual(gapsOf('A', reviewA));
    const view = await h.panel(asA);
    expect(JSON.stringify(view)).not.toContain('on call next week');
  });

  it('tells a review whose prompt shows none of the other side’s claims to return no gaps, and stores the empty review that follows', async () => {
    const heldA = outputOf({
      stance: 'Ship it behind a flag',
      claims: [{ text: 'Spend fits the quarter', citations: ['confluence:101'] }],
    });
    const guessed: ReviewBody = { gaps: [loadTestGap], asks: [] };
    const empty: ReviewBody = { gaps: [], asks: [] };
    const h = setup({
      [turnIdOf('position', 'A')]: [heldA],
      [turnIdOf('position', 'B')]: [positions.B],
      [turnIdOf('review', 'A')]: [outputOf(reviewA)],
      [turnIdOf('review', 'B')]: [outputOf(guessed), outputOf(empty)],
    });
    await h.seal();
    await h.queue.drain(h.worker);
    const state = await h.stateOf();
    const [first, second] = h.model.calls.filter((call) => call.turnId === turnIdOf('review', 'B'));
    expect(first?.prompt.user).toContain(
      "The other side's claims:\nNone shown: no claim of theirs reached you, so there is no claim to target and gaps must be empty.",
    );
    expect(first?.prompt.user).not.toContain('Spend fits the quarter');
    expect(first?.prompt.system).toContain('When none is listed, return no gaps.');
    expect(second?.prompt.system).toContain(
      'Your previous reply was rejected: gaps must be empty: this prompt shows no claim of the other side to target',
    );
    expect(state.turns.find((turn) => turn.id === turnIdOf('review', 'B'))).toMatchObject({
      status: 'done',
      attempts: 2,
    });
    expect(state.reviews.find((row) => row.seat === 'B')?.body).toEqual(empty);
  });

  it('withholds from the other seat a stored gap whose target is not one of that seat’s claims', async () => {
    const h = setup();
    await h.seal();
    await h.queue.drain(h.worker);
    const stray = gapsOf('B', {
      gaps: [{ ...loadTestGap, targetClaim: 'A:0 on call next week' }],
      asks: [],
    }).map((gap) => ({ ...gap, id: `${collabId}:gap:B:9` }));
    await h.memory.insert('gap', stray);
    const view = await h.panel(asA);
    if (view.phase !== 'escalated') throw new Error(view.phase);
    expect(view.gaps.find((gap) => gap.id === `${collabId}:gap:B:9`)).toMatchObject({
      visibility: 'withheld',
    });
    expect(JSON.stringify(view.gaps)).not.toContain('on call next week');
  });

  it('accepts a gap citing an object the other side’s claim cites, and still holds a gap that also cites its raiser’s private object', async () => {
    const citesPeerClaim: ReviewBody = {
      gaps: [
        {
          targetClaim: 'B:0',
          text: 'The load test page says only that it is pending, not that it is blocked',
          citations: ['confluence:200'],
          severity: 'medium',
          needsJudgement: true,
          domain: 'product',
        },
        {
          targetClaim: 'B:0',
          text: 'Spend on the rollout is capped at forty',
          citations: ['confluence:200', 'confluence:101'],
          severity: 'high',
          needsJudgement: true,
          domain: 'product',
        },
      ],
      asks: [],
    };
    const h = setup({
      [turnIdOf('position', 'A')]: [positions.A],
      [turnIdOf('position', 'B')]: [positions.B],
      [turnIdOf('review', 'A')]: [outputOf(citesPeerClaim)],
      [turnIdOf('review', 'B')]: [outputOf({ gaps: [], asks: [] })],
    });
    await h.seal();
    await h.queue.drain(h.worker);
    const [call] = h.model.calls.filter((row) => row.turnId === turnIdOf('review', 'A'));
    expect(call?.prompt.user).toContain('- B:0: Nobody has run the load test yet [confluence:200]');
    const state = await h.stateOf();
    expect(h.model.callsOf(turnIdOf('review', 'A'))).toBe(1);
    expect(state.gaps).toEqual(gapsOf('A', citesPeerClaim));
    expect(state.holds).toEqual([
      expect.objectContaining({ itemKind: 'gap', itemId: `${collabId}:gap:A:1`, status: 'held' }),
    ]);
    expect(state.collab.phase).toBe('escalated');
    const view = await h.panel(asB);
    if (view.phase !== 'escalated') throw new Error(view.phase);
    expect(view.gaps.map(({ id, visibility }) => ({ id, visibility }))).toEqual([
      { id: `${collabId}:gap:A:0`, visibility: 'visible' },
      { id: `${collabId}:gap:A:1`, visibility: 'withheld' },
    ]);
    expect(JSON.stringify(view.gaps)).not.toContain('confluence:101');
  });

  it('runs both review turns on long positions and a full lens, cutting the revealed material to its cap', async () => {
    const page = (seat: string, n: number): LensObject =>
      lensObject(
        `confluence:${seat}${String(n).padStart(2, '0')}`,
        `Page ${String(n)} ${'lorem ipsum dolor sit amet '.repeat(8)}`.slice(0, 200),
        `Page ${String(n)} body ${'consectetur adipiscing elit sed do '.repeat(20)}`.slice(0, 600),
      );
    const pages = (seat: string) => Array.from({ length: 12 }, (_, n) => page(seat, n));
    const lenses: OpenLenses = {
      ...demoLenses,
      initiator: {
        ...demoLenses.initiator,
        lens: { objects: pages('1'), cardStatus: 'missing' },
        readableByOther: pages('1')
          .slice(0, 6)
          .map((row) => row.objectId),
      },
      other: {
        ...demoLenses.other,
        lens: { objects: pages('2'), cardStatus: 'missing' },
        readableByOther: pages('2')
          .slice(0, 6)
          .map((row) => row.objectId),
      },
    };
    const longPosition = (seat: string) =>
      outputOf({
        stance: `Hold the launch ${'until every safeguard is ready '.repeat(100)}`,
        claims: Array.from({ length: 8 }, (_, n) => ({
          text: `Claim ${String(n)}: ${'the rollout needs this specific safeguard in place before launch, '.repeat(6)}`.slice(
            0,
            300,
          ),
          citations: [`confluence:${seat}0${String(n % 6)}`],
        })),
      });
    const none = outputOf({ gaps: [], asks: [] });
    const h = setup(
      {
        [turnIdOf('position', 'A')]: [longPosition('1')],
        [turnIdOf('position', 'B')]: [longPosition('2')],
        [turnIdOf('review', 'A')]: [none],
        [turnIdOf('review', 'B')]: [none],
      },
      lenses,
    );
    await h.seal();
    await h.queue.drain(h.worker);
    const state = await h.stateOf();
    expect(state.positions.map((row) => row.claims.length)).toEqual([8, 8]);
    expect(state.turns.filter((turn) => turn.kind === 'review').map((turn) => turn.status)).toEqual(
      ['done', 'done'],
    );
    expect(state.decisions).toEqual([]);
    expect(state.collab.phase).toBe('closed');
    for (const seat of ['A', 'B'] as const) {
      const calls = h.model.calls.filter((call) => call.turnId === turnIdOf('review', seat));
      expect(calls).toHaveLength(1);
      const [call] = calls;
      if (call === undefined) throw new Error('no review call');
      expect(callTokens(call.prompt, call.tool)).toBeLessThanOrEqual(promptBudget.perCall);
      const other = seat === 'A' ? 'B' : 'A';
      const shown = [...call.prompt.user.matchAll(new RegExp(`^- (${other}:\\d+): `, 'gm'))].map(
        (match) => match[1],
      );
      expect(shown.length).toBeGreaterThan(0);
      expect(shown.length).toBeLessThan(8);
      expect(shown).toEqual(shown.map((_, n) => `${other}:${String(n)}`));
    }
  });
});
