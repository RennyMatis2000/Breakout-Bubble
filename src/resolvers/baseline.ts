import type { MeasuredComparisonView } from '../domain';
import { measuredComparison as defaultMeasuredComparison } from '../seed';

/** Read-only resolver handler serving the measured baseline comparison table on demo breakouts. */
export const createBaselineHandlers = (
  readComparison: () => MeasuredComparisonView = defaultMeasuredComparison,
) => ({
  getMeasuredComparison: (): MeasuredComparisonView => readComparison(),
});
