import type { RecordedRun } from '../domain';
import recordedRunsData from './recorded-runs.json';

/** Recorded replies loaded from `src/seed/recorded-runs.json` for the replay route; populated by `npm run baseline -- --write-summary`. */
export const recordedRuns: readonly RecordedRun[] = recordedRunsData as readonly RecordedRun[];
