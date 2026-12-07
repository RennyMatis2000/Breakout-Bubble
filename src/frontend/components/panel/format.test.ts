import { describe, expect, it } from 'vitest';
import type { BreakoutSummary, SeenObjectView } from '../../../domain';
import { FakeEngine, scriptedAccounts, scriptedCollabs } from '../../../testing';
import {
  breakoutButtonLabel,
  briefSummaryLine,
  buildPhaseStages,
  cardStatusLine,
  decisionsSummaryLine,
  formatCommandError,
  mcpSealingNotice,
  mcpSeatStatusLine,
  parseRealtimeNotice,
  phaseAppearance,
  phaseGuidance,
  pickInitialCollabId,
  refreshDelayMs,
  resolveDemoSeat,
  sealedSummaryLine,
  seenObjectLine,
  shouldSubscribePhase,
  turnInputsButtonLabel,
  turnStatusLabel,
} from './format';

describe('panel formatters and state helpers', () => {
  it('formats exact status lines across every FakeEngine PanelView phase', async () => {
    const engine = new FakeEngine();

    const none = await engine.panel({
      workItemKey: 'KAN-1',
      collabId: null,
      actor: { accountId: scriptedAccounts.A, actAs: null },
    });
    expect(none.phase).toBe('none');
    expect(phaseAppearance(none.phase)).toBe('neutral');
    expect(phaseGuidance(none)).toBe('Start a breakout with Alex, Sam or a teammate.');

    const invitedA = await engine.panel({
      workItemKey: 'KAN-1',
      collabId: scriptedCollabs.invited,
      actor: { accountId: scriptedAccounts.A, actAs: null },
    });
    expect(invitedA.phase).toBe('invited');
    if (invitedA.phase === 'invited') {
      expect(invitedA.canAccept).toBe(false);
      expect(invitedA.canWithdraw).toBe(true);
      expect(phaseGuidance(invitedA)).toBe('Invited teammate is invited.');
      expect(resolveDemoSeat(invitedA, 'A')).toBeNull();
    }

    const invitedB = await engine.panel({
      workItemKey: 'KAN-1',
      collabId: scriptedCollabs.invited,
      actor: { accountId: scriptedAccounts.B, actAs: null },
    });
    if (invitedB.phase === 'invited') {
      expect(invitedB.canAccept).toBe(true);
      expect(invitedB.canDecline).toBe(true);
      expect(invitedB.canWithdraw).toBe(false);
    }

    const briefing = await engine.panel({
      workItemKey: 'KAN-1',
      collabId: scriptedCollabs.briefing,
      actor: { accountId: 'demo-user', actAs: 'A' },
    });
    expect(briefing.phase).toBe('briefing');
    if (briefing.phase === 'briefing') {
      expect(briefSummaryLine(briefing)).toBe('Brief: 4 items, 1 withheld.');
      expect(resolveDemoSeat(briefing, null)).toBe('A');
      expect(resolveDemoSeat(briefing, 'B')).toBe('B');
    }

    const sealing = await engine.panel({
      workItemKey: 'KAN-1',
      collabId: scriptedCollabs.sealing,
      actor: { accountId: 'demo-user', actAs: 'A' },
    });
    if (sealing.phase === 'sealing') {
      expect(sealedSummaryLine(sealing)).toMatch(
        /^Sealed: Alex (yes|not yet), Sam (yes|not yet)\.$/,
      );
    }

    const escalated = await engine.panel({
      workItemKey: 'KAN-1',
      collabId: scriptedCollabs.escalated,
      actor: { accountId: 'demo-user', actAs: 'A' },
    });
    if (escalated.phase === 'escalated') {
      expect(decisionsSummaryLine(escalated.decisions)).toBe('Decisions: 2, 1 open.');
      expect(cardStatusLine(escalated.seats.A.displayName, escalated.seats.A.cardStatus)).toBe(
        'Alex: agent card present.',
      );
      const posTurn = escalated.turns.find((t) => t.kind === 'position' && t.seat === 'A');
      expect(posTurn).toBeDefined();
      if (posTurn !== undefined) {
        expect(
          turnInputsButtonLabel(
            { A: escalated.seats.A.displayName, B: escalated.seats.B.displayName },
            posTurn,
          ),
        ).toBe('What Alex could see (position)');
      }
    }

    for (const key of ['declined', 'withdrawn', 'reviewing', 'recording', 'closed'] as const) {
      const view = await engine.panel({
        workItemKey: 'KAN-1',
        collabId: scriptedCollabs[key],
        actor: { accountId: scriptedAccounts.A, actAs: 'A' },
      });
      expect(view.phase).toBe(key);
      expect(phaseGuidance(view).length).toBeGreaterThan(0);
    }
  });

  it('formats all card statuses, seen objects, turn labels and breakout buttons cleanly', () => {
    expect(cardStatusLine('Alex', 'present')).toBe('Alex: agent card present.');
    expect(cardStatusLine('Alex', 'missing')).toBe('Alex: no agent card.');
    expect(cardStatusLine('Sam', 'no_confluence')).toBe(
      'Sam: no agent card, since Confluence is not connected.',
    );
    expect(cardStatusLine('Sam', null)).toBe('Sam: agent card not read yet.');

    const visibleCard: SeenObjectView = {
      kind: 'card',
      object: {
        kind: 'object',
        objectId: 'confluence:1',
        objectKind: 'card',
        title: "Alex's agent card",
        url: '/wiki/1',
      },
    };
    const hiddenMem: SeenObjectView = { kind: 'memory', object: { kind: 'private' } };
    expect(seenObjectLine(visibleCard)).toBe("card: Alex's agent card");
    expect(seenObjectLine(hiddenMem)).toBe('memory: private object');

    expect(turnStatusLabel('waiting_quota')).toBe('waiting quota');
    expect(breakoutButtonLabel({ phase: 'reviewing', replayed: false })).toBe('reviewing');
    expect(breakoutButtonLabel({ phase: 'reviewing', replayed: true })).toBe(
      'reviewing (recorded run)',
    );
  });

  it('builds progress tracker stages and omits them for aborted phases', () => {
    expect(buildPhaseStages('declined')).toBeNull();
    expect(buildPhaseStages('withdrawn')).toBeNull();
    const invited = buildPhaseStages('invited');
    expect(invited).toHaveLength(6);
    expect(invited?.every((stage) => stage.status === 'unvisited')).toBe(true);

    const reviewing = buildPhaseStages('reviewing');
    expect(reviewing?.find((stage) => stage.id === 'briefing')?.status).toBe('visited');
    expect(reviewing?.find((stage) => stage.id === 'sealing')?.status).toBe('visited');
    expect(reviewing?.find((stage) => stage.id === 'reviewing')?.status).toBe('current');
    expect(reviewing?.find((stage) => stage.id === 'closed')?.status).toBe('unvisited');

    const closed = buildPhaseStages('closed');
    expect(closed?.slice(0, -1).every((stage) => stage.percentageComplete === 100)).toBe(true);
    expect(closed?.slice(0, -1).every((stage) => stage.status === 'visited')).toBe(true);
    expect(closed?.at(-1)).toMatchObject({ id: 'closed', status: 'current' });
  });

  it('never draws a progress bar past the last stage, which made it overflow the card', () => {
    const phases = [
      'invited',
      'briefing',
      'sealing',
      'reviewing',
      'escalated',
      'recording',
      'closed',
    ] as const;
    for (const phase of phases) {
      const stages = buildPhaseStages(phase);
      expect(stages?.at(-1)?.percentageComplete).toBe(0);
      expect(stages?.map((stage) => stage.label)).toEqual([
        'Brief',
        'Seal',
        'Review',
        'Decide',
        'Record',
        'Closed',
      ]);
    }
  });

  it('parses valid content-free Realtime notices from objects or JSON strings and rejects malformed payloads', () => {
    expect(parseRealtimeNotice({ collabId: 'c-1', phase: 'reviewing', version: 3 })).toEqual({
      collabId: 'c-1',
      phase: 'reviewing',
      version: 3,
    });
    expect(
      parseRealtimeNotice(JSON.stringify({ collabId: ' c-2 ', phase: 'closed', version: 6 })),
    ).toEqual({
      collabId: 'c-2',
      phase: 'closed',
      version: 6,
    });
    expect(parseRealtimeNotice('{not-json')).toBeNull();
    expect(parseRealtimeNotice({ collabId: '', phase: 'reviewing', version: 1 })).toBeNull();
    expect(parseRealtimeNotice({ collabId: 'c-1', phase: 'unknown', version: 1 })).toBeNull();
    expect(parseRealtimeNotice({ collabId: 'c-1', phase: 'sealing', version: -1 })).toBeNull();
    expect(parseRealtimeNotice({ collabId: 'c-1', phase: 'sealing', version: 1.5 })).toBeNull();
  });

  it('keeps Realtime active on closed breakouts (for reopen) and skips declined/withdrawn', () => {
    expect(shouldSubscribePhase('none')).toBe(false);
    expect(shouldSubscribePhase('declined')).toBe(false);
    expect(shouldSubscribePhase('withdrawn')).toBe(false);
    expect(shouldSubscribePhase('invited')).toBe(true);
    expect(shouldSubscribePhase('sealing')).toBe(true);
    expect(shouldSubscribePhase('closed')).toBe(true);
  });

  it('picks the newest non-terminal breakout on first open and returns null when all are terminal', () => {
    const mk = (
      collabId: string,
      phase: BreakoutSummary['phase'],
      createdAt: string,
    ): BreakoutSummary => ({
      collabId,
      phase,
      version: 1,
      kind: 'demo',
      replayed: false,
      seatNames: { A: 'Alex', B: 'Sam' },
      createdAt,
    });
    expect(pickInitialCollabId([mk('old', 'closed', '2026-12-06T00:00:00Z')])).toBeNull();
    expect(
      pickInitialCollabId([
        mk('c1', 'briefing', '2026-12-06T01:00:00Z'),
        mk('c2', 'invited', '2026-12-06T03:00:00Z'),
        mk('c3', 'closed', '2026-12-06T05:00:00Z'),
      ]),
    ).toBe('c2');
  });

  it('computes token refresh delay with a 60 s lead and 15 s floor and formats retry errors', () => {
    const now = Date.parse('2026-12-07T10:00:00.000Z');
    expect(refreshDelayMs('2026-12-07T10:10:00.000Z', now)).toBe(540_000);
    expect(refreshDelayMs('2026-12-07T10:00:20.000Z', now)).toBe(15_000);
    expect(refreshDelayMs('invalid', now)).toBe(60_000);

    expect(
      formatCommandError({
        code: 'budget-spent',
        message: 'Daily starts spent.',
        retryAt: '2026-12-08T00:00:00.000Z',
      }),
    ).toBe('Daily starts spent. Available again at 2026-12-08 00:00 UTC.');
  });

  it('formats external MCP seat status subtitles and sealing notices', () => {
    const accountSeat = {
      seat: 'A' as const,
      kind: 'account' as const,
      persona: null,
      displayName: 'Ana',
      domain: 'product',
      cardStatus: 'present' as const,
      actable: true,
    };
    const mcpSeat = {
      seat: 'B' as const,
      kind: 'mcp' as const,
      persona: null,
      displayName: 'Ben',
      domain: 'backend',
      cardStatus: 'missing' as const,
      actable: false,
    };
    expect(mcpSeatStatusLine(accountSeat, false)).toBeNull();
    expect(mcpSeatStatusLine(mcpSeat, false)).toContain('waiting for external MCP client');
    expect(mcpSeatStatusLine(mcpSeat, true)).toContain('external MCP position sealed');
    expect(mcpSeatStatusLine(mcpSeat, null)).toContain('outside client');

    expect(
      mcpSealingNotice({ seats: { A: accountSeat, B: mcpSeat }, sealed: { A: true, B: false } }),
    ).toContain('Ben (Seat B)');
    expect(
      mcpSealingNotice({ seats: { A: accountSeat, B: mcpSeat }, sealed: { A: true, B: true } }),
    ).toBeNull();
  });
});
