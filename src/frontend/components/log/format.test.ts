import { describe, expect, it } from 'vitest';
import type { LogEntryView } from '../../../domain';
import { FakeEngine, scriptedCollabs } from '../../../testing';
import { effectAppearance, formatLogActor, logObjectLabel, sortLogEntries } from './format';

describe('collab-log UI helpers', () => {
  it('sorts log entries strictly by (at, id) ascending without mutating input', () => {
    const entries: readonly LogEntryView[] = [
      {
        id: 5,
        at: '2026-12-07T10:01:00.000Z',
        actor: 'app',
        effect: 'reveal',
        objects: [],
        refId: null,
      },
      {
        id: 3,
        at: '2026-12-07T10:00:00.000Z',
        actor: 'agent:B',
        effect: 'turn',
        objects: [],
        refId: 'position:B',
      },
      {
        id: 1,
        at: '2026-12-07T10:00:00.000Z',
        actor: 'agent:A',
        effect: 'read',
        objects: [],
        refId: null,
      },
    ];
    expect(sortLogEntries(entries).map((entry) => entry.id)).toEqual([1, 3, 5]);
    expect(entries.map((entry) => entry.id)).toEqual([5, 3, 1]);
  });

  it('formats actors, redacts private objects and supports FakeEngine log output', async () => {
    const names = { A: 'Alex', B: 'Sam' } as const;
    expect(formatLogActor('agent:A', names)).toBe("Alex's agent");
    expect(formatLogActor('agent:B', names)).toBe("Sam's agent");
    expect(formatLogActor('app', names)).toBe('Breakout Bubble');
    expect(formatLogActor('acc-123', names)).toBe('acc-123');

    expect(logObjectLabel({ kind: 'private' })).toBe('private object');
    expect(
      logObjectLabel({
        kind: 'object',
        objectId: 'confluence:1',
        objectKind: 'card',
        title: "Alex's agent card",
        url: '/wiki/1',
      }),
    ).toBe("card: Alex's agent card");
    expect(effectAppearance('echo')).toBe('warning');
    expect(effectAppearance('reveal')).toBe('success');

    const log = await new FakeEngine().log({
      collabId: scriptedCollabs.closed,
      actor: { accountId: 'demo-user', actAs: 'A' },
    });
    expect(log.ok).toBe(true);
    if (log.ok) {
      const sorted = sortLogEntries(log.value.entries);
      expect(sorted.length).toBeGreaterThan(0);
      expect(sorted.length).toBe(log.value.entries.length);
      for (let i = 1; i < sorted.length; i += 1) {
        const prev = sorted[i - 1];
        const curr = sorted[i];
        if (prev !== undefined && curr !== undefined) {
          expect(prev.at < curr.at || (prev.at === curr.at && prev.id <= curr.id)).toBe(true);
        }
      }
      expect(sorted.some((entry) => entry.effect === 'reveal')).toBe(true);
    }
  });
});
