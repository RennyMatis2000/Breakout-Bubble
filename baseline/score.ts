import type {
  IsoTime,
  LiveRoute,
  MeasuredComparisonView,
  MeasuredRow,
  ObjectId,
  RecordedReply,
  RecordedRun,
  Scenario,
  ScenarioId,
  SeedObjects,
} from '../src/domain';
import { seedRefPrefix } from '../src/domain';

/** Comparison arm identifier matching `MeasuredRow['arm']`. */
export type BaselineArm = 'breakout-bubble' | 'single-agent';

/** One persisted baseline trial record written under `baseline/results/`. */
export interface BaselineRunRecord {
  readonly scenarioId: ScenarioId;
  readonly arm: BaselineArm;
  readonly runIndex: number;
  readonly recordedAt: IsoTime;
  readonly route: LiveRoute;
  readonly model: string;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly plantedGapIds: readonly string[];
  readonly caughtGapIds: readonly string[];
  readonly citedSeedKeys: readonly string[];
  readonly echoDetected: boolean;
  readonly replies?: readonly RecordedReply[];
}

/** Extracts the underlying seed key from either `seed:<key>` or `<prefix>:<key>` fixture object ids. */
export const seedKeyOfId = (id: string, idToSeedKey?: ReadonlyMap<string, string>): string => {
  const mapped = idToSeedKey?.get(id);
  if (mapped !== undefined) return mapped;
  if (id.startsWith(seedRefPrefix)) return id.slice(seedRefPrefix.length);
  const colon = id.indexOf(':');
  return colon === -1 ? id : id.slice(colon + 1);
};

/** Deterministically scores planted gaps caught solely by cited object/seed IDs (never prose matching). */
export const scorePlantedGaps = (
  scenario: Pick<Scenario, 'plantedGaps'>,
  citedIds: readonly string[],
  idToSeedKey?: ReadonlyMap<string, string>,
): {
  readonly plantedGapIds: readonly string[];
  readonly caughtGapIds: readonly string[];
  readonly citedSeedKeys: readonly string[];
} => {
  const citedKeys = new Set(citedIds.map((id) => seedKeyOfId(id, idToSeedKey)));
  const plantedGapIds = scenario.plantedGaps.map((gap) => gap.id);
  const caughtGapIds = scenario.plantedGaps
    .filter((gap) => gap.evidence.some((seedKey) => citedKeys.has(seedKey)))
    .map((gap) => gap.id);
  return {
    plantedGapIds,
    caughtGapIds,
    citedSeedKeys: [...citedKeys].sort(),
  };
};

/** Replaces concrete object ids inside a model reply object with `seed:<seedKey>` references for portable replay. */
export const toSeedRefs = (output: unknown, seedObjects: SeedObjects): unknown => {
  const reverse = new Map<ObjectId, string>();
  for (const [seedKey, objectId] of Object.entries(seedObjects)) {
    reverse.set(objectId, `${seedRefPrefix}${seedKey}`);
  }
  const rewrite = (value: unknown): unknown => {
    if (typeof value === 'string') {
      return reverse.get(value as ObjectId) ?? value;
    }
    if (Array.isArray(value)) return value.map(rewrite);
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewrite(item)]));
    }
    return value;
  };
  return rewrite(output);
};

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** Aggregates completed baseline trial records into the `MeasuredComparisonView` shown on demo breakouts. */
export const aggregateComparison = (
  records: readonly BaselineRunRecord[],
  scenarios: readonly Scenario[],
): MeasuredComparisonView => {
  if (records.length === 0) {
    return { measuredAt: null, rows: [] };
  }
  const scenarioById = new Map(scenarios.map((scenario) => [scenario.id, scenario]));
  const arms: readonly BaselineArm[] = ['breakout-bubble', 'single-agent'];
  const rows: MeasuredRow[] = [];
  let latestAt: IsoTime | null = null;

  for (const record of records) {
    if (latestAt === null || record.recordedAt > latestAt) latestAt = record.recordedAt;
  }

  for (const scenario of scenarios) {
    for (const arm of arms) {
      const matching = records.filter(
        (record) => record.scenarioId === scenario.id && record.arm === arm,
      );
      if (matching.length === 0) continue;
      const totalCaught = matching.reduce((sum, item) => sum + item.caughtGapIds.length, 0);
      const totalTokens = matching.reduce((sum, item) => sum + item.tokensIn + item.tokensOut, 0);
      const representative = matching[matching.length - 1];
      if (representative === undefined) continue;
      const planted = scenarioById.get(scenario.id)?.plantedGaps.length ?? 0;
      rows.push({
        scenarioId: scenario.id,
        arm,
        runs: matching.length,
        plantedGaps: planted,
        meanGapsCaught: round2(totalCaught / matching.length),
        meanTokens: Math.round(totalTokens / matching.length),
        route: representative.route,
        model: representative.model,
      });
    }
  }

  return { measuredAt: latestAt, rows };
};

/** Selects the newest complete Breakout Bubble trial per scenario that carries replies to export as `RecordedRun[]`. */
export const extractRecordedRuns = (
  records: readonly BaselineRunRecord[],
  fallbackRuns: readonly RecordedRun[],
): readonly RecordedRun[] => {
  const byScenario = new Map<ScenarioId, RecordedRun>();
  for (const run of fallbackRuns) {
    byScenario.set(run.scenarioId, run);
  }
  const sorted = [...records]
    .filter(
      (record) =>
        record.arm === 'breakout-bubble' &&
        Array.isArray(record.replies) &&
        record.replies.length >= 4,
    )
    .sort((left, right) => left.recordedAt.localeCompare(right.recordedAt));
  for (const record of sorted) {
    if (record.replies === undefined) continue;
    byScenario.set(record.scenarioId, {
      scenarioId: record.scenarioId,
      recordedAt: record.recordedAt,
      route: record.route,
      model: record.model,
      replies: record.replies,
    });
  }
  return [...byScenario.values()];
};

/** Canonical filename for one trial inside `baseline/results/`. */
export const runFileName = (scenarioId: ScenarioId, arm: BaselineArm, runIndex: number): string =>
  `${scenarioId}.${arm}.run-${String(runIndex)}.json`;

/** Runtime shape check for a parsed `RecordedRun` loaded from JSON. */
export const isRecordedRun = (value: unknown): value is RecordedRun => {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (
    record['scenarioId'] !== 'settings-sync' &&
    record['scenarioId'] !== 'api-v1-retirement' &&
    record['scenarioId'] !== 'release-go-no-go'
  ) {
    return false;
  }
  if (record['route'] !== 'cloudflare' && record['route'] !== 'groq') return false;
  if (typeof record['model'] !== 'string' || record['model'].trim() === '') return false;
  if (typeof record['recordedAt'] !== 'string' || Number.isNaN(Date.parse(record['recordedAt']))) {
    return false;
  }
  return Array.isArray(record['replies']) && record['replies'].length > 0;
};
