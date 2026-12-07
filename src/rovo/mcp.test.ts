import { describe, expect, it } from 'vitest';
import { visibleSet } from '../domain';
import type { CollabState, LensReads } from '../domain';
import type { EngineApi } from '../engine';
import { createLogger } from '../log';
import { FakeEngine } from '../testing';
import { createMcpActions } from './index';
import type { McpVisibleViewPayload } from './index';

const overrideEngine = (base: FakeEngine, overrides: Partial<EngineApi>): EngineApi =>
  Object.assign(Object.create(base) as FakeEngine, overrides);

const stubReads: LensReads = {
  readForOpen: () => Promise.reject(new Error('not expected')),
  readForAccept: () => Promise.reject(new Error('not expected')),
  readForApprove: () => Promise.reject(new Error('not expected')),
};

const mcpContext = (accountId: string, siteUrl?: string) => ({
  principal: { accountId },
  ...(siteUrl === undefined ? {} : { siteUrl }),
});

const fixtureSealingState = (): CollabState => ({
  collab: {
    id: 'c-mcp-1',
    workItemKey: 'KAN-42',
    activeKey: 'KAN-42:acc-1:acc-2',
    kind: 'real',
    replayed: false,
    scenarioId: null,
    assignee: null,
    initiatorSeat: 'A',
    phase: 'sealing',
    version: 3,
    echo: false,
    revealedAt: null,
    closedAt: null,
    pageId: null,
    pageVersion: null,
    reopenDecisionId: null,
    reopenReason: null,
    createdAt: '2026-12-08T00:00:00.000Z',
  },
  seats: [
    {
      collabId: 'c-mcp-1',
      seat: 'A',
      kind: 'account',
      persona: null,
      accountId: 'acc-1',
      displayName: 'Ana',
      domain: 'product',
      cardStatus: 'present',
    },
    {
      collabId: 'c-mcp-1',
      seat: 'B',
      kind: 'mcp',
      persona: null,
      accountId: 'acc-2',
      displayName: 'Ben',
      domain: 'backend',
      cardStatus: 'missing',
    },
  ],
  evidence: [
    {
      collabId: 'c-mcp-1',
      seat: 'A',
      objectId: 'jira:KAN-42',
      seedKey: null,
      kind: 'work_item',
      title: 'Migrate billing queue',
      excerpt: 'Decide cutover window.',
      sourceUrl: 'https://bb-jim-dev.atlassian.net/browse/KAN-42',
      linkedToWorkItem: true,
      restricted: false,
      parentWorkItemKey: null,
      readers: { A: true, B: true },
      fetchedAt: '2026-12-08T00:00:00.000Z',
    },
    {
      collabId: 'c-mcp-1',
      seat: 'A',
      objectId: 'confluence:100',
      seedKey: null,
      kind: 'page',
      title: 'Shared rollout plan',
      excerpt: 'Blue-green cutover checklist.',
      sourceUrl: 'https://bb-jim-dev.atlassian.net/wiki/pages/100',
      linkedToWorkItem: true,
      restricted: false,
      parentWorkItemKey: null,
      readers: { A: true, B: true },
      fetchedAt: '2026-12-08T00:00:00.000Z',
    },
    {
      collabId: 'c-mcp-1',
      seat: 'A',
      objectId: 'confluence:101',
      seedKey: null,
      kind: 'page',
      title: 'Ana private memo',
      excerpt: 'TOP-SECRET-ANA-ONLY',
      sourceUrl: 'https://bb-jim-dev.atlassian.net/wiki/pages/101',
      linkedToWorkItem: false,
      restricted: false,
      parentWorkItemKey: null,
      readers: { A: true, B: false },
      fetchedAt: '2026-12-08T00:00:00.000Z',
    },
    {
      collabId: 'c-mcp-1',
      seat: 'B',
      objectId: 'confluence:201',
      seedKey: null,
      kind: 'page',
      title: 'Ben pager rota notes',
      excerpt: 'Load spike expected Tuesday.',
      sourceUrl: 'https://bb-jim-dev.atlassian.net/wiki/pages/201',
      linkedToWorkItem: false,
      restricted: false,
      parentWorkItemKey: null,
      readers: { A: false, B: true },
      fetchedAt: '2026-12-08T00:00:00.000Z',
    },
  ],
  briefItems: [
    {
      collabId: 'c-mcp-1',
      objectId: 'confluence:100',
      status: 'approved',
    },
  ],
  turns: [],
  positions: [],
  reviews: [],
  gaps: [],
  asks: [],
  holds: [],
  decisions: [],
  log: [],
});

describe('createMcpActions', () => {
  it('opens and accepts real MCP breakouts using only Forge context accountId and rejecting demo personas', async () => {
    const openCalls: unknown[] = [];
    const acceptCalls: unknown[] = [];
    const engine = overrideEngine(new FakeEngine(), {
      openCollab: (input) => {
        openCalls.push({
          workItemKey: input.workItemKey,
          actor: input.actor,
          other: input.other,
          mcp: input.mcp,
          read: input.readLenses,
        });
        return Promise.resolve({ ok: true, collabId: 'c-mcp-1', phase: 'invited', version: 1 });
      },
      acceptInvite: (input) => {
        acceptCalls.push({
          collabId: input.collabId,
          actor: input.actor,
          mcp: input.mcp,
          read: input.readLenses,
        });
        return Promise.resolve({ ok: true, collabId: 'c-mcp-1', phase: 'briefing', version: 2 });
      },
    });
    const mcp = createMcpActions(engine, {
      lensReads: stubReads,
      logger: createLogger(() => undefined),
    });

    const badDemo = await mcp.openMcpBreakout(
      { workItemKey: 'KAN-42', invitee: 'Sam' },
      mcpContext('acc-1'),
    );
    expect(badDemo.ok).toBe(false);
    expect(badDemo.data).toMatchObject({ code: 'invalid-input', field: 'invitee' });

    const badKey = await mcp.openMcpBreakout(
      { workItemKey: 'not valid', invitee: 'acc-2' },
      mcpContext('acc-1'),
    );
    expect(badKey.ok).toBe(false);
    expect(badKey.data).toMatchObject({ code: 'invalid-input', field: 'workItemKey' });

    const opened = await mcp.openMcpBreakout(
      { workItemKey: ' kan-42 ', invitee: 'acc-2', accountId: 'spoofed', actAs: 'B' },
      mcpContext('acc-1', 'https://bb-jim-dev.atlassian.net'),
    );
    expect(opened.ok).toBe(true);
    expect(opened.data).toMatchObject({
      collabId: 'c-mcp-1',
      workItemKey: 'KAN-42',
      seat: 'A',
      seatKind: 'mcp',
      panelUrl: 'https://bb-jim-dev.atlassian.net/browse/KAN-42',
    });

    const accepted = await mcp.acceptMcpInvite(
      { collabId: ' c-mcp-1 ', accountId: 'spoofed', actAs: 'A' },
      mcpContext('acc-2'),
    );
    expect(accepted.ok).toBe(true);
    expect(accepted.data).toMatchObject({
      collabId: 'c-mcp-1',
      phase: 'briefing',
      seat: 'B',
      seatKind: 'mcp',
    });

    expect(openCalls).toEqual([
      {
        workItemKey: 'KAN-42',
        actor: { accountId: 'acc-1', actAs: null },
        other: { kind: 'account', accountId: 'acc-2' },
        mcp: true,
        read: stubReads.readForOpen,
      },
    ]);
    expect(acceptCalls).toEqual([
      {
        collabId: 'c-mcp-1',
        actor: { accountId: 'acc-2', actAs: null },
        mcp: true,
        read: stubReads.readForAccept,
      },
    ]);
    await expect(mcp.acceptMcpInvite({ collabId: 'c-mcp-1' }, {})).rejects.toThrow(
      'signed-in account',
    );
  });

  it('serializes only the caller seat VisibleView and never leaks peer-only objects or excerpt text to logs', async () => {
    const built = visibleSet(fixtureSealingState(), { kind: 'position', seat: 'B' });
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const logs: string[] = [];
    const seenActors: unknown[] = [];
    const engine = overrideEngine(new FakeEngine(), {
      getSeatVisibleView: (input) => {
        seenActors.push(input.actor);
        if (input.actor.accountId !== 'acc-2') {
          return Promise.resolve({
            ok: false,
            error: {
              code: 'not-allowed',
              message: 'Only the MCP seat owner may read this view.',
              retryAt: null,
            },
          });
        }
        return Promise.resolve({ ok: true, value: built.view });
      },
    });
    const mcp = createMcpActions(engine, {
      lensReads: stubReads,
      logger: createLogger((_level, line) => logs.push(line)),
    });

    const denied = await mcp.getSeatVisibleView(
      { collabId: 'c-mcp-1', actAs: 'B' },
      mcpContext('acc-9'),
    );
    expect(denied.ok).toBe(false);
    expect(denied.data).toMatchObject({ code: 'not-allowed', collabId: 'c-mcp-1' });

    const allowed = await mcp.getSeatVisibleView(
      { collabId: 'c-mcp-1', actAs: 'A' },
      mcpContext('acc-2'),
    );
    expect(allowed.ok).toBe(true);
    const data = allowed.data as McpVisibleViewPayload;
    expect(data.seat).toBe('B');
    expect(data.allowedObjectIds).toEqual(['jira:KAN-42', 'confluence:100', 'confluence:201']);
    expect(JSON.stringify(data)).not.toContain('TOP-SECRET-ANA-ONLY');
    expect(JSON.stringify(data)).not.toContain('confluence:101');
    expect(logs.join('\n')).not.toContain('Load spike expected Tuesday');
    expect(seenActors).toEqual([
      { accountId: 'acc-9', actAs: null },
      { accountId: 'acc-2', actAs: null },
    ]);
  });

  it('validates reply shapes, propagates citation errors without echoing text, and marks conflict as alreadySealed', async () => {
    const received: unknown[] = [];
    const logs: string[] = [];
    let mode: 'invalid' | 'ok' | 'conflict' = 'invalid';

    const engine = overrideEngine(new FakeEngine(), {
      submitPosition: (input) => {
        received.push({ actor: input.actor, reply: input.reply });
        if (mode === 'invalid') {
          return Promise.resolve({
            ok: false,
            error: {
              code: 'invalid-input',
              message: 'claims[0].citations[0] cites an object outside your evidence',
              retryAt: null,
            },
          });
        }
        if (mode === 'conflict') {
          return Promise.resolve({
            ok: false,
            error: {
              code: 'conflict',
              message: 'Position is already sealed.',
              retryAt: null,
            },
          });
        }
        return Promise.resolve({ ok: true, collabId: 'c-mcp-1', phase: 'reviewing', version: 4 });
      },
    });
    const mcp = createMcpActions(engine, {
      lensReads: stubReads,
      logger: createLogger((_level, line) => logs.push(line)),
    });

    const malformed = await mcp.submitSeatPosition(
      { collabId: 'c-mcp-1', reply: '{SECRET-PRIVATE-CODE' },
      mcpContext('acc-2'),
    );
    expect(malformed.ok).toBe(false);
    expect(malformed.data).toMatchObject({ code: 'invalid-input', field: 'reply' });
    expect(JSON.stringify(malformed)).not.toContain('SECRET-PRIVATE-CODE');

    const badCitation = await mcp.submitSeatPosition(
      {
        collabId: 'c-mcp-1',
        reply: JSON.stringify({
          stance: 'SECRET-STANCE-TEXT',
          claims: [{ text: 'claim', citations: ['confluence:101'] }],
        }),
      },
      mcpContext('acc-2'),
    );
    expect(badCitation.ok).toBe(false);
    expect(badCitation.data).toMatchObject({
      code: 'invalid-input',
      alreadySealed: false,
      collabId: 'c-mcp-1',
    });
    expect(badCitation.message).toContain('claims[0].citations[0]');
    expect(JSON.stringify(badCitation)).not.toContain('SECRET-STANCE-TEXT');

    mode = 'ok';
    const sealed = await mcp.submitSeatPosition(
      {
        collabId: 'c-mcp-1',
        stance: 'Wait until Wednesday',
        claims: JSON.stringify([
          { text: 'Load spike expected Tuesday.', citations: ['confluence:201'] },
        ]),
        actAs: 'A',
      },
      mcpContext('acc-2'),
    );
    expect(sealed.ok).toBe(true);
    expect(sealed.data).toMatchObject({
      collabId: 'c-mcp-1',
      phase: 'reviewing',
      version: 4,
      revealed: true,
      alreadySealed: false,
    });

    mode = 'conflict';
    const duplicate = await mcp.submitSeatPosition(
      {
        collabId: 'c-mcp-1',
        reply: { stance: 'Wait until Wednesday', claims: [] },
      },
      mcpContext('acc-2'),
    );
    expect(duplicate.ok).toBe(false);
    expect(duplicate.message).toContain('treat this conflict as already sealed');
    expect(duplicate.data).toMatchObject({
      code: 'conflict',
      alreadySealed: true,
      collabId: 'c-mcp-1',
    });

    expect(received).toHaveLength(3);
    expect(logs.join('\n')).not.toContain('SECRET-STANCE-TEXT');
    expect(logs.join('\n')).not.toContain('Wait until Wednesday');
  });
});
