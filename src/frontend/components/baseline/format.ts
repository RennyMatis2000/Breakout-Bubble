import type { MeasuredRow, ScenarioId } from '../../../domain';

/** Display title for each seeded scenario in the measured comparison table. */
export const scenarioDisplayTitle = (id: ScenarioId): string => {
  switch (id) {
    case 'settings-sync':
      return 'Settings sync';
    case 'api-v1-retirement':
      return 'Retiring API v1';
    case 'release-go-no-go':
      return 'Release go/no-go';
  }
};

/** Display label for a baseline arm. */
export const armDisplayLabel = (arm: MeasuredRow['arm']): string =>
  arm === 'breakout-bubble' ? 'Breakout Bubble' : 'Single shared-context agent';

/** Formats mean caught gaps against planted gap count (`1.8 / 2`). */
export const formatGapsScore = (row: Pick<MeasuredRow, 'meanGapsCaught' | 'plantedGaps'>): string =>
  `${row.meanGapsCaught.toFixed(1)} / ${String(row.plantedGaps)}`;

/** Total completed runs summed across all rows in the comparison view. */
export const totalMeasuredRuns = (rows: readonly Pick<MeasuredRow, 'runs'>[]): number =>
  rows.reduce((sum, row) => sum + row.runs, 0);
