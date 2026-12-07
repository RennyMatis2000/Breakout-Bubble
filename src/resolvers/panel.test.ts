import { describe, expect, it } from 'vitest';
import type { LensReads, PanelView, RealtimeSubscription } from '../domain';
import type { EngineApi } from '../engine';
import { FakeEngine, scriptedAccounts, scriptedCollabs } from '../testing';
import { accountOf, createPanelHandlers, workItemOf } from './panel';

const issueContext = (accountId: string, key = 'KAN-1') => ({
  accountId,
  extension: { issue: { key } },
});

const stubReads = (): {
  readonly called: string[];
  readonly reads: LensReads;
} => {
  const called: string[] = [];
  return {
    called,
    reads: {
      readForOpen: () => {
        called.push('open');
        return Promise.reject(new Error('not expected'));
      },
      readForAccept: () => {
        called.push('accept');
        return Promise.reject(new Error('not expected'));
      },
      readForApprove: () => {
        called.push('approve');
        return Promise.reject(new Error('not expected'));
      },
    },
  };
};

const overrideEngine = (base: FakeEngine, overrides: Partial<EngineApi>): EngineApi =>
  Object.assign(Object.create(base) as FakeEngine, overrides);

describe('createPanelHandlers', () => {
  it('enforces signed-in account and work item strictly from Forge context', () => {
    expect(() => accountOf({})).toThrow('signed-in account');
    expect(() => accountOf({ accountId: '   ' })).toThrow('signed-in account');
    expect(accountOf({ accountId: ' acc-1 ' })).toBe('acc-1');

    expect(() => workItemOf({ accountId: 'acc-1' })).toThrow('work item');
    expect(() => workItemOf({ accountId: 'acc-1', extension: { issue: { key: '' } } })).toThrow(
      'work item',
    );
    expect(workItemOf(issueContext('acc-1', ' KAN-7 '))).toBe('KAN-7');
  });

  it('ignores spoofed account or workItemKey fields in resolver payloads', async () => {
    const calls: { workItemKey: string; accountId: string; actAs: string | null }[] = [];
    const base = new FakeEngine();
    const spyEngine = overrideEngine(base, {
      panel: (input) => {
        calls.push({
          workItemKey: input.workItemKey,
          accountId: input.actor.accountId,
          actAs: input.actor.actAs,
        });
        return base.panel(input);
      },
      openCollab: (input) => {
        calls.push({
          workItemKey: input.workItemKey,
          accountId: input.actor.accountId,
          actAs: input.actor.actAs,
        });
        return base.openCollab(input);
      },
    });

    const handlers = createPanelHandlers(spyEngine, { lensReads: stubReads().reads });
    const spoofed = {
      collabId: null,
      actAs: 'A' as const,
      accountId: 'spoofed-admin',
      workItemKey: 'OTHER-99',
    };
    await handlers.getPanel(spoofed, issueContext('real-user', 'KAN-1'));

    const spoofedOpen = {
      other: { kind: 'persona' as const, persona: 'sam' as const },
      accountId: 'spoofed-admin',
      workItemKey: 'OTHER-99',
      actAs: 'B',
    };
    await handlers.openCollab(spoofedOpen, issueContext('real-user', 'KAN-1'));

    expect(calls).toEqual([
      { workItemKey: 'KAN-1', accountId: 'real-user', actAs: 'A' },
      { workItemKey: 'KAN-1', accountId: 'real-user', actAs: null },
    ]);
  });

  it('forwards readForOpen, readForAccept and readForApprove to the engine commands', async () => {
    const { reads } = stubReads();
    const seenReads: unknown[] = [];
    const base = new FakeEngine();
    const engine = overrideEngine(base, {
      openCollab: (input) => {
        seenReads.push(input.readLenses);
        return Promise.resolve({ ok: true, collabId: 'c-1', phase: 'briefing', version: 1 });
      },
      acceptInvite: (input) => {
        seenReads.push(input.readLenses);
        return Promise.resolve({ ok: true, collabId: 'c-1', phase: 'briefing', version: 2 });
      },
      approveBrief: (input) => {
        seenReads.push(input.readLenses);
        return Promise.resolve({ ok: true, collabId: 'c-1', phase: 'sealing', version: 3 });
      },
    });

    const handlers = createPanelHandlers(engine, { lensReads: reads });
    const ctx = issueContext('acc-1', 'KAN-1');
    await handlers.openCollab({ other: { kind: 'persona', persona: 'sam' } }, ctx);
    await handlers.acceptInvite({ collabId: 'c-1', actAs: null }, ctx);
    await handlers.approveBrief(
      { collabId: 'c-1', actAs: 'A', removedObjectIds: ['confluence:1001'] },
      ctx,
    );

    expect(seenReads).toEqual([reads.readForOpen, reads.readForAccept, reads.readForApprove]);
  });

  it('mints a Realtime subscribe token only when the viewer can access the collab on the current work item', async () => {
    const issued: string[] = [];
    const fakeSub: RealtimeSubscription = {
      channel: 'breakout-bubble:collab:c-ok',
      token: 'sub-jwt',
      expiresAt: '2026-12-07T12:00:00.000Z',
    };
    const base = new FakeEngine();
    const engine = overrideEngine(base, {
      panel: async ({ workItemKey, collabId, actor }): Promise<PanelView> => {
        if (
          workItemKey === 'KAN-1' &&
          collabId === scriptedCollabs.invited &&
          (actor.accountId === scriptedAccounts.A || actor.accountId === scriptedAccounts.B)
        ) {
          return base.panel({ workItemKey, collabId, actor });
        }
        return base.panel({ workItemKey, collabId: null, actor });
      },
    });
    const handlers = createPanelHandlers(engine, {
      lensReads: stubReads().reads,
      subscribe: (collabId) => {
        issued.push(collabId);
        return Promise.resolve({ ok: true, value: fakeSub });
      },
    });

    const outsider = await handlers.getSubscription(
      { collabId: scriptedCollabs.invited, actAs: null },
      issueContext('account-outsider', 'KAN-1'),
    );
    expect(outsider.ok).toBe(false);
    if (!outsider.ok) expect(outsider.error.code).toBe('not-found');

    const wrongIssue = await handlers.getSubscription(
      { collabId: scriptedCollabs.invited, actAs: null },
      issueContext(scriptedAccounts.A, 'KAN-999'),
    );
    expect(wrongIssue.ok).toBe(false);
    if (!wrongIssue.ok) expect(wrongIssue.error.code).toBe('not-found');
    expect(issued).toEqual([]);

    const participant = await handlers.getSubscription(
      { collabId: scriptedCollabs.invited, actAs: null },
      issueContext(scriptedAccounts.B, 'KAN-1'),
    );
    expect(participant).toEqual({ ok: true, value: fakeSub });
    expect(issued).toEqual([scriptedCollabs.invited]);
  });

  it('rejects malformed payload ids, seats and invitees without calling the engine', async () => {
    const base = new FakeEngine();
    const handlers = createPanelHandlers(base, { lensReads: stubReads().reads });
    const ctx = issueContext('acc-1', 'KAN-1');

    const badOpen = await handlers.openCollab(
      { other: { kind: 'account', accountId: '   ' } },
      ctx,
    );
    expect(badOpen.ok).toBe(false);
    if (!badOpen.ok) expect(badOpen.error.code).toBe('invalid-input');

    const badSub = await handlers.getSubscription({ collabId: ' ', actAs: null }, ctx);
    expect(badSub.ok).toBe(false);
    if (!badSub.ok) expect(badSub.error.code).toBe('invalid-input');

    const badSeat = await handlers.retryTurn(
      { collabId: 'c-1', actAs: 'C' as unknown as 'A', turnId: 't-1' },
      ctx,
    );
    expect(badSeat.ok).toBe(false);
    if (!badSeat.ok) expect(badSeat.error.code).toBe('invalid-input');

    const badTurn = await handlers.getAgentView({ collabId: 'c-1', actAs: 'A', turnId: '' }, ctx);
    expect(badTurn.ok).toBe(false);
    if (!badTurn.ok) expect(badTurn.error.code).toBe('invalid-input');
  });

  it('gates getMeasuredComparison behind a signed-in context', () => {
    const handlers = createPanelHandlers(new FakeEngine(), { lensReads: stubReads().reads });
    expect(() => handlers.getMeasuredComparison({})).toThrow('signed-in account');
    expect(handlers.getMeasuredComparison(issueContext('acc-1'))).toHaveProperty('rows');
  });
});
