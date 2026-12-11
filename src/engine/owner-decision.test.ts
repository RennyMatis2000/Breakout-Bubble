import { describe, expect, it } from 'vitest';
import type {
  CommandResult,
  DecisionPage,
  LensObject,
  ModelCall,
  ModelOutcome,
  ModelPing,
  ObjectId,
  OpenLenses,
  PublishOutcome,
  ReviewBody,
  ReviewGap,
  SeatId,
} from '../domain';
import { publishTurnIdOf } from '../domain';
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
import { publishAttempts } from './turn-work';
import type {
  DecisionPublisher,
  GuardFor,
  ModelAdapter,
  Patch,
  Ports,
  Tables,
  TurnEvent,
  UpdatableTable,
} from './ports';

const collabId = 'c1';
const asA: Actor = { accountId: 'acc-1', actAs: 'A' };
const asB: Actor = { accountId: 'acc-1', actAs: 'B' };
const gapId = (seat: SeatId, index: number) => `${collabId}:gap:${seat}:${String(index)}`;
const stanceDecision = `${collabId}:decision:stance`;
const gapDecision = `${collabId}:decision:${gapId('A', 0)}`;
const heldGapDecision = `${collabId}:decision:${gapId('B', 0)}`;

const outputOf = (output: unknown): ModelOutcome => ({
  status: 'output',
  route: 'cloudflare',
  output,
  tokensIn: 100,
  tokensOut: 30,
});

class TurnModel implements ModelAdapter {
  private readonly script: Map<string, ModelOutcome[]>;

  constructor(script: Readonly<Record<string, readonly ModelOutcome[]>>) {
    this.script = new Map(
      Object.entries(script).map(([turnId, replies]) => [turnId, [...replies]]),
    );
  }

  call(call: ModelCall): Promise<ModelOutcome> {
    return Promise.resolve(this.script.get(call.turnId)?.shift() ?? outputOf(null));
  }

  ping(): Promise<ModelPing> {
    return Promise.resolve({ routes: [], activeCheckSet: null });
  }
}

class TitledConfluence implements DecisionPublisher {
  readonly created: string[] = [];
  readonly writes: DecisionPage[] = [];
  private readonly byTitle = new Map<string, string>();

  publish(page: DecisionPage): Promise<PublishOutcome> {
    this.writes.push(page);
    const found = this.byTitle.get(page.title);
    const pageId = found ?? `page-${String(this.byTitle.size + 1)}`;
    if (found === undefined) {
      this.byTitle.set(page.title, pageId);
      this.created.push(pageId);
    }
    return Promise.resolve({
      status: 'published',
      pageId,
      pageVersion: page.collabVersion,
      url: `https://example.invalid/wiki/pages/${pageId}`,
    });
  }
}

class SkewedMemory extends InMemoryStore {
  private during: (() => Promise<unknown>) | null = null;
  readonly raced: boolean[] = [];

  skewNextNoOpenDecisionMove(during: () => Promise<unknown>): void {
    this.during = during;
  }

  override async update<T extends UpdatableTable>(
    table: T,
    guard: GuardFor<T>,
    patch: Patch<Tables[T]>,
  ): Promise<number> {
    const { during } = this;
    if (during === null || table !== 'collab' || !('noOpenDecision' in guard)) {
      return super.update(table, guard, patch);
    }
    this.during = null;
    const columns = Object.fromEntries(
      Object.entries(guard).filter(([key]) => key !== 'noOpenDecision'),
    ) as GuardFor<T>;
    const seen =
      this.rows('collab', columns as GuardFor<'collab'>).length > 0 &&
      this.rows('decision', { collabId, status: { in: ['open', 'reopened'] } }).length === 0;
    await during();
    this.raced.push(seen);
    return seen ? super.update(table, columns, patch) : 0;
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

const positionOf = (stance: string, text: string, citation: ObjectId) =>
  outputOf({ stance, claims: [{ text, citations: [citation] }] });

const flagClaim = 'Every rollout step keeps a flag to turn it off';
const loadClaim = 'Nobody has run the load test yet';

const judgedGap: ReviewGap = {
  targetClaim: 'B:0',
  text: 'The rollout plan already gates each step behind a flag',
  citations: ['confluence:100'],
  severity: 'medium',
  needsJudgement: true,
  domain: 'Back end',
};

const heldGap: ReviewGap = {
  targetClaim: 'A:0',
  text: 'Paging coverage is too thin to watch a launch',
  citations: ['confluence:201'],
  severity: 'high',
  needsJudgement: true,
  domain: 'backend',
};

const agreedGap: ReviewGap = {
  targetClaim: 'A:0',
  text: 'The load test is still pending',
  citations: ['confluence:200'],
  severity: 'medium',
  needsJudgement: false,
  domain: null,
};

const review = (gaps: readonly ReviewGap[]): ModelOutcome =>
  outputOf({ gaps, asks: [] } satisfies ReviewBody);

const turnIdOf = (kind: 'position' | 'review', seat: SeatId) => `${collabId}:${kind}:${seat}`;
const eventOf = (kind: 'position' | 'review', seat: SeatId): TurnEvent => ({
  collabId,
  turnId: turnIdOf(kind, seat),
});

const scriptOf = (
  stances: Readonly<Record<SeatId, string>>,
  reviews: Readonly<Record<SeatId, readonly ReviewGap[]>>,
) => ({
  [turnIdOf('position', 'A')]: [positionOf(stances.A, flagClaim, 'confluence:100')],
  [turnIdOf('position', 'B')]: [positionOf(stances.B, loadClaim, 'confluence:200')],
  [turnIdOf('review', 'A')]: [review(reviews.A)],
  [turnIdOf('review', 'B')]: [review(reviews.B)],
});

const differing = { A: 'Ship it behind a flag', B: 'Wait one sprint' };
const alike = { A: 'Ship it behind a flag', B: 'ship it, behind a flag.' };

const decisionsScript = scriptOf(differing, { A: [judgedGap], B: [heldGap, agreedGap] });

const setup = (
  options: {
    readonly script?: Readonly<Record<string, readonly ModelOutcome[]>>;
    readonly publisher?: DecisionPublisher;
    readonly memory?: InMemoryStore;
  } = {},
) => {
  const clock = new FixedClock('2026-12-05T09:00:00.000Z');
  const memory = options.memory ?? new InMemoryStore();
  const store = new FaultyStore(memory);
  const queue = new InlineQueue(clock);
  const model = new TurnModel(options.script ?? decisionsScript);
  const publisher = options.publisher ?? new RecordingPublisher();
  const ports: Ports = {
    store,
    queue,
    notifier: new RecordingNotifier(),
    clock,
    model,
    publisher,
  };
  let ids = 0;
  const logger = createLogger(() => undefined);
  const engineOptions = {
    logger,
    newId: () => {
      ids += 1;
      return `c${String(ids)}`;
    },
  };
  const engine = createEngine(ports, {}, engineOptions);
  const work = createTurnWork(ports, engineOptions);
  let leases = 0;
  const worker = createTurnsWorker({
    work,
    model,
    publisher,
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
  return { clock, memory, store, queue, engine, work, worker, seal, stateOf };
};

const codeOf = (result: CommandResult): string => (result.ok ? 'ok' : result.error.code);

const isCollabMoveTo =
  (phase: string) =>
  ({ method, table, args }: StatementInfo): boolean =>
    method === 'update' && table === 'collab' && (args[1] as { phase?: unknown }).phase === phase;

const isDecisionInsert = ({ method }: StatementInfo): boolean =>
  method === 'insertDecisionsWhileReviewing';

const publishTurns = (state: Awaited<ReturnType<ReturnType<typeof setup>['stateOf']>>) =>
  state.turns.filter((turn) => turn.kind === 'publish');

describe('owner decisions', () => {
  it('inserts every decision while reviewing and only then escalates, routing each by domain and leaving the held gap out', async () => {
    const h = setup();
    await h.seal();
    const atEscalate: { phase: string | undefined; decisions: string[] }[] = [];
    h.store.crashAt({
      match: (statement) => {
        if (isCollabMoveTo('escalated')(statement)) {
          atEscalate.push({
            phase: h.memory.rows('collab')[0]?.phase,
            decisions: h.memory.rows('decision').map((row) => row.id),
          });
        }
        return false;
      },
      when: 'before',
    });
    await h.queue.drain(h.worker);
    expect(atEscalate).toEqual([{ phase: 'reviewing', decisions: [stanceDecision, gapDecision] }]);
    const state = await h.stateOf();
    expect(state.collab.phase).toBe('escalated');
    expect(
      state.decisions.map(({ id, owner, gapIds, positions, status }) => ({
        id,
        owner,
        gapIds,
        positions,
        status,
      })),
    ).toEqual([
      {
        id: stanceDecision,
        owner: { seat: 'A' },
        gapIds: [],
        positions: differing,
        status: 'open',
      },
      {
        id: gapDecision,
        owner: { seat: 'B' },
        gapIds: [gapId('A', 0)],
        positions: { A: judgedGap.text, B: loadClaim },
        status: 'open',
      },
    ]);
    expect(state.gaps.map(({ id, status }) => [id, status])).toEqual([
      [gapId('A', 0), 'open'],
      [gapId('B', 0), 'open'],
      [gapId('B', 1), 'agreed'],
    ]);
    expect(publishTurns(state)).toEqual([]);
  });

  it('moves straight to recording, publishes and closes when the stances agree and no gap needs judgement', async () => {
    const publisher = new RecordingPublisher();
    const h = setup({ script: scriptOf(alike, { A: [], B: [agreedGap] }), publisher });
    await h.seal();
    await h.queue.drain(h.worker);
    const state = await h.stateOf();
    expect(state.decisions).toEqual([]);
    expect(state.gaps.map(({ id, status }) => [id, status])).toEqual([[gapId('B', 0), 'agreed']]);
    expect(state.collab).toMatchObject({ phase: 'closed', pageId: `page-${collabId}` });
    expect(publisher.pages).toHaveLength(1);
    expect(publisher.pages[0]?.gaps).toEqual([
      expect.objectContaining({ visibility: 'visible', status: 'agreed', text: agreedGap.text }),
    ]);
    expect(publishTurns(state).map(({ id, status }) => [id, status])).toEqual([
      [publishTurnIdOf(collabId, publisher.pages[0]?.collabVersion ?? -1), 'done'],
    ]);
  });

  it('leaves a gap its owner declined out of resolution, when the decline lands before the decisions are inserted', async () => {
    const h = setup();
    await h.seal();
    await h.worker(eventOf('position', 'A'));
    await h.worker(eventOf('position', 'B'));
    await h.worker(eventOf('review', 'A'));
    h.store.crashAt({ match: isDecisionInsert, when: 'before' });
    await expect(h.worker(eventOf('review', 'B'))).rejects.toBeInstanceOf(InjectedCrash);
    expect((await h.stateOf()).decisions).toEqual([]);
    await h.memory.update(
      'hold',
      { collabId, itemKind: 'gap', itemId: gapId('B', 0) },
      { status: 'declined', changedAt: h.clock.now().toISOString() },
    );
    await h.queue.drain(h.worker);
    const state = await h.stateOf();
    expect(state.collab.phase).toBe('escalated');
    expect(state.decisions.map((row) => row.id)).toEqual([stanceDecision, gapDecision]);
    expect(state.gaps.find((gap) => gap.id === gapId('B', 0))?.status).toBe('open');
  });

  it('lets only the owner decide, reassign once and dismiss a gap with a reason, repeats each safely, then publishes, closes and expires the held item', async () => {
    const publisher = new RecordingPublisher();
    const h = setup({ publisher });
    await h.seal();
    await h.queue.drain(h.worker);
    const decide = (actor: Actor, decisionId: string, choice: 'A' | 'B' | 'own', ownText = '') =>
      h.engine.decide({ collabId, actor, decisionId, choice, ownText });
    const reassign = (actor: Actor, decisionId: string) =>
      h.engine.reassign({ collabId, actor, decisionId });
    const dismiss = (actor: Actor, id: string, reason: string) =>
      h.engine.dismissGap({ collabId, actor, gapId: id, reason });
    const decisionOf = async (id: string) =>
      (await h.stateOf()).decisions.find((row) => row.id === id);

    expect(codeOf(await decide(asA, gapDecision, 'A'))).toBe('not-allowed');
    expect(codeOf(await decide(asB, gapDecision, 'own', '   '))).toBe('invalid-input');
    expect(codeOf(await decide(asB, heldGapDecision, 'A'))).toBe('not-found');

    expect(codeOf(await reassign(asB, gapDecision))).toBe('ok');
    expect(await decisionOf(gapDecision)).toMatchObject({
      owner: { seat: 'A' },
      reassignedFrom: { seat: 'B' },
      status: 'open',
    });
    expect(codeOf(await reassign(asB, gapDecision))).toBe('ok');
    expect((await decisionOf(gapDecision))?.owner).toEqual({ seat: 'A' });
    expect(codeOf(await reassign(asA, gapDecision))).toBe('not-allowed');

    expect(codeOf(await dismiss(asA, gapId('B', 1), 'Covered'))).toBe('not-allowed');
    expect(codeOf(await dismiss(asA, gapId('A', 0), '  '))).toBe('invalid-input');
    expect(codeOf(await dismiss(asB, gapId('A', 0), 'Covered'))).toBe('not-allowed');
    expect(codeOf(await dismiss(asA, gapId('A', 0), 'The flag plan covers it'))).toBe('ok');
    expect(codeOf(await dismiss(asA, gapId('A', 0), 'The flag plan covers it'))).toBe('ok');
    const dismissed = await h.stateOf();
    expect(dismissed.gaps.find((gap) => gap.id === gapId('A', 0))).toMatchObject({
      status: 'dismissed',
      dismissedReason: 'The flag plan covers it',
    });
    expect(dismissed.decisions.find((row) => row.id === gapDecision)).toMatchObject({
      status: 'decided',
      choice: 'B',
      decidedBy: 'acc-1',
    });
    expect(dismissed.collab.phase).toBe('escalated');

    expect(codeOf(await decide(asA, stanceDecision, 'A'))).toBe('ok');
    expect(codeOf(await decide(asA, stanceDecision, 'B'))).toBe('ok');
    expect(await decisionOf(stanceDecision)).toMatchObject({ status: 'decided', choice: 'A' });
    expect((await h.stateOf()).collab.phase).toBe('recording');

    await h.queue.drain(h.worker);
    const closed = await h.stateOf();
    expect(closed.collab).toMatchObject({ phase: 'closed', pageId: `page-${collabId}` });
    expect(codeOf(await reassign(asA, stanceDecision))).toBe('wrong-phase');
    expect(closed.holds.map(({ itemId, status }) => [itemId, status])).toEqual([
      [gapId('B', 0), 'expired'],
    ]);
    const keys = closed.log.map((entry) => entry.effectKey);
    expect(keys).toEqual(
      expect.arrayContaining([`reassign:${gapDecision}`, `expire:gap:${gapId('B', 0)}`]),
    );
    expect(publisher.pages).toHaveLength(1);
    const [page] = publisher.pages;
    expect(
      page?.gaps.map((gap) => (gap.visibility === 'visible' ? gap.status : 'withheld')),
    ).toEqual(['dismissed', 'withheld', 'agreed']);
    expect(page?.decisions.map((row) => [row.title, row.choice])).toEqual([
      ['Which stance to take', 'A'],
      [judgedGap.text, 'B'],
    ]);
    expect(JSON.stringify(page)).not.toContain('Paging coverage');
    expect(JSON.stringify(page)).not.toContain('confluence:201');
  });

  it('never leaves recording with an open decision when a share lands while two consumers resolve', async () => {
    const memory = new SkewedMemory();
    const publisher = new RecordingPublisher();
    const h = setup({
      script: scriptOf(alike, { A: [], B: [heldGap, agreedGap] }),
      publisher,
      memory,
    });
    await h.seal();
    memory.skewNextNoOpenDecisionMove(async () => {
      await memory.update(
        'hold',
        { collabId, itemKind: 'gap', itemId: gapId('B', 0) },
        { status: 'shared', changedAt: h.clock.now().toISOString() },
      );
      h.store.crashAt({ match: isDecisionInsert, when: 'after' });
      await expect(h.work.ensureFollowUps(collabId)).rejects.toBeInstanceOf(InjectedCrash);
    });
    await h.queue.drain(h.worker);
    expect(memory.raced).toEqual([true]);
    const raced = await h.stateOf();
    expect(raced.collab.phase).toBe('escalated');
    expect(raced.decisions.map(({ id, owner, status }) => [id, owner, status])).toEqual([
      [heldGapDecision, { seat: 'B' }, 'open'],
    ]);
    expect(publishTurns(raced)).toEqual([]);
    expect(publisher.pages).toEqual([]);

    expect(
      codeOf(
        await h.engine.decide({
          collabId,
          actor: asB,
          decisionId: heldGapDecision,
          choice: 'A',
          ownText: null,
        }),
      ),
    ).toBe('ok');
    await h.queue.drain(h.worker);
    const closed = await h.stateOf();
    expect(closed.collab.phase).toBe('closed');
    expect(publisher.pages).toHaveLength(1);
    expect(publishTurns(closed).map((turn) => turn.status)).toEqual(['done']);
  });

  it('adopts the page an earlier attempt created when a delivery crashes after the page create', async () => {
    const confluence = new TitledConfluence();
    const h = setup({ script: scriptOf(alike, { A: [], B: [agreedGap] }), publisher: confluence });
    await h.seal();
    h.store.crashAt({ match: isCollabMoveTo('closed'), when: 'before' });
    const report = await h.queue.drain(h.worker);
    expect(report.crashed).toBe(1);
    expect(confluence.writes).toHaveLength(2);
    expect(confluence.created).toEqual(['page-1']);
    const state = await h.stateOf();
    expect(state.collab).toMatchObject({ phase: 'closed', pageId: 'page-1' });
    expect(publishTurns(state).map((turn) => turn.status)).toEqual(['done']);
  });

  it('gives the attempt back when Confluence rate-limits the publish, then publishes', async () => {
    let answers = 0;
    const publisher = new RecordingPublisher((page) => {
      answers += 1;
      return answers <= publishAttempts
        ? { status: 'error', code: 'confluence-create-http-429', retryAfterSeconds: 30 }
        : {
            status: 'published',
            pageId: 'page-9',
            pageVersion: page.collabVersion,
            url: 'https://example.invalid/wiki/pages/page-9',
          };
    });
    const h = setup({ script: scriptOf(alike, { A: [], B: [agreedGap] }), publisher });
    await h.seal();
    const report = await h.queue.drain(h.worker);
    expect(report.retried).toBeGreaterThanOrEqual(1);
    const state = await h.stateOf();
    expect(state.collab).toMatchObject({ phase: 'closed', pageId: 'page-9' });
    expect(publishTurns(state)).toEqual([expect.objectContaining({ status: 'done', attempts: 1 })]);
  });

  it('retries a Confluence error that is not a rate limit, spending an attempt each time', async () => {
    let answers = 0;
    const publisher = new RecordingPublisher((page) => {
      answers += 1;
      return answers === 1
        ? { status: 'error', code: 'confluence-create-http-500', retryAfterSeconds: 15 }
        : {
            status: 'published',
            pageId: 'page-9',
            pageVersion: page.collabVersion,
            url: 'https://example.invalid/wiki/pages/page-9',
          };
    });
    const h = setup({ script: scriptOf(alike, { A: [], B: [agreedGap] }), publisher });
    await h.seal();
    await h.queue.drain(h.worker);
    const state = await h.stateOf();
    expect(state.collab).toMatchObject({ phase: 'closed', pageId: 'page-9' });
    expect(publishTurns(state)).toEqual([expect.objectContaining({ status: 'done', attempts: 2 })]);
  });

  it('fails the publish turn after its last attempt errors, and Retry publishes it', async () => {
    let failing = true;
    const publisher = new RecordingPublisher((page) =>
      failing
        ? { status: 'error', code: 'confluence-request-rejected', retryAfterSeconds: 15 }
        : {
            status: 'published',
            pageId: 'page-9',
            pageVersion: page.collabVersion,
            url: 'https://example.invalid/wiki/pages/page-9',
          },
    );
    const h = setup({ script: scriptOf(alike, { A: [], B: [agreedGap] }), publisher });
    await h.seal();
    await h.queue.drain(h.worker);
    const stuck = await h.stateOf();
    expect(stuck.collab.phase).toBe('recording');
    const [turn] = publishTurns(stuck);
    expect(turn).toMatchObject({
      status: 'failed',
      attempts: publishAttempts,
      leaseToken: null,
      errorCode: 'publish:confluence-request-rejected',
    });
    if (turn === undefined) throw new Error('no publish turn');
    const view = await h.engine.panel({ workItemKey: 'KAN-1', collabId, actor: asA });
    expect(view).toMatchObject({ phase: 'recording' });
    const shown = ('turns' in view ? view.turns : []).find((row) => row.turnId === turn.id);
    expect(shown).toMatchObject({ status: 'failed', retry: { allowed: true } });

    failing = false;
    expect(await h.engine.retryTurn({ collabId, actor: asA, turnId: turn.id })).toMatchObject({
      ok: true,
    });
    await h.queue.drain(h.worker);
    const closed = await h.stateOf();
    expect(closed.collab).toMatchObject({ phase: 'closed', pageId: 'page-9' });
    expect(publishTurns(closed)).toEqual([
      expect.objectContaining({ status: 'done', attempts: 1 }),
    ]);
  });

  it('closes cleanly with no page when Confluence is absent', async () => {
    const publisher = new RecordingPublisher(() => ({
      status: 'skipped',
      reason: 'confluence-unavailable',
    }));
    const h = setup({ script: scriptOf(alike, { A: [], B: [agreedGap] }), publisher });
    await h.seal();
    await h.queue.drain(h.worker);
    const state = await h.stateOf();
    expect(state.collab).toMatchObject({ phase: 'closed', pageId: null, pageVersion: null });
    expect(publishTurns(state).map((turn) => turn.status)).toEqual(['done']);
    const view = await h.engine.panel({ workItemKey: 'KAN-1', collabId, actor: asA });
    expect(view).toMatchObject({ phase: 'closed', page: { status: 'skipped' } });
  });
});
