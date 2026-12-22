import { describe, expect, it } from 'vitest';
import type { AccountId, Collab, CollabId, CollabState, Decision, Phase, Seat } from '../domain';
import { createLogger } from '../log';
import {
  FixedClock,
  InMemoryStore,
  RecordingNotifier,
  RecordingPublisher,
  ScriptedModel,
} from '../testing';
import type { CollabFilter, Ports } from './ports';
import { createEngine } from './ports';
import { loadsAtOnce } from './views';

class LoadCountingStore extends InMemoryStore {
  readonly loaded: CollabId[] = [];
  readonly searches: CollabFilter[] = [];
  private inFlight = 0;
  maxInFlight = 0;
  seatReads = 0;

  override findCollabs(filter: CollabFilter): Promise<readonly Collab[]> {
    this.searches.push(filter);
    return super.findCollabs(filter);
  }

  override findSeats(collabIds: readonly CollabId[]): Promise<readonly Seat[]> {
    this.seatReads += 1;
    return super.findSeats(collabIds);
  }

  override async load(collabId: CollabId): Promise<CollabState | null> {
    this.loaded.push(collabId);
    this.inFlight += 1;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    await new Promise((resolve) => setTimeout(resolve, 0));
    this.inFlight -= 1;
    return super.load(collabId);
  }
}

const viewer: AccountId = 'acc-1';

const collabOf = (id: CollabId, workItemKey: string, phase: Phase, minute: number): Collab => ({
  id,
  workItemKey,
  activeKey: `${workItemKey}:${id}`,
  kind: 'real',
  replayed: false,
  scenarioId: null,
  assignee: null,
  initiatorSeat: 'A',
  phase,
  version: 1,
  echo: false,
  revealedAt: phase === 'escalated' ? '2026-12-05T09:30:00.000Z' : null,
  closedAt: null,
  pageId: null,
  pageVersion: null,
  reopenDecisionId: null,
  reopenReason: null,
  createdAt: `2026-12-05T09:${String(minute).padStart(2, '0')}:00.000Z`,
});

const seatOf = (collabId: CollabId, seat: 'A' | 'B', accountId: AccountId): Seat => ({
  collabId,
  seat,
  kind: 'account',
  persona: null,
  accountId,
  displayName: accountId,
  domain: null,
  cardStatus: 'present',
});

const decisionOf = (collabId: CollabId, owner: Decision['owner']): Decision => ({
  id: `${collabId}:decision:stance`,
  collabId,
  title: 'Ship it?',
  owner,
  gapIds: [],
  positions: { A: 'Ship it', B: 'Hold it' },
  status: 'open',
  choice: null,
  ownText: null,
  reassignedFrom: null,
  decidedBy: null,
  decidedAt: null,
  decidedVersion: null,
  reopenReason: null,
});

const setup = async () => {
  const store = new LoadCountingStore();
  const ports: Ports = {
    store,
    queue: { push: () => Promise.resolve() },
    notifier: new RecordingNotifier(),
    clock: new FixedClock('2026-12-05T10:00:00.000Z'),
    model: new ScriptedModel([]),
    publisher: new RecordingPublisher(),
  };
  const engine = createEngine(ports, {}, { logger: createLogger(() => undefined) });
  const elsewhere = Array.from({ length: 20 }, (_, index) =>
    collabOf(`other-${String(index)}`, 'KAN-2', index % 2 === 0 ? 'escalated' : 'closed', index),
  );
  const here = [
    collabOf('here-owned', 'KAN-1', 'escalated', 40),
    collabOf('here-seat', 'KAN-1', 'sealing', 30),
    collabOf('here-both', 'KAN-1', 'escalated', 35),
    collabOf('here-stranger', 'KAN-1', 'sealing', 45),
  ];
  await store.insert('collab', [...elsewhere, ...here]);
  await store.insert('seat', [
    ...elsewhere.flatMap((collab) => [
      seatOf(collab.id, 'A', viewer),
      seatOf(collab.id, 'B', 'acc-2'),
    ]),
    seatOf('here-seat', 'A', viewer),
    seatOf('here-seat', 'B', 'acc-2'),
    seatOf('here-both', 'A', viewer),
    seatOf('here-both', 'B', 'acc-2'),
    seatOf('here-owned', 'A', 'acc-2'),
    seatOf('here-owned', 'B', 'acc-3'),
    seatOf('here-stranger', 'A', 'acc-2'),
    seatOf('here-stranger', 'B', 'acc-3'),
  ]);
  await store.insert('decision', [
    ...elsewhere
      .filter((collab) => collab.phase === 'escalated')
      .map((collab) => decisionOf(collab.id, { seat: 'A' })),
    decisionOf('here-owned', { accountId: viewer }),
    decisionOf('here-both', { accountId: viewer }),
  ]);
  return { store, engine };
};

describe('panel reads', () => {
  it('lists the breakouts on the work item that the account sits in or owns a decision in, oldest first, without loading any', async () => {
    const { store, engine } = await setup();
    const view = await engine.panel({
      workItemKey: 'KAN-1',
      collabId: null,
      actor: { accountId: viewer, actAs: null },
    });
    expect(view.breakouts.map((breakout) => breakout.collabId)).toEqual([
      'here-seat',
      'here-both',
      'here-owned',
    ]);
    expect(view.breakouts.map((breakout) => breakout.seatNames)).toEqual([
      { A: viewer, B: 'acc-2' },
      { A: viewer, B: 'acc-2' },
      { A: 'acc-2', B: 'acc-3' },
    ]);
    expect(store.loaded).toEqual([]);
    expect(store.seatReads).toBe(1);
    expect(store.searches).toEqual([{ viewer, workItemKey: 'KAN-1' }]);
  });

  it.each(['here-stranger', 'other-0', 'missing'])(
    'skips loading %s outside the visible list',
    async (collabId) => {
      const { store, engine } = await setup();
      const view = await engine.panel({
        workItemKey: 'KAN-1',
        collabId,
        actor: { accountId: viewer, actAs: null },
      });
      expect(view.phase).toBe('none');
      expect(view.breakouts).toHaveLength(3);
      expect(store.loaded).toEqual([]);
    },
  );

  it('keeps the panel chronological and the waiting list seat-first even when an owned decision is older', async () => {
    const { store, engine } = await setup();
    await store.insert('collab', [collabOf('earlier', 'KAN-1', 'escalated', 5)]);
    await store.insert('decision', [decisionOf('earlier', { accountId: viewer })]);
    const view = await engine.panel({
      workItemKey: 'KAN-1',
      collabId: null,
      actor: { accountId: viewer, actAs: null },
    });
    expect(view.breakouts.map(({ collabId }) => collabId)).toEqual([
      'earlier',
      'here-seat',
      'here-both',
      'here-owned',
    ]);
    const waiting = await engine.waitingDecisions({ accountId: viewer });
    expect(waiting.slice(-3).map(({ collabId }) => collabId)).toEqual([
      'here-both',
      'earlier',
      'here-owned',
    ]);
  });

  it('loads only the breakout the viewer opened', async () => {
    const { store, engine } = await setup();
    const view = await engine.panel({
      workItemKey: 'KAN-1',
      collabId: 'here-owned',
      actor: { accountId: viewer, actAs: null },
    });
    expect(view.phase).toBe('escalated');
    expect(view.breakouts).toHaveLength(3);
    expect([...new Set(store.loaded)]).toEqual(['here-owned']);
  });

  it('lists the phase of the work item’s breakouts the account sits in without loading any', async () => {
    const { store, engine } = await setup();
    const phases = await engine.phase({ workItemKey: 'KAN-1', accountId: viewer });
    expect(phases.map(({ collabId, phase }) => [collabId, phase])).toEqual([
      ['here-seat', 'sealing'],
      ['here-both', 'escalated'],
    ]);
    expect(phases.map(({ seatNames }) => seatNames)).toEqual([
      { A: viewer, B: 'acc-2' },
      { A: viewer, B: 'acc-2' },
    ]);
    expect(store.loaded).toEqual([]);
    expect(store.seatReads).toBe(1);
  });

  it('loads only escalated breakouts for the waiting decisions, a few at a time', async () => {
    const { store, engine } = await setup();
    const waiting = await engine.waitingDecisions({ accountId: viewer });
    expect(waiting.map(({ collabId }) => collabId)).toEqual([
      ...Array.from({ length: 10 }, (_, index) => `other-${String(index * 2)}`),
      'here-both',
      'here-owned',
    ]);
    expect(store.loaded).toHaveLength(12);
    expect(store.searches).toEqual([{ viewer, phases: ['escalated'] }]);
    expect(store.maxInFlight).toBe(loadsAtOnce);
  });
});
