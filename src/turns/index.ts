import type { AsyncEvent } from '@forge/events';
import type { TurnEvent } from '../engine';
import type { Logger } from '../log';

/** The queue that carries one event per turn. */
export const turnsQueue = 'turns';

/** Reads a turn event from a queue body; anything else is not a turn event. */
export const parseTurnEvent = (body: Record<string, unknown>): TurnEvent | null => {
  const { collabId, turnId } = body;
  return typeof collabId === 'string' && typeof turnId === 'string' ? { collabId, turnId } : null;
};

/** The turns consumer; a stub that acknowledges every event until the sealed-round PR runs turns. */
export const createTurnsConsumer =
  (logger: Logger) =>
  (event: AsyncEvent): Promise<void> => {
    const turn = parseTurnEvent(event.body);
    if (turn === null) logger.warn('turn.malformed');
    else logger.info('turn.received', { collabId: turn.collabId, turnId: turn.turnId });
    return Promise.resolve();
  };
