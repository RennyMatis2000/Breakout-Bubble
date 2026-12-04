import type { DecisionPage, PublishOutcome } from '../domain';

/** Creates or updates the decision page; a stub until the owner-decision PR writes pages. */
export const createDecisionPublisher = (): {
  publish(page: DecisionPage): Promise<PublishOutcome>;
} => ({
  publish: () => Promise.resolve({ status: 'skipped', reason: 'confluence-unavailable' }),
});
