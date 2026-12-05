import { describe, expect, it } from 'vitest';
import type { AccountId, Collab, Decision, Seat, SeatId, SiteUsage, Turn } from '../domain';
import { FaultyStore, InjectedCrash } from './faulty-store';
import { FixedClock } from './fakes';
import { InlineQueue } from './inline-queue';
import { InMemoryStore } from './memory-store';

const collab: Collab = {
  id: 'c1',
  workItemKey: 'KAN-1',
  activeKey: 'KAN-1:alex:sam',
  kind: 'demo',
  replayed: false,
  scenarioId: 'settings-sync',
  assignee: null,
  initiatorSeat: 'A',
  phase: 'sealing',
  version: 2,
  echo: false,
  revealedAt: null,
  closedAt: null,
  pageId: null,
  pageVersion: null,
  reopenDecisionId: null,
  reopenReason: null,
  createdAt: '2026-12-05T09:00:00.000Z',
};

const turn: Turn = {
  id: 'c1:position:A',
  collabId: 'c1',
  seat: 'A',
  kind: 'position',
  status: 'running',
  attempts: 1,
  leaseUntil: '2026-12-05T09:15:00.000Z',
  leaseToken: 'lease-1',
  route: null,
  tokensIn: 0,
  tokensOut: 0,
  objectIds: [],
  errorCode: null,
  waitingSince: null,
};

const decision: Decision = {
  id: 'c1:decision:stance',
  collabId: 'c1',
  title: 'Ship settings sync this release?',
  owner: { seat: 'A' },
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
};

const record = (store: InMemoryStore): Promise<number> =>
  store.update(
    'collab',
    { id: 'c1', phase: 'reviewing', noOpenDecision: true },
    { phase: 'recording', version: { add: 1 } },
  );

const reveal = (store: FaultyStore | InMemoryStore): Promise<number> =>
  store.update(
    'collab',
    { id: 'c1', phase: 'sealing' },
    { phase: 'reviewing', revealedAt: '2026-12-05T09:06:00.000Z', version: { add: 1 } },
  );

describe('InMemoryStore', () => {
  it('skips a repeated insert and a second collab with the same active key', async () => {
    const store = new InMemoryStore();
    expect(await store.insert('collab', [collab])).toBe(1);
    expect(await store.insert('collab', [collab, { ...collab, id: 'c2' }])).toBe(0);
    expect(await store.insert('collab', [{ ...collab, id: 'c3', activeKey: null }])).toBe(1);
  });

  it('lets two parallel conditional updates change the row once', async () => {
    const store = new InMemoryStore();
    await store.insert('collab', [collab]);
    const changed = await Promise.all([reveal(store), reveal(store)]);
    expect(changed.sort()).toEqual([0, 1]);
    expect(store.rows('collab', { id: 'c1' })[0]).toMatchObject({ phase: 'reviewing', version: 3 });
  });

  it('fails an update that would give two rows one unique key, as Forge SQL does, and changes nothing', async () => {
    const store = new InMemoryStore();
    const usage = (day: string): SiteUsage => ({
      day,
      collabsStarted: 1,
      tokensIn: 0,
      tokensOut: 0,
      byRoute: {},
    });
    await store.insert('site_usage', [usage('2026-12-05'), usage('2026-12-06')]);
    await expect(
      store.update('site_usage', {}, { day: '2026-12-05', collabsStarted: { add: 1 } }),
    ).rejects.toMatchObject({
      code: 'SQL_EXECUTION_ERROR',
      message: "Duplicate entry '2026-12-05' for key 'site_usage.day'",
    });
    expect(store.rows('site_usage')).toEqual([usage('2026-12-05'), usage('2026-12-06')]);
  });

  it('counts only the rows whose values an update changed, as affected rows do', async () => {
    const store = new InMemoryStore();
    await store.insert('collab', [collab, { ...collab, id: 'c2', activeKey: null }]);
    expect(await store.update('collab', { phase: 'sealing' }, { phase: 'sealing' })).toBe(0);
    expect(await store.update('collab', { id: 'c2' }, { phase: 'reviewing' })).toBe(1);
    expect(await store.update('collab', {}, { phase: 'reviewing' })).toBe(1);
  });

  it('rejects a decision batch with a row of another collab and inserts none of it', async () => {
    const store = new InMemoryStore();
    await store.insert('collab', [
      { ...collab, phase: 'reviewing' },
      { ...collab, id: 'c2', activeKey: null, phase: 'closed' },
    ]);
    const other = { ...decision, id: 'c2:decision:stance', collabId: 'c2' };
    await expect(store.insertDecisionsWhileReviewing('c1', [decision, other])).rejects.toThrow(
      'c2',
    );
    expect(store.rows('decision')).toEqual([]);
    expect(await store.insertDecisionsWhileReviewing('c1', [decision])).toBe(1);
  });

  it('moves a collab with no decision under a no-open-decision guard', async () => {
    const store = new InMemoryStore();
    await store.insert('collab', [{ ...collab, phase: 'reviewing' }]);
    expect(await record(store)).toBe(1);
    expect(store.rows('collab', { id: 'c1' })[0]).toMatchObject({ phase: 'recording', version: 3 });
  });

  it('holds a collab under a no-open-decision guard until every decision is decided', async () => {
    const store = new InMemoryStore();
    await store.insert('collab', [{ ...collab, phase: 'reviewing' }]);
    await store.insert('decision', [decision]);
    expect(await record(store)).toBe(0);
    await store.update('decision', { id: decision.id }, { status: 'reopened' });
    expect(await record(store)).toBe(0);
    await store.update('decision', { id: decision.id }, { status: 'decided', choice: 'A' });
    expect(await record(store)).toBe(1);
  });

  it('fails no turn under a no-stored-result guard once its own result is stored', async () => {
    const store = new InMemoryStore();
    const review: Turn = { ...turn, id: 'c1:review:A', kind: 'review' };
    await store.insert('turn', [turn, review]);
    const fail = (id: string): Promise<number> =>
      store.update('turn', { id, status: 'running', noStoredResult: true }, { status: 'failed' });
    await store.insert('position', [
      {
        collabId: 'c1',
        seat: 'A',
        stance: 'Ship it',
        claims: [],
        sealedAt: '2026-12-05T09:05:00.000Z',
        turnId: turn.id,
      },
    ]);
    expect(await fail(turn.id)).toBe(0);
    expect(store.rows('turn', { id: turn.id })[0]?.status).toBe('running');
    expect(await fail(review.id)).toBe(1);
  });

  it('repairs a turn under a has-stored-result guard only once its own result is stored', async () => {
    const store = new InMemoryStore();
    const failed: Turn = { ...turn, status: 'failed' };
    const review: Turn = { ...failed, id: 'c1:review:A', kind: 'review' };
    await store.insert('turn', [failed, review]);
    const repair = (id: string): Promise<number> =>
      store.update('turn', { id, status: 'failed', hasStoredResult: true }, { status: 'done' });
    expect(await repair(failed.id)).toBe(0);
    await store.insert('position', [
      {
        collabId: 'c1',
        seat: 'A',
        stance: 'Ship it',
        claims: [],
        sealedAt: '2026-12-05T09:05:00.000Z',
        turnId: failed.id,
      },
    ]);
    expect(await repair(review.id)).toBe(0);
    expect(await repair(failed.id)).toBe(1);
    expect(store.rows('turn', { id: failed.id })[0]?.status).toBe('done');
  });

  it('finds a decision routed to an assignee who holds no seat by its owner, not as a participant', async () => {
    const store = new InMemoryStore();
    const real: Collab = {
      ...collab,
      kind: 'real',
      scenarioId: null,
      assignee: { accountId: 'assignee-1', displayName: 'Jordan' },
    };
    const seat = (id: SeatId, accountId: AccountId): Seat => ({
      collabId: 'c1',
      seat: id,
      kind: 'account',
      persona: null,
      accountId,
      displayName: accountId,
      domain: null,
      cardStatus: 'present',
    });
    await store.insert('collab', [real]);
    await store.insert('seat', [seat('A', 'initiator-1'), seat('B', 'invitee-1')]);
    await store.insert('decision', [{ ...decision, owner: { accountId: 'assignee-1' } }]);
    expect(await store.findCollabs({ participant: 'assignee-1' })).toEqual([]);
    expect(await store.findCollabs({ decisionOwner: 'assignee-1' })).toEqual([real]);
    expect(await store.findCollabs({ decisionOwner: 'initiator-1' })).toEqual([]);
  });

  it('expires leases so a fenced claim can take the turn over', async () => {
    const store = new InMemoryStore();
    await store.insert('turn', [turn]);
    const claim = (): Promise<number> =>
      store.update(
        'turn',
        {
          id: turn.id,
          attempts: { lt: 2 },
          or: [
            { status: 'queued' },
            { status: 'running', leaseUntil: { lt: '2026-12-05T09:10:00.000Z' } },
          ],
        },
        { leaseToken: 'lease-2', attempts: { add: 1 } },
      );
    expect(await claim()).toBe(0);
    expect(store.expireLeases()).toBe(1);
    expect(await claim()).toBe(1);
  });

  it('appends one log entry per effect key', async () => {
    const store = new InMemoryStore();
    const entry = {
      collabId: 'c1',
      at: '2026-12-05T09:06:00.000Z',
      actor: 'app',
      effect: 'reveal',
      objectIds: [],
      refId: null,
      effectKey: 'reveal',
    } as const;
    expect(await store.appendLog(entry)).toBe(true);
    expect(await store.appendLog(entry)).toBe(false);
  });
});

describe('FaultyStore', () => {
  it('crashes before a statement without running it', async () => {
    const store = new FaultyStore(new InMemoryStore());
    store.crashAt({ statement: 1, when: 'before' });
    await expect(store.insert('collab', [collab])).rejects.toBeInstanceOf(InjectedCrash);
    expect(store.inner.rows('collab')).toHaveLength(0);
  });

  it('crashes after a statement has run, then lets the redelivery through', async () => {
    const store = new FaultyStore(new InMemoryStore());
    await store.insert('collab', [collab]);
    store.crashAt({ statement: 2, when: 'after' });
    await expect(reveal(store)).rejects.toBeInstanceOf(InjectedCrash);
    expect(await reveal(store)).toBe(0);
    expect(store.inner.rows('collab')[0]).toMatchObject({ phase: 'reviewing', version: 3 });
    expect(store.statements).toBe(3);
  });

  it.each([
    [1, ['rejected', 'fulfilled']],
    [2, ['fulfilled', 'rejected']],
  ] as const)(
    'crashes after statement %i of two overlapping loads, and after that one only',
    async (statement, outcomes) => {
      const store = new FaultyStore(new InMemoryStore());
      store.crashAt({ statement, when: 'after' });
      const settled = await Promise.allSettled([store.load('c1'), store.load('c1')]);
      expect(settled.map((result) => result.status)).toEqual(outcomes);
    },
  );
});

describe('InlineQueue', () => {
  it('drops pushes when told to', async () => {
    const queue = new InlineQueue();
    queue.dropNextPushes(1);
    await queue.push([
      { collabId: 'c1', turnId: 't1' },
      { collabId: 'c1', turnId: 't2' },
    ]);
    expect(queue.dropped.map((event) => event.turnId)).toEqual(['t1']);
    expect(queue.waiting.map((event) => event.turnId)).toEqual(['t2']);
  });

  it('redelivers an event whose consumer crashed or asked for a retry', async () => {
    const queue = new InlineQueue(new FixedClock());
    await queue.push([{ collabId: 'c1', turnId: 't1' }]);
    let calls = 0;
    const report = await queue.drain(() => {
      calls += 1;
      if (calls === 1) return Promise.reject(new InjectedCrash(1));
      if (calls === 2) return Promise.resolve({ status: 'retry', afterSeconds: 5 });
      return Promise.resolve({ status: 'done' });
    });
    expect(report).toEqual({ deliveries: 3, crashed: 1, retried: 1 });
    expect(queue.waiting).toHaveLength(0);
  });

  it('holds a retried event for its delay, so a retry after a 60-second reset takes two calls', async () => {
    const clock = new FixedClock();
    const resetAt = clock.now().getTime() + 60_000;
    const queue = new InlineQueue(clock);
    await queue.push([{ collabId: 'c1', turnId: 't1' }]);
    let calls = 0;
    const report = await queue.drain(
      () => {
        calls += 1;
        return Promise.resolve(
          clock.now().getTime() < resetAt
            ? { status: 'retry', afterSeconds: 60 }
            : { status: 'done' },
        );
      },
      { maxDeliveries: 5 },
    );
    expect(calls).toBe(2);
    expect(report).toEqual({ deliveries: 2, crashed: 0, retried: 1 });
    expect(clock.now().getTime()).toBe(resetAt);
  });

  it('delivers copies of one event at the same time', async () => {
    const queue = new InlineQueue();
    await queue.push([{ collabId: 'c1', turnId: 't1' }]);
    let running = 0;
    let most = 0;
    await queue.drain(
      async () => {
        running += 1;
        most = Math.max(most, running);
        await Promise.resolve();
        running -= 1;
        return { status: 'done' };
      },
      { copies: 2, concurrent: true },
    );
    expect(most).toBe(2);
  });
});
