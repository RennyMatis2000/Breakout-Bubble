import { describe, expect, it } from 'vitest';
import { visibleSet } from '../domain';
import type {
  ModelCall,
  ModelOutcome,
  ModelPing,
  NewLogEntry,
  ObjectId,
  ObjectRefView,
  OpenLenses,
  LensObject,
  PanelView,
  Position,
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
import { createTurnsWorker } from '../turns';
import type { Actor } from './api';
import { createEngine, createTurnWork } from './ports';
import type {
  ClaimedTurn,
  GuardFor,
  ModelAdapter,
  Patch,
  Ports,
  Tables,
  TurnEvent,
  UpdatableTable,
} from './ports';

type Answer = (seat: SeatId, nth: number) => ModelOutcome;

type UpdatePick = (table: UpdatableTable, patch: object) => boolean;

class InterleavingStore extends FaultyStore {
  private pending: { readonly pick: UpdatePick; readonly run: () => Promise<unknown> } | null =
    null;
  readonly changed: {
    readonly table: UpdatableTable;
    readonly guard: object;
    readonly patch: object;
  }[] = [];

  beforeUpdate(pick: UpdatePick, run: () => Promise<unknown>): void {
    this.pending = { pick, run };
  }

  override async update<T extends UpdatableTable>(
    table: T,
    guard: GuardFor<T>,
    patch: Patch<Tables[T]>,
  ): Promise<number> {
    const { pending } = this;
    if (pending?.pick(table, patch) === true) {
      this.pending = null;
      await pending.run();
    }
    const count = await super.update(table, guard, patch);
    if (count > 0) this.changed.push({ table, guard, patch });
    return count;
  }
}

class SkewedMemory extends InMemoryStore {
  private during: (() => Promise<unknown>) | null = null;

  skewNextPositionInsert(during: () => Promise<unknown>): void {
    this.during = during;
  }

  override async insertPositionWhileLeased(row: Position, leaseToken: string): Promise<number> {
    const { during } = this;
    if (during === null) return super.insertPositionWhileLeased(row, leaseToken);
    this.during = null;
    const leased = this.rows('turn', { id: row.turnId, leaseToken, status: 'running' }).length > 0;
    await during();
    return leased ? this.insert('position', [row]) : 0;
  }
}

const failsTurn: UpdatePick = (table, patch) =>
  table === 'turn' && 'status' in patch && patch.status === 'failed';

const turnsFailed = (store: InterleavingStore) =>
  store.changed.filter(
    ({ table, guard, patch }) =>
      failsTurn(table, patch) && String((guard as { id?: unknown }).id).includes(':position:'),
  ).length;

const noReview: ModelOutcome = {
  status: 'output',
  route: 'cloudflare',
  output: null,
  tokensIn: 10,
  tokensOut: 1,
};

class SeatModel implements ModelAdapter {
  readonly calls: { readonly seat: SeatId; readonly call: ModelCall }[] = [];
  readonly reviewCalls: ModelCall[] = [];
  answer: Answer;

  constructor(answer: Answer) {
    this.answer = answer;
  }

  call(call: ModelCall): Promise<ModelOutcome> {
    if (call.turnId.includes(':review:')) {
      this.reviewCalls.push(call);
      return Promise.resolve(noReview);
    }
    const seat: SeatId = call.turnId.endsWith(':A') ? 'A' : 'B';
    const nth = this.callsOf(seat);
    this.calls.push({ seat, call });
    return Promise.resolve(this.answer(seat, nth));
  }

  callsOf(seat: SeatId): number {
    return this.calls.filter((entry) => entry.seat === seat).length;
  }

  ping(): Promise<ModelPing> {
    return Promise.resolve({ routes: [], activeCheckSet: null });
  }
}

const output = (stance: string, claims: readonly { text: string; citations: string[] }[]) =>
  ({
    status: 'output',
    route: 'cloudflare',
    output: { stance, claims },
    tokensIn: 120,
    tokensOut: 40,
  }) as const satisfies ModelOutcome;

const replies: Readonly<Record<SeatId, ModelOutcome>> = {
  A: output('Ship it behind a flag', [
    { text: 'Every rollout step keeps a flag to turn it off', citations: ['confluence:100'] },
    { text: 'There is a reason Alex keeps to himself', citations: ['confluence:101'] },
  ]),
  B: output('Wait one sprint', [
    { text: 'Nobody has run the load test yet', citations: ['confluence:200'] },
  ]),
};

const outsideReply = output('Ship it', [
  { text: 'An object nobody showed me', citations: ['confluence:999'] },
]);

const valid: Answer = (seat) => replies[seat];

const lensObject = (
  objectId: ObjectId,
  title: string,
  excerpt: string,
  linked: boolean,
): LensObject => ({
  objectId,
  seedKey: null,
  kind: objectId.startsWith('jira:') ? 'work_item' : 'page',
  title,
  excerpt,
  sourceUrl: `https://example.invalid/${objectId}`,
  linkedToWorkItem: linked,
  restricted: false,
  parentWorkItemKey: null,
});

const workItem = lensObject('jira:KAN-1', 'Settings sync rollout', 'Roll out settings sync.', true);

const demoLenses: OpenLenses = {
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
        lensObject('confluence:100', 'Settings sync rollout plan', 'Each step has a flag.', true),
        lensObject('confluence:101', 'Quarter budget memo', 'Spend is capped at forty.', false),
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
        lensObject('confluence:200', 'Settings sync load test', 'Load test pending.', true),
        lensObject('confluence:201', 'Pager rota', 'On call next week.', false),
      ],
      cardStatus: 'missing',
    },
    readableByOther: ['confluence:200'],
  },
};

const asA: Actor = { accountId: 'acc-1', actAs: 'A' };
const asB: Actor = { accountId: 'acc-1', actAs: 'B' };
const collabId = 'c1';
const eventOf = (seat: SeatId): TurnEvent => ({ collabId, turnId: `${collabId}:position:${seat}` });
const neverRead = (): Promise<never> => Promise.reject(new Error('lens-read-not-allowed'));

const setup = (answer: Answer = valid, startsPerDay = 3) => {
  const clock = new FixedClock('2026-12-05T09:00:00.000Z');
  const memory = new SkewedMemory();
  const store = new InterleavingStore(memory);
  const queue = new InlineQueue(clock);
  const notifier = new RecordingNotifier();
  const model = new SeatModel(answer);
  const ports: Ports = {
    store,
    queue,
    notifier,
    clock,
    model,
    publisher: new RecordingPublisher(),
  };
  let ids = 0;
  const logger = createLogger(() => undefined);
  const options = {
    logger,
    startsPerDay,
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
  const turn = (seat: SeatId) => {
    const found = memory.rows('turn', { id: eventOf(seat).turnId })[0];
    if (found === undefined) throw new Error(`no turn for ${seat}`);
    return found;
  };
  const stateOf = async () => {
    const state = await memory.load(collabId);
    if (state === null) throw new Error('no collab');
    return state;
  };
  const panel = (actor: Actor): Promise<PanelView> =>
    engine.panel({ workItemKey: 'KAN-1', collabId, actor });
  const claim = async (seat: SeatId, leaseToken: string): Promise<ClaimedTurn> => {
    const start = await work.begin(eventOf(seat), leaseToken);
    if (start.kind !== 'claimed') throw new Error(`expected a claim, got ${start.kind}`);
    return start.turn;
  };
  const seal = async () => {
    const opened = await engine.openCollab({
      workItemKey: 'KAN-1',
      actor: asA,
      other: { kind: 'persona', persona: 'sam' },
      readLenses: () => Promise.resolve(demoLenses),
    });
    expect(opened).toMatchObject({ ok: true, collabId, phase: 'briefing' });
    const approved = await engine.approveBrief({
      collabId,
      actor: asA,
      removedObjectIds: [],
      readLenses: neverRead,
    });
    expect(approved).toMatchObject({ ok: true, phase: 'sealing' });
  };
  return {
    clock,
    memory,
    store,
    queue,
    notifier,
    model,
    engine,
    work,
    worker,
    turn,
    stateOf,
    panel,
    claim,
    seal,
  };
};

const effectKeys = (entries: readonly { effectKey: string }[]) =>
  entries.map((entry) => entry.effectKey);

const expectLogOnce = (entries: readonly { effectKey: string }[]) => {
  const keys = effectKeys(entries);
  expect(new Set(keys).size).toBe(keys.length);
};

const isLogOf =
  (effectKey: string) =>
  ({ method, args }: { method: string; args: readonly unknown[] }) =>
    method === 'appendLog' && (args[0] as NewLogEntry).effectKey === effectKey;

const isPositionOf =
  (seat: SeatId) =>
  ({ method, args }: { method: string; args: readonly unknown[] }) =>
    method === 'insertPositionWhileLeased' && (args[0] as Position).seat === seat;

const positionOf = (seat: SeatId, stance: string): Position => ({
  collabId,
  seat,
  stance,
  claims: [{ id: `${seat}:0`, text: 'Written by another consumer', citations: ['jira:KAN-1'] }],
  sealedAt: '2026-12-05T09:01:00.000Z',
  turnId: eventOf(seat).turnId,
});

const peerSees = async (h: ReturnType<typeof setup>): Promise<readonly string[]> => {
  const view = visibleSet(await h.stateOf(), { kind: 'review', seat: 'B' });
  if (!view.ok) throw new Error(view.reason);
  return view.view.otherClaims.map((item) => item.id);
};

const claimsOf = (view: PanelView, seat: SeatId) => {
  if (view.phase !== 'reviewing') throw new Error(`expected reviewing, got ${view.phase}`);
  return view.positions[seat].claims;
};

const stanceOf = (view: PanelView, seat: SeatId) => {
  if (view.phase !== 'reviewing') throw new Error(`expected reviewing, got ${view.phase}`);
  return view.positions[seat].stance;
};

const ana: Actor = { accountId: 'acc-1', actAs: null };
const ben: Actor = { accountId: 'acc-2', actAs: null };

const openReal = (h: ReturnType<typeof setup>) =>
  h.engine.openCollab({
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
          lens: { objects: demoLenses.initiator.lens.objects, cardStatus: 'missing' },
        },
        other: { accountId: 'acc-2', displayName: 'Ben' },
      }),
  });

const acceptReal = (h: ReturnType<typeof setup>) =>
  h.engine.acceptInvite({
    collabId,
    actor: ben,
    readLenses: () =>
      Promise.resolve({
        invitee: { objects: demoLenses.other.lens.objects, cardStatus: 'missing' },
        initiatorReadable: ['confluence:100'],
      }),
  });

const approveReal = (h: ReturnType<typeof setup>) =>
  h.engine.approveBrief({
    collabId,
    actor: ana,
    removedObjectIds: [],
    readLenses: () => Promise.resolve({ inviteeReadable: ['confluence:200'] }),
  });

const logOf = async (h: ReturnType<typeof setup>, actor: Actor, effectKey: string) => {
  const log = await h.engine.log({ collabId, actor });
  if (!log.ok) throw new Error(log.error.code);
  const ids = new Map((await h.stateOf()).log.map((entry) => [entry.id, entry.effectKey]));
  return log.value.entries.filter((entry) => ids.get(entry.id) === effectKey);
};

const objectIdsOf = (objects: readonly ObjectRefView[]) =>
  objects.map((object) => (object.kind === 'object' ? object.objectId : 'private'));

describe('the sealed round', () => {
  it('reveals at most once when both positions finish together and deliveries repeat (RevealAtMostOnce)', async () => {
    const h = setup();
    await h.seal();
    const outcomes = await Promise.all([
      h.worker(eventOf('A')),
      h.worker(eventOf('B')),
      h.worker(eventOf('A')),
      h.worker(eventOf('B')),
    ]);
    await Promise.all([h.panel(asA), h.panel(asB), h.work.ensureFollowUps(collabId)]);
    const state = await h.stateOf();
    expect(outcomes.filter((outcome) => outcome.status === 'retry')).toHaveLength(2);
    expect(state.collab).toMatchObject({ phase: 'reviewing', version: 3 });
    expect(h.model.calls).toHaveLength(2);
    expect(effectKeys(state.log).filter((key) => key === 'reveal')).toHaveLength(1);
    const reviewing = h.notifier.notices.filter((notice) => notice.phase === 'reviewing');
    expect(new Set(reviewing.map((notice) => notice.version))).toEqual(new Set([3]));
    expectLogOnce(state.log);
  });

  it('logs a position whose log append crashed before the turn was marked done (Fix A)', async () => {
    const h = setup();
    await h.seal();
    h.store.crashAt({ match: isLogOf('position:A'), when: 'before' });
    const report = await h.queue.drain(h.worker);
    const state = await h.stateOf();
    expect(report.crashed).toBe(1);
    expect(h.model.callsOf('A')).toBe(1);
    expect(h.turn('A')).toMatchObject({ status: 'done' });
    expect(effectKeys(state.log)).toEqual(
      expect.arrayContaining(['position:A', 'position:B', 'reveal']),
    );
    expectLogOnce(state.log);
  });

  it('never makes a third model call when the second attempt dies holding its lease (Fix B)', async () => {
    const h = setup((seat, nth) => {
      if (seat === 'B') return replies.B;
      if (nth === 0) return outsideReply;
      throw new Error('consumer died mid-call');
    });
    await h.seal();
    await h.queue.drain(h.worker);
    expect(h.model.callsOf('A')).toBe(2);
    expect(h.turn('A')).toMatchObject({ status: 'failed', attempts: 2 });
    expect(h.turn('A').leaseToken).not.toBeNull();
    expect(h.turn('A').errorCode).toMatch(/^reply:claims\[0\]\.citations\[0\]/);
    expect((await h.stateOf()).collab.phase).toBe('sealing');
  });

  it('ignores every write of a stale consumer whose lease another delivery took (collab_nofence2)', async () => {
    const h = setup();
    await h.seal();
    const stale = await h.claim('A', 'lease-stale');
    h.memory.expireLeases();
    const fresh = await h.claim('A', 'lease-fresh');
    expect(fresh.attempt).toBe(2);
    await h.work.finish(stale, { outcome: outsideReply, objectIds: [] });
    await h.work.finish(stale, {
      outcome: { status: 'rate-limited', route: 'groq', retryAfterSeconds: 30 },
      objectIds: [],
    });
    expect(h.turn('A')).toMatchObject({
      status: 'running',
      leaseToken: 'lease-fresh',
      attempts: 2,
    });
    await h.work.finish(fresh, { outcome: replies.A, objectIds: [] });
    await h.work.finish(stale, { outcome: replies.B, objectIds: [] });
    expect(h.turn('A')).toMatchObject({ status: 'done', attempts: 2, errorCode: null });
    expect(h.memory.rows('position', { seat: 'A' })[0]?.stance).toBe('Ship it behind a flag');
  });

  it('completes a turn whose result was saved before its consumer died, never failing it (collab_failedpos)', async () => {
    const h = setup();
    await h.seal();
    h.store.crashAt({ match: isPositionOf('A'), when: 'after' });
    const report = await h.queue.drain(h.worker);
    expect(report.crashed).toBe(1);
    expect(h.model.callsOf('A')).toBe(1);
    expect(h.turn('A')).toMatchObject({ status: 'done', attempts: 2, errorCode: null });
    expect((await h.stateOf()).collab.phase).toBe('reviewing');
  });

  it('finishes a stored result after the second attempt’s lease expired without a third call', async () => {
    const h = setup((seat, nth) => (seat === 'A' && nth === 0 ? outsideReply : replies[seat]));
    await h.seal();
    h.store.crashAt({ match: isPositionOf('A'), when: 'after' });
    const report = await h.queue.drain(h.worker);
    expect(report.crashed).toBe(1);
    expect(h.model.callsOf('A')).toBe(2);
    expect(h.turn('A')).toMatchObject({ status: 'done', attempts: 2 });
    expect((await h.stateOf()).collab.phase).toBe('reviewing');
  });

  it('takes over a position another writer stored just before an invalid reply would fail the turn (collab_failedpos, path A)', async () => {
    const h = setup((seat) => (seat === 'A' ? outsideReply : replies[seat]));
    await h.seal();
    await h.worker(eventOf('A'));
    h.store.beforeUpdate(failsTurn, () =>
      h.memory.insert('position', [positionOf('A', 'Stored elsewhere')]),
    );
    await h.queue.drain(h.worker);
    const state = await h.stateOf();
    expect(turnsFailed(h.store)).toBe(0);
    expect(h.model.callsOf('A')).toBe(2);
    expect(h.turn('A')).toMatchObject({
      status: 'done',
      attempts: 2,
      leaseToken: null,
      errorCode: null,
    });
    expect(h.memory.rows('position', { seat: 'A' })[0]?.stance).toBe('Stored elsewhere');
    expect(state.collab.phase).toBe('reviewing');
    expect(effectKeys(state.log)).toContain('position:A');
    expectLogOnce(state.log);
  });

  it('takes over a position the lease holder stored between the exhaust check’s load and its update instead of failing the turn (collab_failedpos, path B)', async () => {
    const h = setup();
    await h.seal();
    const stale = await h.claim('A', 'lease-stale');
    h.memory.expireLeases();
    const holder = await h.claim('A', 'lease-holder');
    h.memory.expireLeases();
    h.store.beforeUpdate(failsTurn, async () => {
      h.store.crashAt({ match: isPositionOf('A'), when: 'after' });
      await expect(
        h.work.finish(holder, { outcome: replies.A, objectIds: [] }),
      ).rejects.toBeInstanceOf(InjectedCrash);
    });
    await h.queue.drain(h.worker);
    await h.work.finish(stale, { outcome: outsideReply, objectIds: [] });
    await h.work.finish(stale, { outcome: replies.B, objectIds: [] });
    const state = await h.stateOf();
    expect(turnsFailed(h.store)).toBe(0);
    expect(h.model.callsOf('A')).toBe(0);
    expect(h.turn('A')).toMatchObject({
      status: 'done',
      attempts: 2,
      leaseToken: null,
      errorCode: null,
    });
    expect(h.memory.rows('position', { seat: 'A' })[0]?.stance).toBe('Ship it behind a flag');
    expect(state.collab.phase).toBe('reviewing');
    expect(h.memory.rows('site_usage')[0]?.collabsStarted).toBe(1);
    expect(effectKeys(state.log)).toContain('position:A');
    expectLogOnce(state.log);
  });

  it('revives a turn the exhaust failed under a consumer that outlived its lease, so its late reply completes the turn and is never stored into a failed turn (NoFailAfterResultStored)', async () => {
    const h = setup((seat, nth) => (seat === 'A' && nth === 0 ? outsideReply : replies[seat]));
    await h.seal();
    await h.worker(eventOf('B'));
    await h.worker(eventOf('A'));
    expect(h.turn('A')).toMatchObject({ status: 'queued', attempts: 1 });
    const slow = await h.claim('A', 'lease-slow');
    h.memory.expireLeases();
    await h.worker(eventOf('A'));
    expect(h.turn('A')).toMatchObject({ status: 'failed', attempts: 2, leaseToken: 'lease-slow' });
    expect(h.memory.rows('position', { seat: 'A' })).toEqual([]);
    await h.work.finish(slow, { outcome: replies.A, objectIds: [] });
    const state = await h.stateOf();
    expect(h.model.callsOf('A')).toBe(1);
    expect(h.turn('A')).toMatchObject({
      status: 'done',
      attempts: 2,
      leaseToken: null,
      errorCode: null,
    });
    expect(h.memory.rows('position', { seat: 'A' })[0]?.stance).toBe('Ship it behind a flag');
    expect(state.collab.phase).toBe('reviewing');
    expectLogOnce(state.log);
  });

  it('revives a failed turn only for the consumer whose lease the exhaust failed, and never after a Retry', async () => {
    const h = setup();
    await h.seal();
    const first = await h.claim('A', 'lease-first');
    h.memory.expireLeases();
    const second = await h.claim('A', 'lease-second');
    h.memory.expireLeases();
    await h.worker(eventOf('A'));
    expect(h.turn('A')).toMatchObject({ status: 'failed', leaseToken: 'lease-second' });
    await h.work.finish(first, { outcome: replies.A, objectIds: [] });
    expect(h.turn('A')).toMatchObject({ status: 'failed', attempts: 2 });
    expect(h.memory.rows('position', { seat: 'A' })).toEqual([]);
    const input = { collabId, actor: asA, turnId: eventOf('A').turnId };
    expect(await h.engine.retryTurn(input)).toMatchObject({ ok: true, phase: 'sealing' });
    await h.work.finish(second, { outcome: replies.A, objectIds: [] });
    expect(h.turn('A')).toMatchObject({ status: 'queued', attempts: 0 });
    expect(h.memory.rows('position', { seat: 'A' })).toEqual([]);
    await h.queue.drain(h.worker);
    expect(h.model.callsOf('A')).toBe(1);
    expect(h.turn('A')).toMatchObject({ status: 'done', attempts: 1 });
    expect((await h.stateOf()).collab.phase).toBe('reviewing');
  });

  const skewedExhaust = async () => {
    const h = setup((seat, nth) => (seat === 'A' && nth === 0 ? outsideReply : replies[seat]));
    await h.seal();
    await h.worker(eventOf('B'));
    await h.worker(eventOf('A'));
    const slow = await h.claim('A', 'lease-slow');
    h.memory.expireLeases();
    h.memory.skewNextPositionInsert(async () => {
      await h.worker(eventOf('A'));
      expect(h.turn('A')).toMatchObject({ status: 'failed', attempts: 2 });
    });
    return { h, slow };
  };

  const expectRepaired = async (h: ReturnType<typeof setup>) => {
    const state = await h.stateOf();
    expect(h.model.callsOf('A')).toBe(1);
    expect(h.turn('A')).toMatchObject({
      status: 'done',
      attempts: 2,
      leaseToken: null,
      errorCode: null,
    });
    expect(h.memory.rows('position', { seat: 'A' })[0]?.stance).toBe('Ship it behind a flag');
    expect(state.collab.phase).toBe('reviewing');
    expect(h.memory.rows('site_usage')[0]?.collabsStarted).toBe(1);
    expect(effectKeys(state.log)).toContain('position:A');
    expectLogOnce(state.log);
  };

  it('completes a turn whose position insert read it running while the exhaust failed it, as READ COMMITTED lets both commit', async () => {
    const { h, slow } = await skewedExhaust();
    await h.work.finish(slow, { outcome: replies.A, objectIds: [] });
    await expectRepaired(h);
  });

  it.each([
    ['the skewed insert', isPositionOf('A')],
    ['the position’s log entry', isLogOf('position:A')],
  ])(
    'completes that turn on the next read when its consumer died right after %s',
    async (_, match) => {
      const { h, slow } = await skewedExhaust();
      h.store.crashAt({ match, when: 'after' });
      await expect(
        h.work.finish(slow, { outcome: replies.A, objectIds: [] }),
      ).rejects.toBeInstanceOf(InjectedCrash);
      expect(h.turn('A')).toMatchObject({ status: 'failed' });
      expect(h.memory.rows('position', { seat: 'A' })).toHaveLength(1);
      expect(await h.panel(asB)).toMatchObject({ phase: 'reviewing' });
      await expectRepaired(h);
    },
  );

  it('logs the position before the repair marks its turn done (DoneAfterLogged)', async () => {
    const { h, slow } = await skewedExhaust();
    h.store.crashAt({ match: isPositionOf('A'), when: 'after' });
    await expect(h.work.finish(slow, { outcome: replies.A, objectIds: [] })).rejects.toBeInstanceOf(
      InjectedCrash,
    );
    h.store.crashAt({
      match: ({ method, table, args }) =>
        method === 'update' &&
        table === 'turn' &&
        (args[0] as { hasStoredResult?: true }).hasStoredResult === true,
      when: 'before',
    });
    await expect(h.panel(asB)).rejects.toBeInstanceOf(InjectedCrash);
    expect(h.turn('A')).toMatchObject({ status: 'failed' });
    expect(effectKeys((await h.stateOf()).log)).toContain('position:A');
    await h.panel(asB);
    await expectRepaired(h);
  });

  it('spends no start on a Retry of a failed turn whose position is stored, and completes it instead, even once the day’s starts are spent', async () => {
    const h = setup((seat, nth) => (seat === 'A' && nth < 2 ? outsideReply : replies[seat]), 1);
    await h.seal();
    await h.queue.drain(h.worker);
    expect(h.turn('A')).toMatchObject({ status: 'failed', attempts: 2 });
    await h.memory.insert('position', [positionOf('A', 'Stored by a skewed insert')]);
    const input = { collabId, actor: asA, turnId: eventOf('A').turnId };
    expect(await h.engine.retryTurn(input)).toMatchObject({ ok: true, phase: 'reviewing' });
    expect(h.turn('A')).toMatchObject({ status: 'done', attempts: 2 });
    expect(h.memory.rows('site_usage')[0]?.collabsStarted).toBe(1);
    expect(h.model.callsOf('A')).toBe(2);
  });

  it('gives a Retry’s start back when the position lands between its read and its reset', async () => {
    const h = setup((seat, nth) => (seat === 'A' && nth < 2 ? outsideReply : replies[seat]));
    await h.seal();
    await h.queue.drain(h.worker);
    expect(h.turn('A')).toMatchObject({ status: 'failed', attempts: 2 });
    h.store.beforeUpdate(
      (table, patch) => table === 'turn' && (patch as { attempts?: unknown }).attempts === 0,
      () => h.memory.insert('position', [positionOf('A', 'Stored by a skewed insert')]),
    );
    const input = { collabId, actor: asA, turnId: eventOf('A').turnId };
    expect(await h.engine.retryTurn(input)).toMatchObject({ ok: true, phase: 'reviewing' });
    expect(h.turn('A')).toMatchObject({ status: 'done', attempts: 2 });
    expect(h.memory.rows('site_usage')[0]?.collabsStarted).toBe(1);
  });

  it('builds no position prompt from the other seat’s position (NoEarlyPositionInPrompt)', async () => {
    const h = setup();
    await h.seal();
    await h.worker(eventOf('A'));
    expect(h.memory.rows('position')).toHaveLength(1);
    await h.worker(eventOf('B'));
    const bCall = h.model.calls.find((entry) => entry.seat === 'B')?.call;
    const prompt = `${bCall?.prompt.system ?? ''}\n${bCall?.prompt.user ?? ''}`;
    expect(bCall).toBeDefined();
    expect(prompt).not.toContain('Ship it behind a flag');
    expect(prompt).not.toContain('Every rollout step keeps a flag');
    expect(prompt).not.toContain('confluence:101');
    expect(prompt).toContain('`jira-comment:10001`');
    expect(h.turn('B').objectIds).not.toContain('confluence:101');
  });

  it('keeps a sealed position as first stored against a later reply or Retry (SealedPositionImmutable)', async () => {
    const h = setup();
    await h.seal();
    const stale = await h.claim('A', 'lease-stale');
    h.memory.expireLeases();
    await h.queue.drain(h.worker);
    const sealed = h.memory.rows('position');
    const log = (await h.stateOf()).log;
    await h.work.finish(stale, {
      outcome: output('Changed my mind', [{ text: 'New', citations: ['jira:KAN-1'] }]),
      objectIds: [],
    });
    const retried = await h.engine.retryTurn({ collabId, actor: asA, turnId: eventOf('A').turnId });
    expect(retried).toMatchObject({ ok: true, phase: 'reviewing' });
    expect(h.memory.rows('position')).toEqual(sealed);
    expect((await h.stateOf()).log).toEqual(log);
    expect(h.turn('A').status).toBe('done');
  });

  it('reads no lens of the invitee before they accept, and none on a demo approve (OptInBeforeLensRead)', async () => {
    const h = setup();
    const reads: string[] = [];
    const opened = await h.engine.openCollab({
      workItemKey: 'KAN-1',
      actor: { accountId: 'acc-1', actAs: null },
      other: { kind: 'account', accountId: 'acc-2' },
      readLenses: (request) => {
        reads.push(`open:${request.initiator}`);
        return Promise.resolve({
          kind: 'real',
          workItem,
          assignee: null,
          initiator: {
            displayName: 'Ana',
            lens: { objects: demoLenses.initiator.lens.objects, cardStatus: 'missing' },
          },
          other: { accountId: 'acc-2', displayName: 'Ben' },
        });
      },
    });
    expect(opened).toMatchObject({ ok: true, phase: 'invited' });
    const accept = (accountId: string) =>
      h.engine.acceptInvite({
        collabId,
        actor: { accountId, actAs: null },
        readLenses: (request) => {
          reads.push(`accept:${request.invitee}`);
          return Promise.resolve({
            invitee: { objects: demoLenses.other.lens.objects, cardStatus: 'missing' },
            initiatorReadable: ['confluence:100'],
          });
        },
      });
    expect(await accept('acc-1')).toMatchObject({ ok: false, error: { code: 'not-allowed' } });
    expect(await accept('acc-3')).toMatchObject({ ok: false, error: { code: 'not-allowed' } });
    const early = await h.engine.approveBrief({
      collabId,
      actor: { accountId: 'acc-1', actAs: null },
      removedObjectIds: [],
      readLenses: neverRead,
    });
    expect(early).toMatchObject({ ok: false, error: { code: 'wrong-phase' } });
    expect(reads).toEqual(['open:acc-1']);
    expect(h.memory.rows('evidence', { seat: 'B' })).toEqual([]);
    expect(h.memory.rows('seat', { seat: 'B' })[0]?.cardStatus).toBeNull();
    expect(h.memory.rows('turn')).toEqual([]);

    expect(await accept('acc-2')).toMatchObject({ ok: true, phase: 'briefing' });
    expect(reads).toEqual(['open:acc-1', 'accept:acc-2']);
    expect(h.memory.rows('evidence', { seat: 'B' }).length).toBeGreaterThan(0);

    const demo = await h.engine.openCollab({
      workItemKey: 'KAN-1',
      actor: asA,
      other: { kind: 'persona', persona: 'sam' },
      readLenses: () => Promise.resolve(demoLenses),
    });
    if (!demo.ok) throw new Error(demo.error.code);
    const approved = await h.engine.approveBrief({
      collabId: demo.collabId,
      actor: asA,
      removedObjectIds: [],
      readLenses: (request) => {
        reads.push(`approve:${request.initiator}`);
        return Promise.resolve({ inviteeReadable: [] });
      },
    });
    expect(approved).toMatchObject({ ok: true, phase: 'sealing' });
    expect(reads).toEqual(['open:acc-1', 'accept:acc-2']);
  });

  it('gives the attempt back when the route is rate-limited', async () => {
    const h = setup((seat, nth) =>
      seat === 'A' && nth === 0
        ? { status: 'rate-limited', route: 'groq', retryAfterSeconds: 30 }
        : replies[seat],
    );
    await h.seal();
    const report = await h.queue.drain(h.worker);
    expect(report.retried).toBeGreaterThanOrEqual(1);
    expect(h.model.callsOf('A')).toBe(2);
    expect(h.turn('A')).toMatchObject({ status: 'done', attempts: 1, errorCode: null });
  });

  it('waits for quota until the next UTC day, then resumes the turn', async () => {
    const h = setup((seat, nth) =>
      seat === 'A' && nth === 0 ? { status: 'quota-spent' } : replies[seat],
    );
    await h.seal();
    await h.queue.drain(h.worker);
    expect(h.turn('A')).toMatchObject({ status: 'waiting_quota', attempts: 0 });
    h.clock.advance(14 * 3_600_000);
    await h.panel(asA);
    expect(h.turn('A').status).toBe('waiting_quota');
    expect(h.queue.waiting).toEqual([]);
    h.clock.advance(3_600_000);
    await h.panel(asA);
    expect(h.turn('A')).toMatchObject({ status: 'queued', waitingSince: null });
    await h.queue.drain(h.worker);
    expect(h.turn('A')).toMatchObject({ status: 'done', attempts: 1 });
    expect((await h.stateOf()).collab.phase).toBe('reviewing');
  });

  it('appends each missing log entry once when readers repair it in parallel', async () => {
    const h = setup();
    await h.seal();
    await h.worker(eventOf('A'));
    h.store.crashAt({ match: isLogOf('reveal'), when: 'before' });
    await expect(h.worker(eventOf('B'))).rejects.toBeInstanceOf(InjectedCrash);
    expect(effectKeys((await h.stateOf()).log)).not.toContain('reveal');
    await Promise.all([
      h.panel(asA),
      h.panel(asB),
      h.work.ensureFollowUps(collabId),
      h.work.ensureFollowUps(collabId),
    ]);
    const { log } = await h.stateOf();
    expect(effectKeys(log).filter((key) => key === 'reveal')).toHaveLength(1);
    expectLogOnce(log);
  });

  it('pushes a queued turn again when its push was lost (NoQueuedTurnStranded)', async () => {
    const h = setup();
    h.queue.dropNextPushes(2);
    await h.seal();
    expect(h.queue.dropped).toHaveLength(2);
    await h.queue.drain(h.worker);
    expect(h.turn('A').status).toBe('queued');
    h.clock.advance(61_000);
    await h.panel(asA);
    await h.queue.drain(h.worker);
    expect([h.turn('A').status, h.turn('B').status]).toEqual(['done', 'done']);
    expect((await h.stateOf()).collab.phase).toBe('reviewing');
  });

  it('holds a claim citing its author’s private object at the reveal, so the peer never sees it', async () => {
    const h = setup();
    await h.seal();
    await h.queue.drain(h.worker);
    expect(h.memory.rows('hold')).toEqual([
      expect.objectContaining({ itemKind: 'claim', itemId: 'A:1', seat: 'A', status: 'held' }),
    ]);
    expect(await peerSees(h)).toEqual(['A:0']);
    const forB = claimsOf(await h.panel(asB), 'A');
    expect(forB.map((item) => item.visibility)).toEqual(['visible', 'withheld']);
    const forA = claimsOf(await h.panel(asA), 'A');
    expect(forA.map((item) => item.visibility)).toEqual(['visible', 'visible']);
  });

  it('keeps the held claim from the peer when the reveal’s hold rows were lost and the peer reads first', async () => {
    const h = setup();
    await h.seal();
    await h.worker(eventOf('A'));
    h.store.crashAt({
      match: ({ method, table }) => method === 'insert' && table === 'hold',
      when: 'before',
    });
    await expect(h.worker(eventOf('B'))).rejects.toBeInstanceOf(InjectedCrash);
    expect((await h.stateOf()).collab.phase).toBe('reviewing');
    expect(h.memory.rows('hold')).toEqual([]);
    expect(await peerSees(h)).toEqual(['A:0']);
    const forB = claimsOf(await h.panel(asB), 'A');
    expect(forB.map((item) => item.visibility)).toEqual(['visible', 'withheld']);
    expect(h.memory.rows('hold')).toEqual([
      expect.objectContaining({ itemId: 'A:1', status: 'held' }),
    ]);
  });

  it('refuses a Retry once the day’s starts are spent, and allows it after 00:00 UTC', async () => {
    const h = setup((seat, nth) => (seat === 'A' && nth < 2 ? outsideReply : replies[seat]), 1);
    await h.seal();
    await h.queue.drain(h.worker);
    expect(h.turn('A')).toMatchObject({ status: 'failed', attempts: 2 });
    const input = { collabId, actor: asA, turnId: eventOf('A').turnId };
    expect(await h.engine.retryTurn(input)).toEqual({
      ok: false,
      error: {
        code: 'budget-spent',
        message: "The site's breakouts for today are spent; Retry is available after 00:00 UTC.",
        retryAt: '2026-12-06T00:00:00.000Z',
      },
    });
    expect(h.turn('A').status).toBe('failed');
    h.clock.advance(15 * 3_600_000);
    expect(await h.engine.retryTurn(input)).toMatchObject({ ok: true, phase: 'sealing' });
    await h.queue.drain(h.worker);
    expect(h.turn('A')).toMatchObject({ status: 'done', attempts: 1 });
    expect((await h.stateOf()).collab.phase).toBe('reviewing');
  });

  it('holds a stance that overlaps its author’s private text, so the peer sees it only once its owner shares it', async () => {
    const h = setup((seat) =>
      seat === 'A'
        ? output('Spend is capped at forty.', [
            {
              text: 'Every rollout step keeps a flag to turn it off',
              citations: ['confluence:100'],
            },
          ])
        : replies.B,
    );
    await h.seal();
    await h.worker(eventOf('A'));
    h.store.crashAt({
      match: ({ method, table }) => method === 'insert' && table === 'hold',
      when: 'before',
    });
    await expect(h.worker(eventOf('B'))).rejects.toBeInstanceOf(InjectedCrash);
    expect(h.memory.rows('hold')).toEqual([]);
    expect(stanceOf(await h.panel(asB), 'A')).toEqual({
      id: 'A:stance',
      hold: { status: 'held', canShare: false, canDecline: false },
      visibility: 'withheld',
    });
    expect(h.memory.rows('hold')).toEqual([
      expect.objectContaining({ itemKind: 'claim', itemId: 'A:stance', seat: 'A', status: 'held' }),
    ]);
    expect(stanceOf(await h.panel(asA), 'A')).toMatchObject({
      visibility: 'visible',
      text: 'Spend is capped at forty.',
    });
    expect(stanceOf(await h.panel(asA), 'B')).toMatchObject({
      id: 'B:stance',
      hold: null,
      visibility: 'visible',
      text: 'Wait one sprint',
    });
    await h.memory.update(
      'hold',
      { collabId, itemKind: 'claim', itemId: 'A:stance', status: 'held' },
      { status: 'shared' },
    );
    expect(stanceOf(await h.panel(asB), 'A')).toMatchObject({
      visibility: 'visible',
      text: 'Spend is capped at forty.',
    });
  });

  it('shows the peer nothing of a sealed position in the log before the reveal, and after it only what crosses', async () => {
    const h = setup((seat) =>
      seat === 'A'
        ? output('Ship it behind a flag', [
            { text: 'The work item asks for a rollout', citations: ['jira:KAN-1'] },
            {
              text: 'The plan and the budget memo agree',
              citations: ['confluence:100', 'confluence:101'],
            },
          ])
        : replies.B,
    );
    expect(await openReal(h)).toMatchObject({ ok: true, phase: 'invited' });
    expect(await acceptReal(h)).toMatchObject({ ok: true, phase: 'briefing' });
    expect(await approveReal(h)).toMatchObject({ ok: true, phase: 'sealing' });
    await h.worker(eventOf('A'));
    expect(await logOf(h, ben, 'position:A')).toEqual([]);
    const own = await logOf(h, ana, 'position:A');
    expect(own.map((entry) => objectIdsOf(entry.objects))).toEqual([
      ['jira:KAN-1', 'confluence:100', 'confluence:101'],
    ]);
    await h.queue.drain(h.worker);
    expect((await h.stateOf()).collab.phase).toBe('reviewing');
    const seen = await logOf(h, ben, 'position:A');
    expect(seen.map((entry) => objectIdsOf(entry.objects))).toEqual([['jira:KAN-1']]);
    const held = await logOf(h, ben, 'hold:claim:A:1');
    expect(held.map((entry) => objectIdsOf(entry.objects))).toEqual([[]]);
    expect((await logOf(h, ana, 'position:B')).map((entry) => objectIdsOf(entry.objects))).toEqual([
      ['confluence:200'],
    ]);
  });

  it('reveals only once both position turns are done, not when both positions are stored', async () => {
    const h = setup();
    await h.seal();
    await h.worker(eventOf('A'));
    h.store.crashAt({ match: isPositionOf('B'), when: 'after' });
    await expect(h.worker(eventOf('B'))).rejects.toBeInstanceOf(InjectedCrash);
    expect(h.memory.rows('position')).toHaveLength(2);
    await h.work.ensureFollowUps(collabId);
    expect((await h.panel(asA)).phase).toBe('sealing');
    await h.queue.drain(h.worker);
    expect(h.model.callsOf('B')).toBe(1);
    expect((await h.stateOf()).collab.phase).toBe('reviewing');
  });

  it('logs a position before its turn is marked done, so a crash after the done update loses no entry', async () => {
    const h = setup();
    await h.seal();
    h.store.crashAt({
      match: ({ method, table, args }) =>
        method === 'update' &&
        table === 'turn' &&
        (args[1] as { status?: string }).status === 'done',
      when: 'after',
    });
    await expect(h.worker(eventOf('A'))).rejects.toBeInstanceOf(InjectedCrash);
    expect(h.turn('A').status).toBe('done');
    expect(effectKeys((await h.stateOf()).log)).toContain('position:A');
  });

  it('refuses to approve the brief while the invitee’s lens is not yet stored', async () => {
    const h = setup();
    expect(await openReal(h)).toMatchObject({ ok: true, phase: 'invited' });
    h.store.crashAt({
      match: ({ method, table }) => method === 'update' && table === 'seat',
      when: 'before',
    });
    await expect(acceptReal(h)).rejects.toBeInstanceOf(InjectedCrash);
    expect((await h.stateOf()).collab.phase).toBe('briefing');
    expect(await approveReal(h)).toMatchObject({ ok: false, error: { code: 'wrong-phase' } });
    expect(h.memory.rows('turn')).toEqual([]);
    expect(await acceptReal(h)).toMatchObject({ ok: true, phase: 'briefing' });
    expect(await approveReal(h)).toMatchObject({ ok: true, phase: 'sealing' });
  });

  it('never takes over a lease another delivery took after this one loaded the turn', async () => {
    const h = setup((seat, nth) => (seat === 'A' && nth === 0 ? outsideReply : replies[seat]));
    await h.seal();
    await h.worker(eventOf('A'));
    const holder = await h.claim('A', 'lease-holder');
    h.store.crashAt({ match: isPositionOf('A'), when: 'after' });
    await expect(
      h.work.finish(holder, { outcome: replies.A, objectIds: [] }),
    ).rejects.toBeInstanceOf(InjectedCrash);
    h.memory.expireLeases();
    const liveUntil = new Date(h.clock.now().getTime() + 600_000).toISOString();
    h.store.beforeUpdate(
      (table, patch) => table === 'turn' && 'leaseToken' in patch && !('status' in patch),
      () =>
        h.memory.update(
          'turn',
          { id: eventOf('A').turnId },
          { leaseUntil: liveUntil, leaseToken: 'lease-live' },
        ),
    );
    expect(await h.work.begin(eventOf('A'), 'lease-late')).toEqual({ kind: 'settled' });
    expect(h.turn('A')).toMatchObject({ status: 'running', leaseToken: 'lease-live' });
  });

  it('lets only the invitee decline and only the initiator withdraw', async () => {
    const h = setup();
    expect(await openReal(h)).toMatchObject({ ok: true, phase: 'invited' });
    const outsider: Actor = { accountId: 'acc-9', actAs: null };
    expect(await h.engine.declineInvite({ collabId, actor: ana })).toMatchObject({
      ok: false,
      error: { code: 'not-allowed' },
    });
    expect(await h.engine.declineInvite({ collabId, actor: outsider })).toMatchObject({
      ok: false,
      error: { code: 'not-allowed' },
    });
    expect(await h.engine.withdraw({ collabId, actor: ben })).toMatchObject({
      ok: false,
      error: { code: 'not-allowed' },
    });
    expect((await h.stateOf()).collab.phase).toBe('invited');
    expect(await h.engine.declineInvite({ collabId, actor: ben })).toMatchObject({
      ok: true,
      phase: 'declined',
    });
  });

  it('resets a turn on Retry only from failed, so a Retry that lost a race leaves the running attempt alone', async () => {
    const h = setup((seat, nth) => (seat === 'A' && nth < 2 ? outsideReply : replies[seat]));
    await h.seal();
    await h.queue.drain(h.worker);
    expect(h.turn('A')).toMatchObject({ status: 'failed', attempts: 2 });
    const input = { collabId, actor: asA, turnId: eventOf('A').turnId };
    h.store.beforeUpdate(
      (table, patch) => table === 'turn' && (patch as { attempts?: unknown }).attempts === 0,
      async () => {
        expect(await h.engine.retryTurn(input)).toMatchObject({ ok: true });
        await h.claim('A', 'lease-live');
      },
    );
    expect(await h.engine.retryTurn(input)).toMatchObject({ ok: true, phase: 'sealing' });
    expect(h.turn('A')).toMatchObject({ status: 'running', attempts: 1, leaseToken: 'lease-live' });
    expect(h.memory.rows('site_usage')[0]?.collabsStarted).toBe(2);
  });

  it('refuses a Retry from someone who holds no seat', async () => {
    const h = setup((seat, nth) => (seat === 'A' && nth < 2 ? outsideReply : replies[seat]));
    await h.seal();
    await h.queue.drain(h.worker);
    const retried = await h.engine.retryTurn({
      collabId,
      actor: { accountId: 'acc-9', actAs: null },
      turnId: eventOf('A').turnId,
    });
    expect(retried).toMatchObject({ ok: false, error: { code: 'not-allowed' } });
    expect(h.turn('A').status).toBe('failed');
    expect(h.memory.rows('site_usage')[0]?.collabsStarted).toBe(1);
  });

  it('pushes a lapsed turn once when two readers plan the same push', async () => {
    const h = setup();
    h.queue.dropNextPushes(2);
    await h.seal();
    h.clock.advance(61_000);
    const before = h.queue.pushed.length;
    h.store.beforeUpdate(
      (table, patch) => table === 'turn' && Object.keys(patch).join() === 'leaseUntil',
      () => h.work.ensureFollowUps(collabId),
    );
    await h.panel(asA);
    expect(h.queue.pushed.slice(before).map((event) => event.turnId)).toEqual([
      eventOf('A').turnId,
      eventOf('B').turnId,
    ]);
  });

  it('never fails a turn without a model call once its position is stored, whoever stored it', async () => {
    const h = setup();
    await h.seal();
    const claimed = await h.claim('A', 'lease-1');
    await h.memory.insert('position', [positionOf('A', 'Stored elsewhere')]);
    await h.work.abandon(claimed, 'prompt-over-budget');
    expect(turnsFailed(h.store)).toBe(0);
    expect(h.turn('A')).toMatchObject({ status: 'done', errorCode: null });
  });
});
