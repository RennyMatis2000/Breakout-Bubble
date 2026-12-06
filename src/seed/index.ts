import type {
  ConnectivityView,
  IsoTime,
  MeasuredComparisonView,
  ModelPing,
  ScenarioSetupView,
  SetupView,
} from '../domain';

export { recordedRuns } from './replay';
export { adfDocument, forgeSeedRequest, SeedError, storageHtml } from './rest';
export type { SeedActor, SeedCall, SeedProduct, SeedRequest, SeedResponse } from './rest';
export { scenarios } from './scenarios';
export { checkCanSetUp, checkConfluence, createMemorySeedRegistry, seedDemo } from './seeder';
export type {
  ConfluenceProbe,
  SeedDemoInput,
  SeedDemoResult,
  SeededCommentRef,
  SeededIssueRef,
  SeedRegistry,
} from './seeder';

/** Optional details when assembling the admin page's `SetupView`. */
export interface SetupViewOptions {
  readonly canSetUp?: boolean;
  readonly confluence?: ConnectivityView['confluence'];
  readonly lastRun?: {
    readonly ranAt: IsoTime;
    readonly scenarios: readonly ScenarioSetupView[];
  } | null;
}

/** Builds the admin page's view from the model ping, Confluence status and optional last run summary. */
export const setupView = (
  ping: ModelPing,
  checkedAt: IsoTime,
  options: SetupViewOptions = {},
): SetupView => ({
  canSetUp: options.canSetUp ?? false,
  lastRun: options.lastRun ?? null,
  connectivity: {
    confluence: options.confluence ?? 'not-installed',
    routes: ping.routes,
    activeCheckSet: ping.activeCheckSet,
    checkedAt,
  },
});

/** The measured comparison; empty until the baseline PR measures it. */
export const measuredComparison = (): MeasuredComparisonView => ({ measuredAt: null, rows: [] });
