import { describe, expect, it } from 'vitest';
import { queuedTurn, visibleObjectIds, visibleSet } from '../domain';
import type { LensObject, ModelOutcome, NewLogEntry, ObjectId, Position, SeatId } from '../domain';
import { createLogger } from '../log';
import {
  FaultyStore,
  FixedClock,
  FixtureLensSource,
  InjectedCrash,
  InlineQueue,
  InMemoryStore,
  RecordingNotifier,
  RecordingPublisher,
  ScriptedModel,
} from '../testing';
import type { StatementInfo } from '../testing';
import { createTurnsWorker } from '../turns';
import type { Actor } from './api';
import { createEngine, createTurnWork } from './ports';
import type { Ports } from './ports';

const collabId = 'c1';
const ana: Actor = { accountId: 'acc-1', actAs: null };
const ben: Actor = { accountId: 'acc-2', actAs: null };
const stranger: Actor = { accountId: 'acc-9', actAs: null };
const accountOf: Readonly<Record<SeatId, Actor>> = { A: ana, B: ben };
const otherOf = (seat: SeatId): SeatId => (seat === 'A' ? 'B' : 'A');

const lensObject = (objectId: ObjectId, title: string): LensObject => ({
  objectId,
  seedKey: null,
  kind: objectId.startsWith('jira:') ? 'work_item' : 'page',
  title,
  excerpt: `${title}.`,
  sourceUrl: `https://example.invalid/${objectId}`,
  linkedToWorkItem: true,
  restricted: false,
  parentWorkItemKey: null,
});

const workItem = lensObject('jira:KAN-1', 'Settings sync rollout');
const anaLens = new FixtureLensSource(
  [lensObject('confluence:100', 'Rollout plan'), lensObject('confluence:101', 'Budget memo')],
  ['jira:KAN-1', 'confluence:200'],
);
const benLens = new FixtureLensSource(
  [lensObject('confluence:200', 'Load test'), lensObject('confluence:201', 'Pager rota')],
  ['jira:KAN-1', 'confluence:100'],
);

const shared: Readonly<Record<SeatId, ObjectId>> = { A: 'confluence:100', B: 'confluence:200' };
const own: Readonly<Record<SeatId, ObjectId>> = { A: 'confluence:101', B: 'confluence:201' };

const replyCiting = (stance: string, ...citations: ObjectId[]) => ({
  stance,
  claims: [{ text: `${stance} because of the evidence`, citations }],
});

const modelPosition = (seat: SeatId): ModelOutcome => ({
  status: 'output',
  route: 'cloudflare',
  output: replyCiting(`Model stance of ${seat}`, shared[seat]),
  tokensIn: 120,
  tokensOut: 40,
});

const noReview: ModelOutcome = {
  status: 'output',
  route: 'cloudflare',
  output: null,
  tokensIn: 10,
  tokensOut: 1,
};

const isLogOf =
  (effectKey: string) =>
  ({ method, args }: StatementInfo): boolean =>
    method === 'appendLog' && (args[0] as NewLogEntry).effectKey === effectKey;

const setup = (mcpSeat: SeatId = 'B') => {
  const modelSeat = otherOf(mcpSeat);
  const clock = new FixedClock('2026-12-05T09:00:00.000Z');
  const memory = new InMemoryStore();
  const store = new FaultyStore(memory);
  const queue = new InlineQueue(clock);
  const model = new ScriptedModel([
    modelPosition(modelSeat),
    noReview,
    noReview,
    noReview,
    noReview,
  ]);
  const notifier = new RecordingNotifier();
  const ports: Ports = {
    store,
    queue,
    notifier,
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
  const stateOf = async () => {
    const state = await memory.load(collabId);
    if (state === null) throw new Error('no collab');
    return state;
  };
  const open = (mcp?: boolean) =>
    engine.openCollab({
      workItemKey: 'KAN-1',
      actor: ana,
      other: { kind: 'account', accountId: ben.accountId },
      readLenses: async () => ({
        kind: 'real',
        workItem,
        assignee: null,
        initiator: { displayName: 'Ana', lens: await anaLens.read() },
        other: { accountId: ben.accountId, displayName: 'Ben' },
      }),
      ...(mcp === undefined ? {} : { mcp }),
    });
  const accept = (mcp?: boolean) =>
    engine.acceptInvite({
      collabId,
      actor: ben,
      readLenses: async (request) => ({
        invitee: await benLens.read(),
        initiatorReadable: await benLens.readableBy(request.initiatorObjects),
      }),
      ...(mcp === undefined ? {} : { mcp }),
    });
  const approve = () =>
    engine.approveBrief({
      collabId,
      actor: ana,
      removedObjectIds: [],
      readLenses: async (request) => ({
        inviteeReadable: await anaLens.readableBy(request.inviteeObjects),
      }),
    });
  const toSealing = async () => {
    expect(await open(mcpSeat === 'A')).toMatchObject({ ok: true, phase: 'invited' });
    expect(await accept(mcpSeat === 'B')).toMatchObject({ ok: true, phase: 'briefing' });
    expect(await approve()).toMatchObject({ ok: true, phase: 'sealing' });
  };
  const submit = (reply: unknown, actor: Actor = accountOf[mcpSeat]) =>
    engine.submitPosition({ collabId, actor, reply });
  const validReply = replyCiting(`External stance of ${mcpSeat}`, own[mcpSeat], 'jira:KAN-1');
  const effectKeys = async () => (await stateOf()).log.map((entry) => entry.effectKey);
  return {
    mcpSeat,
    modelSeat,
    clock,
    memory,
    store,
    queue,
    model,
    notifier,
    engine,
    work,
    worker,
    stateOf,
    open,
    accept,
    approve,
    toSealing,
    submit,
    validReply,
    effectKeys,
  };
};

const countOf = (keys: readonly string[], key: string): number =>
  keys.filter((candidate) => candidate === key).length;

const positionTurnIds = (positions: readonly { id: string; kind: string }[]) =>
  positions.filter((turn) => turn.kind === 'position').map((turn) => turn.id);

describe('the external MCP seat', () => {
  it.each(['A', 'B'] as const)(
    'queues no position turn for mcp seat %s while the model seat gets its own, however deliveries repeat',
    async (mcpSeat) => {
      const h = setup(mcpSeat);
      await h.toSealing();
      expect(positionTurnIds((await h.stateOf()).turns)).toEqual([`c1:position:${h.modelSeat}`]);
      await h.memory.insert('turn', [queuedTurn(collabId, 'position', mcpSeat)]);
      await h.queue.push([{ collabId, turnId: `c1:position:${mcpSeat}` }]);
      await h.queue.drain(h.worker, { copies: 3, concurrent: true });
      await Promise.all([
        h.engine.panel({ workItemKey: 'KAN-1', collabId, actor: ana }),
        h.engine.panel({ workItemKey: 'KAN-1', collabId, actor: ben }),
        h.work.ensureFollowUps(collabId),
      ]);
      const state = await h.stateOf();
      expect(h.model.calls.map((call) => call.turnId)).toEqual([`c1:position:${h.modelSeat}`]);
      expect(state.positions.map((row) => row.seat)).toEqual([h.modelSeat]);
      expect(h.memory.rows('turn', { id: `c1:position:${mcpSeat}` })[0]).toMatchObject({
        status: 'queued',
        attempts: 0,
      });
      expect(h.memory.rows('seat', { seat: mcpSeat })[0]?.kind).toBe('mcp');
      expect(h.memory.rows('seat', { seat: h.modelSeat })[0]?.kind).toBe('account');
      expect(state.collab.phase).toBe('sealing');
    },
  );

  it('shows the mcp seat the view its position turn would get, and refuses every other caller', async () => {
    const h = setup('B');
    expect(await h.open()).toMatchObject({ ok: true });
    expect(await h.accept(true)).toMatchObject({ ok: true, phase: 'briefing' });
    expect(await h.engine.getSeatVisibleView({ collabId, actor: ben })).toMatchObject({
      ok: false,
      error: { code: 'wrong-phase' },
    });
    expect(await h.approve()).toMatchObject({ ok: true, phase: 'sealing' });
    const shown = await h.engine.getSeatVisibleView({ collabId, actor: { ...ben, actAs: 'A' } });
    const built = visibleSet(await h.stateOf(), { kind: 'position', seat: 'B' });
    if (!shown.ok || !built.ok) throw new Error('expected a view');
    expect(shown.value).toEqual(built.view);
    expect(visibleObjectIds(shown.value)).toContain('confluence:201');
    expect(visibleObjectIds(shown.value)).not.toContain('confluence:101');
    for (const actor of [ana, stranger]) {
      expect(await h.engine.getSeatVisibleView({ collabId, actor })).toMatchObject({
        ok: false,
        error: { code: 'not-allowed' },
      });
    }
    expect(await h.engine.getSeatVisibleView({ collabId: 'nope', actor: ben })).toMatchObject({
      ok: false,
      error: { code: 'not-found' },
    });
    expect(await h.submit(h.validReply)).toMatchObject({ ok: true });
    expect(await h.engine.getSeatVisibleView({ collabId, actor: ben })).toMatchObject({
      ok: false,
      error: { code: 'wrong-phase' },
    });
  });

  it('refuses the calls and mcp: true on a demo breakout, and changes nothing without mcp', async () => {
    const h = setup('B');
    const persona = (name: 'alex' | 'sam', objectId: ObjectId) => ({
      persona: name,
      displayName: name,
      domain: name,
      lens: { objects: [lensObject(objectId, name)], cardStatus: 'missing' as const },
      readableByOther: [],
    });
    const openDemo = (mcp?: boolean) =>
      h.engine.openCollab({
        workItemKey: 'KAN-1',
        actor: ana,
        other: { kind: 'persona', persona: 'sam' },
        readLenses: () =>
          Promise.resolve({
            kind: 'demo',
            scenarioId: 'settings-sync',
            workItem,
            assignee: null,
            initiator: persona('alex', 'confluence:100'),
            other: persona('sam', 'confluence:200'),
          }),
        ...(mcp === undefined ? {} : { mcp }),
      });
    expect(await openDemo(true)).toMatchObject({ ok: false, error: { code: 'invalid-input' } });
    expect(await h.memory.load(collabId)).toBeNull();
    expect(await openDemo()).toMatchObject({ ok: true, phase: 'briefing' });
    expect(await h.accept(true)).toMatchObject({ ok: false, error: { code: 'invalid-input' } });
    for (const actor of [ana, { ...ana, actAs: 'B' as const }]) {
      expect(await h.engine.getSeatVisibleView({ collabId, actor })).toMatchObject({
        ok: false,
        error: { code: 'not-allowed' },
      });
      expect(await h.submit(h.validReply, actor)).toMatchObject({
        ok: false,
        error: { code: 'not-allowed' },
      });
    }
    expect((await h.stateOf()).seats.map((row) => row.kind)).toEqual(['persona', 'persona']);

    const real = setup('B');
    expect(await real.open(false)).toMatchObject({ ok: true });
    expect(await real.accept()).toMatchObject({ ok: true });
    expect(await real.approve()).toMatchObject({ ok: true, phase: 'sealing' });
    const state = await real.stateOf();
    expect(state.seats.map((row) => row.kind)).toEqual(['account', 'account']);
    expect(positionTurnIds(state.turns)).toEqual(['c1:position:A', 'c1:position:B']);
    expect(await real.submit(real.validReply)).toMatchObject({
      ok: false,
      error: { code: 'not-allowed' },
    });
  });

  it('makes the invitee an mcp seat only in the statement that completes their lens', async () => {
    const h = setup('B');
    expect(await h.open()).toMatchObject({ ok: true });
    h.store.crashAt({
      match: ({ method, table, args }) =>
        method === 'update' && table === 'seat' && 'cardStatus' in (args[1] as object),
      when: 'before',
    });
    await expect(h.accept(true)).rejects.toBeInstanceOf(InjectedCrash);
    expect(h.memory.rows('seat', { seat: 'B' })[0]).toMatchObject({
      kind: 'account',
      cardStatus: null,
    });
    expect(await h.approve()).toMatchObject({ ok: false, error: { code: 'wrong-phase' } });
    expect(await h.accept(true)).toMatchObject({ ok: true, phase: 'briefing' });
    expect(h.memory.rows('seat', { seat: 'B' })[0]).toMatchObject({
      kind: 'mcp',
      cardStatus: 'missing',
    });
  });

  it('refuses an out-of-lens citation or an invalid reply and stores nothing', async () => {
    const h = setup('B');
    await h.toSealing();
    const before = await h.effectKeys();
    const refusals = [
      [replyCiting('Ship it', 'jira:KAN-1', 'confluence:101'), 'claims[0].citations[1]'],
      [replyCiting('Ship it', 'confluence:999'), 'claims[0].citations[0]'],
      [{ stance: 'Ship it', claims: [] }, 'claims has fewer than 1 items'],
      [{ claims: [{ text: 'Ship it', citations: ['jira:KAN-1'] }] }, 'stance'],
      [replyCiting('Ship it', 'not-an-id' as ObjectId), 'claims[0].citations[0]'],
    ] as const;
    for (const [reply, path] of refusals) {
      const result = await h.submit(reply);
      if (result.ok) throw new Error('expected a refusal');
      expect(result.error.code).toBe('invalid-input');
      expect(result.error.message).toContain(path);
      expect(result.error.message).not.toContain('Ship it');
      expect(result.error.message).not.toContain('Budget memo');
    }
    const state = await h.stateOf();
    expect(state.positions).toEqual([]);
    expect(await h.effectKeys()).toEqual(before);
    expect(state.collab.phase).toBe('sealing');
  });

  it.each(['model', 'external'] as const)(
    'seals a valid position and reveals once when the %s side seals last',
    async (last) => {
      const h = setup('B');
      await h.toSealing();
      const sealAt = '2026-12-05T09:05:00.000Z';
      if (last === 'external') {
        await h.queue.drain(h.worker);
        expect((await h.stateOf()).collab.phase).toBe('sealing');
        h.clock.advance(5 * 60 * 1000);
        expect(await h.submit(h.validReply)).toMatchObject({ ok: true, phase: 'reviewing' });
      } else {
        h.clock.advance(5 * 60 * 1000);
        expect(await h.submit(h.validReply)).toMatchObject({ ok: true, phase: 'sealing' });
        await h.queue.drain(h.worker);
      }
      const revealed = await h.stateOf();
      expect(revealed.collab).toMatchObject({ phase: 'reviewing', version: 4 });
      const { revealedAt } = revealed.collab;
      expect(revealedAt).not.toBeNull();
      const position = revealed.positions.find((row) => row.seat === 'B');
      expect(position).toEqual({
        collabId,
        seat: 'B',
        stance: 'External stance of B',
        claims: [
          {
            id: 'B:0',
            text: 'External stance of B because of the evidence',
            citations: ['confluence:201', 'jira:KAN-1'],
          },
        ],
        sealedAt: sealAt,
        turnId: 'c1:position:B',
      } satisfies Position);
      expect(revealed.log.find((entry) => entry.effectKey === 'position:B')).toMatchObject({
        actor: 'agent:B',
        effect: 'turn',
        objectIds: ['confluence:201', 'jira:KAN-1'],
        refId: 'mcp:c1:position:B',
      });

      expect(await h.submit(replyCiting('Changed my mind', 'jira:KAN-1'))).toMatchObject({
        ok: false,
        error: { code: 'conflict', message: "This seat's position is already sealed." },
      });
      await h.queue.drain(h.worker, { copies: 2, concurrent: true });
      await h.work.ensureFollowUps(collabId);
      const after = await h.stateOf();
      expect(after.positions.find((row) => row.seat === 'B')).toEqual(position);
      expect(after.collab.revealedAt).toBe(revealedAt);
      const keys = await h.effectKeys();
      expect(countOf(keys, 'reveal')).toBe(1);
      expect(countOf(keys, 'position:B')).toBe(1);
      expect(countOf(keys, 'position:A')).toBe(1);
      const reviewing = h.notifier.notices.filter((notice) => notice.phase === 'reviewing');
      expect(new Set(reviewing.map((notice) => notice.version))).toEqual(new Set([4]));
    },
  );

  it.each([
    ['before the insert', { match: (s: StatementInfo) => s.method === 'insertExternalPosition' }],
    ['after the insert', { match: (s: StatementInfo) => s.method === 'insertExternalPosition' }],
    ['before the log append', { match: isLogOf('position:B') }],
  ] as const)('logs the position once and reveals once after a crash %s', async (label, pick) => {
    const h = setup('B');
    await h.toSealing();
    await h.queue.drain(h.worker);
    h.store.crashAt({ ...pick, when: label === 'after the insert' ? 'after' : 'before' });
    await expect(h.submit(h.validReply)).rejects.toBeInstanceOf(InjectedCrash);
    if (label !== 'before the insert') {
      h.store.crashAt({ match: isLogOf('position:B'), when: 'before' });
      await expect(h.work.ensureFollowUps(collabId)).rejects.toBeInstanceOf(InjectedCrash);
      expect((await h.stateOf()).collab).toMatchObject({ phase: 'sealing', revealedAt: null });
    }
    const retried = await h.submit(h.validReply);
    if (label === 'before the insert') {
      expect(retried).toMatchObject({ ok: true, phase: 'reviewing' });
    } else {
      expect(retried).toMatchObject({ ok: false, error: { code: 'conflict' } });
    }
    await h.work.ensureFollowUps(collabId);
    const state = await h.stateOf();
    expect(state.collab.phase).toBe('reviewing');
    expect(state.positions.filter((row) => row.seat === 'B')).toHaveLength(1);
    const keys = await h.effectKeys();
    expect(countOf(keys, 'position:B')).toBe(1);
    expect(countOf(keys, 'reveal')).toBe(1);
    expect(keys.indexOf('position:B')).toBeLessThan(keys.indexOf('reveal'));
  });
});
