import { describe, expect, it } from 'vitest';
import type { Collab } from '../domain';
import {
  FixedClock,
  InlineQueue,
  InMemoryStore,
  RecordingNotifier,
  RecordingPublisher,
  ScriptedModel,
} from '../testing';
import { createTurnWork } from './ports';
import type { CollabFilter } from './ports';

class TiedStore extends InMemoryStore {
  private reverse = false;

  override async findCollabs(filter: CollabFilter): Promise<readonly Collab[]> {
    const rows = await super.findCollabs(filter);
    this.reverse = !this.reverse;
    return this.reverse ? rows.toReversed() : rows;
  }
}

const setup = async (count: number) => {
  const clock = new FixedClock('2026-12-31T23:40:00Z');
  const store = new TiedStore();
  const queue = new InlineQueue(clock);
  const work = createTurnWork({
    clock,
    store,
    queue,
    notifier: new RecordingNotifier(),
    publisher: new RecordingPublisher(),
    model: new ScriptedModel([]),
  });
  const rows = Array.from({ length: count }, (_, index): Collab => ({
    id: `c${String(index)}`,
    workItemKey: `KAN-${String(index)}`,
    activeKey: `active-${String(index)}`,
    kind: 'real',
    replayed: false,
    scenarioId: null,
    assignee: null,
    initiatorSeat: 'A',
    phase: 'recording',
    version: 4,
    echo: false,
    revealedAt: clock.now().toISOString(),
    closedAt: null,
    pageId: null,
    pageVersion: null,
    reopenDecisionId: null,
    reopenReason: null,
    createdAt: clock.now().toISOString(),
  }));
  await store.insert('collab', rows);
  return { clock, queue, work, rows };
};

describe('hourly recovery sweep', () => {
  it('recovers all missing publishes in one sweep for an ordinary site', async () => {
    const { queue, work } = await setup(10);
    expect(await work.sweep()).toBe(10);
    expect(queue.pushed).toHaveLength(10);
    expect(await work.sweep()).toBe(0);
  });

  it('rotates a bounded batch across midnight even when SQL returns timestamp ties in a different order', async () => {
    const { clock, queue, work, rows } = await setup(23);
    for (let hour = 0; hour < 3; hour += 1) {
      expect(await work.sweep()).toBeLessThanOrEqual(10);
      clock.advance(3_600_000);
    }
    expect(queue.pushed).toHaveLength(rows.length);
    expect(queue.pushed.map((event) => event.collabId).sort()).toEqual(
      rows.map((row) => row.id).sort(),
    );
  });
});
