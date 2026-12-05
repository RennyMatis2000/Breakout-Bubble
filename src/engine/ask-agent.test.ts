import { describe, expect, it } from 'vitest';
import type {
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
const askId = (seat: SeatId, index: number) => `${collabId}:ask:${seat}:${String(index)}`;
const answerTurn = (seat: SeatId, index: number) => `${askId(seat, index)}:answer`;
const gapId = (seat: SeatId, index: number) => `${collabId}:gap:${seat}:${String(index)}`;
const turnIdOf = (kind: 'position' | 'review', seat: SeatId) => `${collabId}:${kind}:${seat}`;

const outputOf = (output: unknown, tokensIn = 100): ModelOutcome => ({
  status: 'output',
  route: 'cloudflare',
  output,
  tokensIn,
  tokensOut: 30,
});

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
    return Promise.resolve(this.script.get(call.turnId)?.shift() ?? outputOf(null));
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

const lenses: OpenLenses = {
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

const positions: Readonly<Record<SeatId, unknown>> = {
  A: {
    stance: 'Ship it behind a flag',
    claims: [
      { text: 'Every rollout step keeps a flag to turn it off', citations: ['confluence:100'] },
    ],
  },
  B: {
    stance: 'Wait one sprint',
    claims: [{ text: 'Nobody has run the load test yet', citations: ['confluence:200'] }],
  },
};

const openQuestionA = 'Who owns the date of the load test?';
const privateQuestionA = 'Is spend capped at forty this quarter?';
const heldGapQuestionB = 'Who watches the launch?';
const openQuestionB = 'When will the load test run?';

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
    { gapIndex: 0, question: openQuestionA },
    { gapIndex: 0, question: privateQuestionA },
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
    { gapIndex: 0, question: heldGapQuestionB },
    { gapIndex: 1, question: openQuestionB },
  ],
};

const heldAnswer = { answer: 'Nobody is free to own it that week', citations: ['confluence:201'] };
const sharedAnswer = {
  answer: 'The rollout plan runs it before each flag flips',
  citations: ['confluence:100'],
};

const fullScript = (tokensIn = 100): Readonly<Record<string, readonly ModelOutcome[]>> => ({
  [turnIdOf('position', 'A')]: [outputOf(positions.A, tokensIn)],
  [turnIdOf('position', 'B')]: [outputOf(positions.B, tokensIn)],
  [turnIdOf('review', 'A')]: [outputOf(reviewA, tokensIn)],
  [turnIdOf('review', 'B')]: [outputOf(reviewB, tokensIn)],
  [answerTurn('A', 0)]: [outputOf(heldAnswer)],
  [answerTurn('B', 1)]: [outputOf(sharedAnswer)],
});

const setup = (script: Readonly<Record<string, readonly ModelOutcome[]>> = fullScript()) => {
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
  const logger = createLogger(() => undefined);
  const options = { logger, newId: () => collabId };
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
  const revealedView = async (actor: Actor) => {
    const view: PanelView = await engine.panel({ workItemKey: 'KAN-1', collabId, actor });
    if (!('asks' in view)) throw new Error(`expected a revealed view, got ${view.phase}`);
    return view;
  };
  const answerOf = async (actor: Actor, gap: string, ask: string) =>
    (await revealedView(actor)).gaps
      .find((row) => row.id === gap)
      ?.answers.find((row) => row.askId === ask);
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
  return {
    clock,
    memory,
    store,
    queue,
    model,
    engine,
    work,
    worker,
    seal,
    stateOf,
    revealedView,
    answerOf,
    decideAll,
  };
};

const isAskInsert = ({ method, table }: StatementInfo): boolean =>
  method === 'insert' && table === 'ask';

const isAnswerHoldInsert = ({ method, table, args }: StatementInfo): boolean =>
  method === 'insert' &&
  table === 'hold' &&
  (args[0] as readonly { itemKind: string }[]).some((row) => row.itemKind === 'answer');

const isAnswerUpdate = ({ method, table }: StatementInfo): boolean =>
  method === 'update' && table === 'ask';

const isLogOf =
  (effectKey: string) =>
  ({ method, args }: StatementInfo): boolean =>
    method === 'appendLog' && (args[0] as { effectKey: string }).effectKey === effectKey;

const asksOf = async (h: ReturnType<typeof setup>) =>
  (await h.stateOf()).asks
    .map(({ id, fromSeat, toSeat, gapId: gap, status }) => ({
      id,
      fromSeat,
      toSeat,
      gapId: gap,
      status,
    }))
    .toSorted((left, right) => left.id.localeCompare(right.id));

const expectedAsks = [
  { id: askId('A', 0), fromSeat: 'A', toSeat: 'B', gapId: gapId('A', 0), status: 'answered' },
  { id: askId('A', 1), fromSeat: 'A', toSeat: 'B', gapId: gapId('A', 0), status: 'withheld' },
  { id: askId('B', 0), fromSeat: 'B', toSeat: 'A', gapId: gapId('B', 0), status: 'withheld' },
  { id: askId('B', 1), fromSeat: 'B', toSeat: 'A', gapId: gapId('B', 1), status: 'answered' },
];

describe('the asks and answer turns', () => {
  it('derives no ask and no answer turn before the reveal, even from a stored review', async () => {
    const h = setup();
    await h.seal();
    await h.memory.insert('review', [
      { collabId, seat: 'A', body: reviewA, submittedAt: '', turnId: turnIdOf('review', 'A') },
    ]);
    await h.engine.panel({ workItemKey: 'KAN-1', collabId, actor: asA });
    const state = await h.stateOf();
    expect(state.collab.revealedAt).toBeNull();
    expect(state.asks).toEqual([]);
    expect(state.turns.some((turn) => turn.kind === 'answer')).toBe(false);
  });

  it.each([
    ['before the ask insert', isAskInsert, 'before'],
    ['after the ask insert', isAskInsert, 'after'],
    ['after the answer is stored', isAnswerUpdate, 'after'],
    ['before the answer’s hold insert', isAnswerHoldInsert, 'before'],
    ['before the answer’s log entry', isLogOf(`answer:${askId('A', 0)}`), 'before'],
  ] as const)(
    'derives at most two asks per side after the reveal and answers each once when a delivery crashes %s',
    async (_name, match, when) => {
      const h = setup();
      await h.seal();
      h.store.crashAt({ match, when });
      const report = await h.queue.drain(h.worker);
      expect(report.crashed).toBe(1);
      expect(await asksOf(h)).toEqual(expectedAsks);
      expect(h.model.callsOf(answerTurn('A', 0))).toBe(1);
      expect(h.model.callsOf(answerTurn('B', 1))).toBe(1);
      const state = await h.stateOf();
      const keys = state.log.map((entry) => entry.effectKey);
      expect(new Set(keys).size).toBe(keys.length);
      expect(keys).toEqual(
        expect.arrayContaining([
          `ask:${askId('A', 0)}`,
          `hold:ask:${askId('A', 1)}`,
          `hold:ask:${askId('B', 0)}`,
          `ask:${askId('B', 1)}`,
          `answer:${askId('A', 0)}`,
          `answer:${askId('B', 1)}`,
          `hold:answer:${askId('A', 0)}`,
        ]),
      );
      expect(state.collab.phase).toBe('escalated');
    },
  );

  it('rejects a review with a third ask, so a side never asks more than two', async () => {
    const third: ReviewBody = {
      ...reviewA,
      asks: [...reviewA.asks, { gapIndex: null, question: 'And a third question?' }],
    };
    const h = setup({
      ...fullScript(),
      [turnIdOf('review', 'A')]: [outputOf(third), outputOf(reviewA)],
    });
    await h.seal();
    await h.queue.drain(h.worker);
    expect(h.model.callsOf(turnIdOf('review', 'A'))).toBe(2);
    expect(await asksOf(h)).toEqual(expectedAsks);
  });

  it('derives no ask, no answer turn and no model call from an ask that names no gap, and keeps the index of the next', async () => {
    const gapless = 'Who signs off the rollout date?';
    const review: ReviewBody = {
      ...reviewA,
      asks: [
        { gapIndex: null, question: gapless },
        { gapIndex: 0, question: openQuestionA },
      ],
    };
    const h = setup({
      ...fullScript(),
      [turnIdOf('review', 'A')]: [outputOf(review)],
      [answerTurn('A', 0)]: [outputOf(sharedAnswer)],
      [answerTurn('A', 1)]: [outputOf(heldAnswer)],
    });
    await h.seal();
    await h.queue.drain(h.worker);
    const state = await h.stateOf();
    expect(state.asks.map((ask) => ask.id)).not.toContain(askId('A', 0));
    expect(state.turns.map((turn) => turn.id)).not.toContain(answerTurn('A', 0));
    expect(h.model.callsOf(answerTurn('A', 0))).toBe(0);
    expect(state.log.filter((entry) => entry.refId === askId('A', 0))).toEqual([]);
    const prompts = h.model.calls.map((call) => `${call.prompt.system}\n${call.prompt.user}`);
    expect(prompts.filter((prompt) => prompt.includes(gapless))).toEqual([]);
    expect((await asksOf(h)).filter((ask) => ask.fromSeat === 'A')).toEqual([
      { id: askId('A', 1), fromSeat: 'A', toSeat: 'B', gapId: gapId('A', 0), status: 'answered' },
    ]);
    expect(h.model.callsOf(answerTurn('A', 1))).toBe(1);
    expect(state.collab.phase).toBe('escalated');
  });

  it('never sends a withheld ask to the other agent: one overlapping the asker’s private excerpts, or one about a held gap', async () => {
    const h = setup();
    await h.seal();
    await h.queue.drain(h.worker);
    const state = await h.stateOf();
    expect(state.turns.map((turn) => turn.id)).not.toContain(answerTurn('A', 1));
    expect(state.turns.map((turn) => turn.id)).not.toContain(answerTurn('B', 0));
    const prompts = h.model.calls.map((call) => `${call.prompt.system}\n${call.prompt.user}`);
    expect(prompts.filter((prompt) => prompt.includes(privateQuestionA))).toEqual([]);
    expect(prompts.filter((prompt) => prompt.includes(heldGapQuestionB))).toEqual([]);
    const answerCall = h.model.calls.find((call) => call.turnId === answerTurn('A', 0));
    expect(answerCall?.prompt.user).toContain(`Question: ${openQuestionA}`);
    expect(answerCall?.replay?.key).toMatchObject({ kind: 'answer', persona: 'sam', index: 0 });

    const seenByB = (await h.revealedView(asB)).asks;
    expect(seenByB.find((ask) => ask.id === askId('A', 1))?.question).toEqual({
      visibility: 'withheld',
    });
    expect(JSON.stringify(seenByB)).not.toContain(privateQuestionA);
    const seenByA = (await h.revealedView(asA)).asks;
    expect(seenByA.find((ask) => ask.id === askId('B', 0))?.question).toEqual({
      visibility: 'withheld',
    });
    expect(seenByA.find((ask) => ask.id === askId('A', 1))?.question).toEqual({
      visibility: 'visible',
      text: privateQuestionA,
    });
  });

  it('holds an answer citing its author’s private object until its owner shares it, and attaches a shared one to its gap', async () => {
    const h = setup();
    await h.seal();
    await h.queue.drain(h.worker);
    expect((await h.stateOf()).holds).toContainEqual(
      expect.objectContaining({ itemKind: 'answer', itemId: askId('A', 0), seat: 'B' }),
    );
    expect(await h.answerOf(asA, gapId('A', 0), askId('A', 0))).toEqual({
      askId: askId('A', 0),
      hold: { status: 'held', canShare: false, canDecline: false },
      visibility: 'withheld',
    });
    expect(JSON.stringify(await h.revealedView(asA))).not.toContain(heldAnswer.answer);
    expect(await h.answerOf(asB, gapId('A', 0), askId('A', 0))).toMatchObject({
      hold: { status: 'held', canShare: true, canDecline: true },
      visibility: 'visible',
      text: heldAnswer.answer,
    });
    expect(await h.answerOf(asA, gapId('B', 1), askId('B', 1))).toMatchObject({
      hold: null,
      visibility: 'visible',
      text: sharedAnswer.answer,
      citations: [{ kind: 'object', objectId: 'confluence:100' }],
    });
    expect(await h.answerOf(asB, gapId('B', 1), askId('B', 1))).toMatchObject({
      visibility: 'visible',
      text: sharedAnswer.answer,
    });

    const item = { collabId, itemKind: 'answer', itemId: askId('A', 0) } as const;
    expect(await h.engine.share({ ...item, actor: asA })).toMatchObject({
      ok: false,
      error: { code: 'not-allowed' },
    });
    expect(await h.engine.share({ ...item, actor: asB })).toMatchObject({ ok: true });
    expect(await h.answerOf(asA, gapId('A', 0), askId('A', 0))).toMatchObject({
      hold: { status: 'shared', canShare: false, canDecline: false },
      visibility: 'visible',
      text: heldAnswer.answer,
    });
  });

  it.each([
    ['declined', 'decline'],
    ['left held until close', null],
  ] as const)('never lets an answer cross once it is %s', async (_name, command) => {
    const h = setup();
    await h.seal();
    await h.queue.drain(h.worker);
    const item = { collabId, itemKind: 'answer', itemId: askId('A', 0) } as const;
    if (command !== null) {
      expect(await h.engine.decline({ ...item, actor: asB })).toMatchObject({ ok: true });
    }
    await h.decideAll();
    const state = await h.stateOf();
    expect(state.collab.phase).toBe('closed');
    const hold = state.holds.find((row) => row.itemKind === 'answer');
    expect(hold?.status).toBe(command === null ? 'expired' : 'declined');
    expect(state.log.map((entry) => entry.effectKey)).toContain(
      command === null ? `expire:answer:${askId('A', 0)}` : `decline:answer:${askId('A', 0)}`,
    );
    expect(await h.engine.share({ ...item, actor: asB })).toMatchObject({ ok: false });
    expect(await h.answerOf(asA, gapId('A', 0), askId('A', 0))).toMatchObject({
      visibility: 'withheld',
      hold: { canShare: false, canDecline: false },
    });
    expect(JSON.stringify(await h.revealedView(asA))).not.toContain(heldAnswer.answer);
    expect(h.memory.rows('hold', { itemKind: 'answer', status: 'shared' })).toEqual([]);
  });

  it('waits to resolve until every queued answer turn has finished, a held answer included, and the sweep pushes a lost one again', async () => {
    const h = setup();
    await h.seal();
    await h.queue.drain((event: TurnEvent) =>
      event.turnId.endsWith(':answer') ? Promise.resolve({ status: 'done' }) : h.worker(event),
    );
    const waiting = await h.stateOf();
    expect(waiting.reviews).toHaveLength(2);
    expect(
      waiting.turns.filter((turn) => turn.kind === 'answer').map((turn) => turn.status),
    ).toEqual(['queued', 'queued']);
    expect(waiting.collab.phase).toBe('reviewing');
    expect(waiting.decisions).toEqual([]);

    h.clock.advance(61_000);
    expect(await h.work.sweep()).toBe(1);
    await h.queue.drain(h.worker);
    const state = await h.stateOf();
    expect(state.turns.filter((turn) => turn.kind === 'answer').map((turn) => turn.status)).toEqual(
      ['done', 'done'],
    );
    expect(state.holds.find((row) => row.itemKind === 'answer')?.status).toBe('held');
    expect(state.collab.phase).toBe('escalated');
  });

  it('resolves once an answer turn has failed', async () => {
    const h = setup({
      ...fullScript(),
      [answerTurn('A', 0)]: [outputOf(null), outputOf(null)],
    });
    await h.seal();
    await h.queue.drain(h.worker);
    h.clock.advance(3_600_000);
    await h.work.sweep();
    await h.queue.drain(h.worker);
    const state = await h.stateOf();
    expect(state.turns.find((turn) => turn.id === answerTurn('A', 0))?.status).toBe('failed');
    expect(state.collab.phase).toBe('escalated');
  });

  it('expires every open ask when an answer turn is claimed after the breakout spent 50k tokens, then resolves with what it has', async () => {
    const h = setup(fullScript(12_500));
    await h.seal();
    await h.queue.drain(h.worker);
    const state = await h.stateOf();
    expect(h.model.callsOf(answerTurn('A', 0))).toBe(0);
    expect(h.model.callsOf(answerTurn('B', 1))).toBe(0);
    expect(await asksOf(h)).toEqual(
      expectedAsks.map((ask) => (ask.status === 'answered' ? { ...ask, status: 'expired' } : ask)),
    );
    expect(state.turns.filter((turn) => turn.kind === 'answer').map((turn) => turn.status)).toEqual(
      ['done', 'done'],
    );
    expect(state.log.map((entry) => entry.effectKey)).toEqual(
      expect.arrayContaining([`expire:ask:${askId('A', 0)}`, `expire:ask:${askId('B', 1)}`]),
    );
    expect(state.collab.phase).toBe('escalated');
  });

  it('expires the remaining ask once the first answer pushes the breakout over the ceiling', async () => {
    const h = setup({
      ...fullScript(12_390),
      [answerTurn('A', 0)]: [outputOf(heldAnswer, 400)],
      [answerTurn('B', 1)]: [outputOf(sharedAnswer, 400)],
    });
    await h.seal();
    await h.queue.drain(h.worker);
    const statuses = (await asksOf(h))
      .filter((ask) => ask.status !== 'withheld')
      .map((ask) => ask.status)
      .toSorted();
    expect(statuses).toEqual(['answered', 'expired']);
    expect(h.model.callsOf(answerTurn('A', 0)) + h.model.callsOf(answerTurn('B', 1))).toBe(1);
    expect((await h.stateOf()).collab.phase).toBe('escalated');
  });

  it('leaves an ask expired when its answer turn was in flight while the ceiling expired it', async () => {
    const bothOpen: ReviewBody = {
      ...reviewB,
      asks: [
        { gapIndex: 1, question: 'Which week is the load test booked for?' },
        { gapIndex: 1, question: openQuestionB },
      ],
    };
    const h = setup({
      ...fullScript(12_390),
      [turnIdOf('review', 'B')]: [outputOf(bothOpen, 12_390)],
      [answerTurn('B', 1)]: [outputOf({ answer: 'Next week', citations: [] }, 400)],
    });
    await h.seal();
    await h.queue.drain((event: TurnEvent) =>
      event.turnId.endsWith(':answer') ? Promise.resolve({ status: 'done' }) : h.worker(event),
    );
    const inFlight = await h.work.begin({ collabId, turnId: answerTurn('A', 0) }, 'in-flight');
    if (inFlight.kind !== 'claimed') throw new Error(`expected a claim, got ${inFlight.kind}`);
    await h.worker({ collabId, turnId: answerTurn('B', 1) });
    await h.worker({ collabId, turnId: answerTurn('B', 0) });
    expect((await h.stateOf()).asks.find((ask) => ask.id === askId('A', 0))?.status).toBe(
      'expired',
    );
    await h.work.finish(inFlight.turn, {
      outcome: outputOf({
        answer: 'The rollout plan owner books it',
        citations: ['confluence:100'],
      }),
      objectIds: [],
    });
    const state = await h.stateOf();
    const ask = state.asks.find((row) => row.id === askId('A', 0));
    expect(ask?.status).toBe('expired');
    expect(ask?.answer).toBeNull();
    expect(state.log.map((entry) => entry.effectKey)).not.toContain(`answer:${askId('A', 0)}`);
  });

  it('shares and declines a held item with one conditional update from held, so a repeat changes nothing and the other command is refused', async () => {
    const h = setup();
    await h.seal();
    await h.queue.drain(h.worker);
    const item = { collabId, itemKind: 'answer', itemId: askId('A', 0) } as const;
    const [shared, declined] = await Promise.all([
      h.engine.share({ ...item, actor: asB }),
      h.engine.decline({ ...item, actor: asB }),
    ]);
    const winner = shared.ok ? 'share' : 'decline';
    expect([shared.ok, declined.ok].filter(Boolean)).toHaveLength(1);
    const again =
      winner === 'share'
        ? await h.engine.share({ ...item, actor: asB })
        : await h.engine.decline({ ...item, actor: asB });
    expect(again).toMatchObject({ ok: true, phase: 'escalated' });
    const other =
      winner === 'share'
        ? await h.engine.decline({ ...item, actor: asB })
        : await h.engine.share({ ...item, actor: asB });
    expect(other).toMatchObject({ ok: false, error: { code: 'conflict' } });
    const state = await h.stateOf();
    expect(state.holds.find((row) => row.itemKind === 'answer')?.status).toBe(
      winner === 'share' ? 'shared' : 'declined',
    );
    const resolved = state.log.filter((entry) => entry.refId === askId('A', 0));
    expect(resolved.filter((entry) => entry.effect === winner)).toHaveLength(1);
    expect(
      resolved.filter((entry) => entry.effect === 'share' || entry.effect === 'decline'),
    ).toHaveLength(1);
    expect(
      await h.engine.share({ collabId, itemKind: 'answer', itemId: askId('B', 1), actor: asA }),
    ).toMatchObject({ ok: false, error: { code: 'not-found' } });
  });

  it('logs a share once when the command crashes after the hold update and is repeated', async () => {
    const h = setup();
    await h.seal();
    await h.queue.drain(h.worker);
    const item = { collabId, itemKind: 'answer', itemId: askId('A', 0), actor: asB } as const;
    h.store.crashAt({
      match: ({ method, table }) => method === 'update' && table === 'hold',
      when: 'after',
    });
    await expect(h.engine.share(item)).rejects.toThrow();
    expect(await h.engine.share(item)).toMatchObject({ ok: true });
    const keys = (await h.stateOf()).log.map((entry) => entry.effectKey);
    expect(keys.filter((key) => key === `share:answer:${askId('A', 0)}`)).toHaveLength(1);
  });
});
