import { describe, expect, it } from 'vitest';
import type { Phase, SeatId } from '../domain';
import type { EngineApi } from '../engine';
import { FakeEngine, scriptedCollabs } from './fake-engine';

const actor = { accountId: 'account-1', actAs: null };
const phases: readonly Phase[] = [
  'invited',
  'declined',
  'withdrawn',
  'briefing',
  'sealing',
  'reviewing',
  'escalated',
  'recording',
  'closed',
];

describe('FakeEngine', () => {
  it('lists every scripted breakout when no breakout is selected', async () => {
    const view = await new FakeEngine().panel({ workItemKey: 'KAN-1', collabId: null, actor });
    expect(view.phase).toBe('none');
    expect(view.breakouts.map((breakout) => breakout.collabId)).toEqual(
      Object.values(scriptedCollabs),
    );
  });

  it.each(phases)('returns a %s view for its scripted breakout', async (phase) => {
    const view = await new FakeEngine().panel({
      workItemKey: 'KAN-1',
      collabId: scriptedCollabs[phase],
      actor,
    });
    expect(view.phase).toBe(phase);
    expect(view.workItemKey).toBe('KAN-1');
  });

  it('scripts a replayed run and what each agent could see', async () => {
    const engine: EngineApi = new FakeEngine();
    const replay = await engine.openReplay({ collabId: scriptedCollabs.sealing, actor });
    expect(replay).toMatchObject({ ok: true, collabId: scriptedCollabs.replay });
    const view = await engine.panel({
      workItemKey: 'KAN-1',
      collabId: scriptedCollabs.replay,
      actor,
    });
    expect(view).toMatchObject({ phase: 'reviewing', replayed: true });
    const seen = await engine.agentView({
      collabId: scriptedCollabs.replay,
      turnId: 'fake-replay:position:A',
      actor,
    });
    expect(seen).toMatchObject({ ok: true, value: { route: 'replay' } });
  });

  it.each(['A', 'B'] as const)(
    'scripts one card and two memory items first in seat %s, and its card as present',
    async (seat) => {
      const engine = new FakeEngine();
      const view = await engine.panel({
        workItemKey: 'KAN-1',
        collabId: scriptedCollabs.escalated,
        actor,
      });
      expect(view.phase === 'none' ? null : view.seats[seat].cardStatus).toBe('present');
      const seen = await engine.agentView({
        collabId: scriptedCollabs.escalated,
        turnId: `${scriptedCollabs.escalated}:position:${seat}`,
        actor,
      });
      if (!seen.ok) throw new Error(seen.error.message);
      expect(seen.value.objects.slice(0, 3).map((item) => item.kind)).toEqual([
        'card',
        'memory',
        'memory',
      ]);
      expect(seen.value.objects.filter((item) => item.kind === 'card')).toHaveLength(1);
      expect(seen.value.objects.filter((item) => item.kind === 'memory')).toHaveLength(2);
    },
  );

  it('scripts a setup view that names its active check set beside each route ping', async () => {
    const view = await new FakeEngine().setup();
    expect(view.connectivity).toMatchObject({
      activeCheckSet: 'held-answer',
      routes: [
        { route: 'cloudflare', ok: true },
        { route: 'groq', ok: true },
      ],
    });
  });
});

describe('FakeEngine permissions, as seat A (the initiator) and as seat B', () => {
  const panelAs = (phase: 'invited' | 'briefing' | 'reviewing', actAs: SeatId) =>
    new FakeEngine().panel({
      workItemKey: 'KAN-1',
      collabId: scriptedCollabs[phase],
      actor: { accountId: 'account-1', actAs },
    });

  it('lets only the initiator withdraw an invitation and only the invitee answer it', async () => {
    expect(await panelAs('invited', 'A')).toMatchObject({
      canWithdraw: true,
      canAccept: false,
      canDecline: false,
    });
    expect(await panelAs('invited', 'B')).toMatchObject({
      canWithdraw: false,
      canAccept: true,
      canDecline: true,
    });
  });

  it('lets only the initiator withdraw, edit the brief and approve it', async () => {
    const flags = { canWithdraw: true, canEditBrief: true, canApprove: true };
    expect(await panelAs('briefing', 'A')).toMatchObject(flags);
    expect(await panelAs('briefing', 'B')).toMatchObject({
      canWithdraw: false,
      canEditBrief: false,
      canApprove: false,
    });
  });

  it("shows A's held items to A with share and decline, and to B withheld without them", async () => {
    const held = async (actAs: SeatId) => {
      const view = await panelAs('reviewing', actAs);
      if (view.phase !== 'reviewing') throw new Error(`expected reviewing, got ${view.phase}`);
      expect(view.canWithdraw).toBe(false);
      return {
        claim: view.positions.A.claims.find((claim) => claim.id === 'A:1'),
        gap: view.gaps.find((gap) => gap.raisedBy === 'A'),
        ask: view.asks.find((ask) => ask.fromSeat === 'A')?.question,
      };
    };
    const owner = { status: 'held', canShare: true, canDecline: true };
    const other = { status: 'held', canShare: false, canDecline: false };

    const a = await held('A');
    expect(a.claim).toMatchObject({ visibility: 'visible', hold: owner });
    expect(a.gap).toMatchObject({ visibility: 'visible', hold: owner });
    expect(a.ask).toMatchObject({ visibility: 'visible' });

    const b = await held('B');
    expect(b.claim).toEqual({ id: 'A:1', visibility: 'withheld', hold: other });
    expect(b.gap).toMatchObject({ visibility: 'withheld', hold: other });
    expect(b.gap).not.toHaveProperty('text');
    expect(b.ask).toEqual({ visibility: 'withheld' });
  });
});
