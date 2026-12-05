import { describe, expect, it } from 'vitest';
import type {
  CollabState,
  CommandResult,
  LensObject,
  ObjectId,
  OpenLenses,
  SeatId,
} from '../domain';
import { publishTurnIdOf } from '../domain';
import { createLogger } from '../log';
import { createModelRoutes } from '../model';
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
import type { Ports } from './ports';

const collabId = 'c1';
const asA: Actor = { accountId: 'acc-1', actAs: 'A' };
const asB: Actor = { accountId: 'acc-1', actAs: 'B' };
const stranger: Actor = { accountId: 'acc-9', actAs: 'B' };
const gapId = (seat: SeatId, index: number) => `${collabId}:gap:${seat}:${String(index)}`;
const stanceDecision = `${collabId}:decision:stance`;
const gapDecision = `${collabId}:decision:${gapId('B', 0)}`;
const reason = 'Customers asked for sync this release';

const lensObject = (objectId: ObjectId, seedKey: string, title: string): LensObject => ({
  objectId,
  seedKey,
  kind: objectId.startsWith('jira:') ? 'work_item' : 'page',
  title,
  excerpt: `${title}.`,
  sourceUrl: `https://example.invalid/${objectId}`,
  linkedToWorkItem: true,
  restricted: false,
  parentWorkItemKey: null,
});

const lenses: OpenLenses = {
  kind: 'demo',
  scenarioId: 'settings-sync',
  workItem: lensObject('jira:KAN-1', 'sync-1', 'Settings sync rollout'),
  assignee: null,
  initiator: {
    persona: 'alex',
    displayName: 'Alex',
    domain: 'product',
    lens: {
      objects: [lensObject('confluence:100', 'sync-plan', 'Settings sync rollout plan')],
      cardStatus: 'missing',
    },
    readableByOther: ['confluence:100'],
  },
  other: {
    persona: 'sam',
    displayName: 'Sam',
    domain: 'backend',
    lens: {
      objects: [lensObject('confluence:200', 'sync-cost', 'Storage cost sheet')],
      cardStatus: 'missing',
    },
    readableByOther: [],
  },
};

const setup = () => {
  const clock = new FixedClock('2026-12-05T09:00:00.000Z');
  const memory = new InMemoryStore();
  const store = new FaultyStore(memory);
  const queue = new InlineQueue(clock);
  const logger = createLogger(() => undefined);
  const model = createModelRoutes({
    io: {
      fetch: () => Promise.reject(new Error('no provider in this test')),
      clock,
      env: { REPLAY_SET: 'two-decisions' },
    },
    logger,
    recordedRuns: [],
  });
  const publisher = new RecordingPublisher();
  const ports: Ports = {
    store,
    queue,
    notifier: new RecordingNotifier(),
    clock,
    model,
    publisher,
  };
  let ids = 0;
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
    publisher,
    logger,
    newLeaseToken: () => {
      leases += 1;
      return `lease-${String(leases)}`;
    },
  });
  const open = () =>
    engine.openCollab({
      workItemKey: 'KAN-1',
      actor: asA,
      other: { kind: 'persona', persona: 'sam' },
      readLenses: () => Promise.resolve(lenses),
    });
  const stateOf = async (id = collabId): Promise<CollabState> => {
    const state = await memory.load(id);
    if (state === null) throw new Error('no collab');
    return state;
  };
  const escalate = async () => {
    expect(await open()).toMatchObject({ ok: true, collabId });
    const approved = await engine.approveBrief({
      collabId,
      actor: asA,
      removedObjectIds: [],
      readLenses: () => Promise.reject(new Error('lens-read-not-allowed')),
    });
    expect(approved).toMatchObject({ ok: true, phase: 'sealing' });
    await queue.drain(worker);
    const state = await stateOf();
    expect(state.collab.phase).toBe('escalated');
    expect(state.decisions.map(({ id, owner }) => [id, owner])).toEqual([
      [stanceDecision, { seat: 'A' }],
      [gapDecision, { seat: 'B' }],
    ]);
  };
  const decide = (actor: Actor, decisionId: string, choice: 'A' | 'B') =>
    engine.decide({ collabId, actor, decisionId, choice, ownText: null });
  const close = async () => {
    await escalate();
    expect(await decide(asA, stanceDecision, 'A')).toMatchObject({ ok: true });
    expect(await decide(asB, gapDecision, 'B')).toMatchObject({ ok: true });
    await queue.drain(worker);
    const closed = await stateOf();
    expectClosedHasDecisionAndPage(closed);
    return closed;
  };
  const reopen = (actor: Actor, decisionId: string, text = reason) =>
    engine.reopen({ collabId, actor, decisionId, reason: text });
  return {
    memory,
    store,
    queue,
    publisher,
    engine,
    work,
    worker,
    open,
    stateOf,
    escalate,
    close,
    decide,
    reopen,
  };
};

const codeOf = (result: CommandResult): string => (result.ok ? 'ok' : result.error.code);

const expectClosedHasDecisionAndPage = (state: CollabState) => {
  expect(state.collab.phase).toBe('closed');
  expect(state.decisions).toHaveLength(2);
  expect(state.decisions.every((row) => row.status === 'decided')).toBe(true);
  expect(state.collab.pageId).not.toBeNull();
};

const expectNoClosedOpenDecision = (state: CollabState) => {
  expect(
    state.collab.phase === 'closed' && state.decisions.some((row) => row.status !== 'decided'),
  ).toBe(false);
};

const isReopenWrite = ({ method, table, args }: StatementInfo): boolean => {
  if (method !== 'update') return false;
  const patch = args[1] as { readonly reopenDecisionId?: unknown; readonly status?: unknown };
  return (
    (table === 'collab' && patch.reopenDecisionId !== undefined) ||
    (table === 'decision' && patch.status === 'reopened')
  );
};

const nthReopenWrite = (n: number) => {
  let seen = 0;
  return (statement: StatementInfo): boolean => {
    if (!isReopenWrite(statement)) return false;
    seen += 1;
    return seen === n;
  };
};

const decisionOf = (state: CollabState, id: string) => {
  const found = state.decisions.find((row) => row.id === id);
  if (found === undefined) throw new Error(`no decision ${id}`);
  return found;
};

const publishTurns = (state: CollabState) => state.turns.filter((turn) => turn.kind === 'publish');

const reopenKeys = (state: CollabState) =>
  state.log.filter((entry) => entry.effect === 'reopen').map((entry) => entry.effectKey);

describe('reopen', () => {
  it('lets only the participant who did not decide reopen a decided decision of a closed breakout, with a reason (ReopenByNonDecider)', async () => {
    const h = setup();
    await h.escalate();
    expect(codeOf(await h.reopen(asB, stanceDecision))).toBe('wrong-phase');
    expect(await h.decide(asA, stanceDecision, 'A')).toMatchObject({ ok: true });
    expect(await h.decide(asB, gapDecision, 'B')).toMatchObject({ ok: true });
    await h.queue.drain(h.worker);
    const closed = await h.stateOf();
    expectClosedHasDecisionAndPage(closed);

    const canReopen = async (actor: Actor) => {
      const view = await h.engine.panel({ workItemKey: 'KAN-1', collabId, actor });
      if (!('decisions' in view)) throw new Error(`no decisions in ${view.phase}`);
      return view.decisions.map((row) => [row.id, row.canReopen]);
    };
    expect(await canReopen(asA)).toEqual([
      [stanceDecision, false],
      [gapDecision, true],
    ]);
    expect(await canReopen(asB)).toEqual([
      [stanceDecision, true],
      [gapDecision, false],
    ]);

    expect(codeOf(await h.reopen(asA, stanceDecision))).toBe('not-allowed');
    expect(codeOf(await h.reopen(asB, gapDecision))).toBe('not-allowed');
    expect(codeOf(await h.reopen(stranger, stanceDecision))).toBe('not-allowed');
    expect(codeOf(await h.reopen(asB, `${collabId}:decision:none`))).toBe('not-found');
    expect(codeOf(await h.reopen(asB, stanceDecision, '   '))).toBe('invalid-input');
    expect((await h.stateOf()).collab).toEqual(closed.collab);

    const reopened = await h.reopen(asB, stanceDecision);
    expect(reopened).toMatchObject({
      ok: true,
      phase: 'escalated',
      version: closed.collab.version + 1,
    });
    const state = await h.stateOf();
    expect(state.collab).toMatchObject({
      phase: 'escalated',
      version: closed.collab.version + 1,
      reopenDecisionId: stanceDecision,
      reopenReason: reason,
      activeKey: null,
      closedAt: null,
      pageId: closed.collab.pageId,
    });
    expect(decisionOf(state, stanceDecision)).toMatchObject({
      status: 'reopened',
      reopenReason: reason,
      decidedBy: null,
      owner: { seat: 'A' },
    });
    expect(decisionOf(state, gapDecision)).toEqual(decisionOf(closed, gapDecision));
    expect(await canReopen(asB)).toEqual([
      [stanceDecision, false],
      [gapDecision, false],
    ]);
    const viewA = await h.engine.panel({ workItemKey: 'KAN-1', collabId, actor: asA });
    if (!('decisions' in viewA)) throw new Error(`no decisions in ${viewA.phase}`);
    expect(viewA.decisions.find((row) => row.id === stanceDecision)?.canDecide).toBe(true);

    const key = `reopen:${stanceDecision}:${String(closed.collab.version + 1)}`;
    expect(state.log.filter((entry) => entry.effect === 'reopen')).toEqual([
      expect.objectContaining({ effectKey: key, actor: 'acc-1', refId: stanceDecision }),
    ]);
    for (const viewer of [asA, asB]) {
      const log = await h.engine.log({ collabId, actor: viewer });
      if (!log.ok) throw new Error(log.error.code);
      expect(log.value.entries.filter((entry) => entry.effect === 'reopen')).toEqual([
        expect.objectContaining({ actor: 'Sam', refId: stanceDecision }),
      ]);
    }

    expect(await h.reopen(asB, stanceDecision)).toMatchObject({
      ok: true,
      version: closed.collab.version + 1,
    });
    expect(reopenKeys(await h.stateOf())).toEqual([key]);
    expect(codeOf(await h.reopen(asB, gapDecision))).toBe('not-allowed');
    expect(codeOf(await h.reopen(asA, gapDecision))).toBe('wrong-phase');
  });

  it.each([
    ['after the first statement, finished by the hourly sweep', 1, 'sweep'],
    ['after the first statement, finished by pressing again', 1, 'press'],
    ['after the second statement, before the log entry', 2, 'sweep'],
  ] as const)(
    'never leaves a closed breakout with an open decision when a reopen crashes %s (Fix C)',
    async (_name, statement, recovery) => {
      const h = setup();
      const closed = await h.close();
      h.store.crashAt({ match: nthReopenWrite(statement), when: 'after' });
      await expect(h.reopen(asB, stanceDecision)).rejects.toBeInstanceOf(InjectedCrash);

      const crashed = await h.stateOf();
      expectNoClosedOpenDecision(crashed);
      expect(crashed.collab).toMatchObject({
        phase: 'escalated',
        version: closed.collab.version + 1,
        reopenDecisionId: stanceDecision,
      });

      if (recovery === 'sweep') expect(await h.work.sweep()).toBe(1);
      else expect(await h.reopen(asB, stanceDecision)).toMatchObject({ ok: true });
      const finished = await h.stateOf();
      expect(finished.collab.phase).toBe('escalated');
      expect(decisionOf(finished, stanceDecision)).toMatchObject({
        status: 'reopened',
        reopenReason: reason,
      });
      expect(decisionOf(finished, gapDecision)).toEqual(decisionOf(closed, gapDecision));
      expect(publishTurns(finished)).toEqual(publishTurns(closed));
      expect(reopenKeys(finished)).toEqual([
        `reopen:${stanceDecision}:${String(closed.collab.version + 1)}`,
      ]);

      expect(await h.decide(asA, stanceDecision, 'B')).toMatchObject({
        ok: true,
        phase: 'recording',
      });
      await h.queue.drain(h.worker);
      expectClosedHasDecisionAndPage(await h.stateOf());
    },
  );

  it('reopens one of two decisions, keeps the other and records and closes again once it is re-decided at the new version, on the same page (collab2dec)', async () => {
    const h = setup();
    const closed = await h.close();
    const [firstPage] = h.publisher.pages;
    expect(h.publisher.pages).toHaveLength(1);

    h.store.crashAt({ match: nthReopenWrite(1), when: 'after' });
    await expect(h.reopen(asA, gapDecision)).rejects.toBeInstanceOf(InjectedCrash);
    expect(await h.reopen(asA, gapDecision)).toMatchObject({ ok: true, phase: 'escalated' });
    await h.queue.drain(h.worker);
    const waiting = await h.stateOf();
    const reopenVersion = closed.collab.version + 1;
    expect(waiting.collab).toMatchObject({ phase: 'escalated', version: reopenVersion });
    expect(decisionOf(waiting, gapDecision).status).toBe('reopened');
    expect(decisionOf(waiting, stanceDecision)).toEqual(decisionOf(closed, stanceDecision));
    expect(publishTurns(waiting)).toEqual(publishTurns(closed));

    expect(await h.decide(asB, gapDecision, 'A')).toMatchObject({
      ok: true,
      phase: 'recording',
      version: reopenVersion + 1,
    });
    await h.queue.drain(h.worker);
    const reclosed = await h.stateOf();
    expectClosedHasDecisionAndPage(reclosed);
    expect(decisionOf(reclosed, gapDecision)).toMatchObject({
      status: 'decided',
      choice: 'A',
      decidedVersion: reopenVersion,
      reopenReason: reason,
    });
    expect(decisionOf(reclosed, stanceDecision)).toEqual(decisionOf(closed, stanceDecision));
    expect(publishTurns(reclosed).map(({ id, status }) => [id, status])).toEqual([
      [publishTurnIdOf(collabId, firstPage?.collabVersion ?? -1), 'done'],
      [publishTurnIdOf(collabId, reopenVersion + 1), 'done'],
    ]);

    expect(h.publisher.pages).toHaveLength(2);
    const secondPage = h.publisher.pages[1];
    expect(secondPage).toMatchObject({
      pageId: closed.collab.pageId,
      collabVersion: reopenVersion + 1,
    });
    expect(secondPage?.collabVersion).toBeGreaterThan(firstPage?.collabVersion ?? Infinity);
    expect(secondPage?.decisions.map(({ choice, reopenReason }) => [choice, reopenReason])).toEqual(
      [
        ['A', null],
        ['A', reason],
      ],
    );
    expect(reclosed.collab).toMatchObject({
      pageId: closed.collab.pageId,
      pageVersion: reopenVersion + 1,
      reopenDecisionId: gapDecision,
    });
    expect(reclosed.collab.pageVersion).toBeGreaterThan(closed.collab.pageVersion ?? Infinity);
    expect(reopenKeys(reclosed)).toEqual([`reopen:${gapDecision}:${String(reopenVersion)}`]);
    expect(
      reclosed.log
        .filter((entry) => entry.effect === 'decide' && entry.refId === gapDecision)
        .map((entry) => entry.effectKey),
    ).toEqual([
      `decide:${gapDecision}:${String(decisionOf(closed, gapDecision).decidedVersion)}`,
      `decide:${gapDecision}:${String(reopenVersion)}`,
    ]);
  });

  it('keeps active_key NULL through close and reopen, so a newer breakout on the same work item never clashes', async () => {
    const h = setup();
    const closed = await h.close();
    expect(closed.collab.activeKey).toBeNull();

    const newer = await h.open();
    expect(newer).toMatchObject({ ok: true, collabId: 'c2', phase: 'briefing' });
    const activeKey = (await h.stateOf('c2')).collab.activeKey;
    expect(activeKey).not.toBeNull();

    expect(await h.reopen(asB, stanceDecision)).toMatchObject({ ok: true, phase: 'escalated' });
    expect((await h.stateOf()).collab.activeKey).toBeNull();
    expect(await h.open()).toMatchObject({ ok: true, collabId: 'c2' });

    expect(await h.decide(asA, stanceDecision, 'A')).toMatchObject({ ok: true });
    await h.queue.drain(h.worker);
    const reclosed = await h.stateOf();
    expectClosedHasDecisionAndPage(reclosed);
    expect(reclosed.collab.activeKey).toBeNull();
    expect((await h.stateOf('c2')).collab).toMatchObject({ activeKey, phase: 'briefing' });
    expect(await h.memory.findCollabs({ activeKey: activeKey ?? '' })).toEqual([
      expect.objectContaining({ id: 'c2' }),
    ]);
  });
});
