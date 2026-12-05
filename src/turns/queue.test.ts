import type { PushEvent } from '@forge/events';
import { describe, expect, it } from 'vitest';
import { createForgeTurnQueue, pushChunk } from './forge';

describe('the Forge turn queue', () => {
  it('pushes every turn event under the one install-wide concurrency key at limit 2', async () => {
    const pushes: PushEvent[][] = [];
    const queue = createForgeTurnQueue({
      push: (events) => {
        pushes.push(events);
        return Promise.resolve({ jobId: 'job' });
      },
    });
    const events = Array.from({ length: pushChunk + 1 }, (_, at) => ({
      collabId: `c${String(at)}`,
      turnId: `c${String(at)}:position:A`,
    }));
    await queue.push(events);
    expect(pushes.map((batch) => batch.length)).toEqual([pushChunk, 1]);
    expect(pushes.flat()).toEqual(
      events.map((event) => ({
        body: { collabId: event.collabId, turnId: event.turnId },
        concurrency: { key: 'turns', limit: 2 },
      })),
    );
  });
});
