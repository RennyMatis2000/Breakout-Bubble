import type { ClaimedPublish, DecisionPublisher, DeliveryOutcome, TurnWork } from '../engine';
import type { Logger } from '../log';

/**
 * Runs one claimed publish turn (architecture.md, Flow 7, step 2): the publisher writes the decision
 * page, adopting the page its fixed title already names, and the engine's `recordPublished` closes
 * the collab with it, closes it as skipped without Confluence, or gives the attempt back on a
 * Confluence error.
 */
export const runPublish = async (
  work: TurnWork,
  publisher: DecisionPublisher,
  logger: Logger,
  turn: ClaimedPublish,
): Promise<DeliveryOutcome> => {
  const outcome = await publisher.publish(turn.page);
  logger.info('publish.outcome', { turnId: turn.event.turnId, status: outcome.status });
  return work.recordPublished(turn, outcome);
};
