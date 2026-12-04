import { describe, expect, it } from 'vitest';
import type { Phase } from '../domain';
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
});
