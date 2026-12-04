import type {
  MeasuredComparisonView,
  RecordedRun,
  RoutePing,
  Scenario,
  SetupView,
} from '../domain';

/** The three scenarios as data; the site-setup PR writes them. */
export const scenarios: readonly Scenario[] = [];

/** The recorded replies the replay route returns; the baseline PR records them. */
export const recordedRuns: readonly RecordedRun[] = [];

/** The admin page's view: setup is not built yet, and the routes report their ping. */
export const setupView = (routes: readonly RoutePing[], checkedAt: string): SetupView => ({
  canSetUp: false,
  lastRun: null,
  connectivity: { confluence: 'not-installed', routes, checkedAt },
});

/** The measured comparison; empty until the baseline PR measures it. */
export const measuredComparison = (): MeasuredComparisonView => ({ measuredAt: null, rows: [] });
