import type {
  ConnectivityView,
  IsoTime,
  MeasuredComparisonView,
  MeasuredRow,
  ModelPing,
  ScenarioId,
  ScenarioSetupView,
  SetupView,
} from '../domain';
import measuredComparisonData from './measured-comparison.json';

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

const isScenarioId = (value: unknown): value is ScenarioId =>
  value === 'settings-sync' || value === 'api-v1-retirement' || value === 'release-go-no-go';

const parseMeasuredRow = (raw: unknown): MeasuredRow | null => {
  if (typeof raw !== 'object' || raw === null) return null;
  const row = raw as Record<string, unknown>;
  const { scenarioId, arm, runs, plantedGaps, meanGapsCaught, meanTokens, route, model } = row;
  if (!isScenarioId(scenarioId)) return null;
  if (arm !== 'breakout-bubble' && arm !== 'single-agent') return null;
  if (route !== 'cloudflare' && route !== 'groq') return null;
  if (
    typeof runs !== 'number' ||
    typeof plantedGaps !== 'number' ||
    typeof meanGapsCaught !== 'number' ||
    typeof meanTokens !== 'number' ||
    typeof model !== 'string'
  ) {
    return null;
  }
  return { scenarioId, arm, runs, plantedGaps, meanGapsCaught, meanTokens, route, model };
};

const parseMeasuredComparison = (raw: unknown): MeasuredComparisonView => {
  if (typeof raw !== 'object' || raw === null) return { measuredAt: null, rows: [] };
  const record = raw as Record<string, unknown>;
  const measuredAt = typeof record['measuredAt'] === 'string' ? record['measuredAt'] : null;
  const rows = Array.isArray(record['rows'])
    ? record['rows'].map(parseMeasuredRow).filter((item): item is MeasuredRow => item !== null)
    : [];
  return { measuredAt, rows };
};

/** The measured baseline comparison loaded from `src/seed/measured-comparison.json`; empty until real `npm run baseline` trials are written. */
export const measuredComparison = (): MeasuredComparisonView =>
  parseMeasuredComparison(measuredComparisonData);
