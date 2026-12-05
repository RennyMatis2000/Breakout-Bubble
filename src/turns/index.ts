import type { AsyncEvent } from '@forge/events';
import type { Logger } from '../log';
import { parseTurnEvent } from './forge';

export {
  createForgeTurnQueue,
  createForgeTurnsConsumer,
  maxRetryAfterSeconds,
  parseTurnEvent,
  pushChunk,
  turnsConcurrency,
  turnsQueue,
} from './forge';
export type { QueuePusher } from './forge';
export { buildPrompt, protocolRules } from './prompt';
export type { BuiltPrompt, PromptInput } from './prompt';
export { callTokens, createTurnsWorker, overCaps } from './worker';
export type { TurnsWorker, TurnsWorkerPorts } from './worker';

/** The turns consumer the composition root runs until PR-8 wires `createForgeTurnsConsumer` over the engine: it acknowledges every event. */
export const createTurnsConsumer =
  (logger: Logger) =>
  (event: AsyncEvent): Promise<void> => {
    const turn = parseTurnEvent(event.body);
    if (turn === null) logger.warn('turn.malformed');
    else logger.info('turn.received', { collabId: turn.collabId, turnId: turn.turnId });
    return Promise.resolve();
  };
