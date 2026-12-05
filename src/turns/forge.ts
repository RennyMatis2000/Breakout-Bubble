import { InvocationError, InvocationErrorCode } from '@forge/events';
import type { AsyncEvent, PushEvent } from '@forge/events';
import type { TurnEvent, TurnQueue } from '../engine';
import type { Logger } from '../log';
import type { TurnsWorker } from './worker';

/** The queue that carries one event per turn. */
export const turnsQueue = 'turns';

/** One concurrency key for every turn event: Forge scopes the key to the installation, so each site runs at most two turns at once. */
export const turnsConcurrency = { key: 'turns', limit: 2 } as const;

/** The most events Forge accepts in one push. */
export const pushChunk = 50;

/** The longest delay Forge honours on a retried event. */
export const maxRetryAfterSeconds = 900;

/** What the turn queue adapter needs of a Forge `Queue`. */
export interface QueuePusher {
  push(events: PushEvent[]): Promise<unknown>;
}

/** Reads a turn event from a queue body; anything else is not a turn event. */
export const parseTurnEvent = (body: Record<string, unknown>): TurnEvent | null => {
  const { collabId, turnId } = body;
  return typeof collabId === 'string' && typeof turnId === 'string' ? { collabId, turnId } : null;
};

/** The engine's `TurnQueue` over a Forge queue: every event carries the install's concurrency key. */
export const createForgeTurnQueue = (queue: QueuePusher): TurnQueue => ({
  push: async (events) => {
    for (let at = 0; at < events.length; at += pushChunk) {
      await queue.push(
        events.slice(at, at + pushChunk).map((event) => ({
          body: { collabId: event.collabId, turnId: event.turnId },
          concurrency: { ...turnsConcurrency },
        })),
      );
    }
  },
});

/** The Forge turns consumer over the worker: a retry becomes an `InvocationError`, capped at Forge's longest delay. */
export const createForgeTurnsConsumer =
  (worker: TurnsWorker, logger: Logger) =>
  async (event: AsyncEvent): Promise<InvocationError | undefined> => {
    const turn = parseTurnEvent(event.body);
    if (turn === null) {
      logger.warn('turn.malformed');
      return undefined;
    }
    const outcome = await worker(turn);
    if (outcome.status === 'done') return undefined;
    return new InvocationError({
      retryAfter: Math.min(maxRetryAfterSeconds, Math.max(1, Math.ceil(outcome.afterSeconds))),
      retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST,
    });
  };
