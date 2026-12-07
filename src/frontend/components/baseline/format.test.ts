import { describe, expect, it } from 'vitest';
import {
  armDisplayLabel,
  formatGapsScore,
  scenarioDisplayTitle,
  totalMeasuredRuns,
} from './format';

describe('measured comparison UI helpers', () => {
  it('formats scenario titles, arm labels, gap scores and run counts', () => {
    expect(scenarioDisplayTitle('settings-sync')).toBe('Settings sync');
    expect(scenarioDisplayTitle('api-v1-retirement')).toBe('Retiring API v1');
    expect(scenarioDisplayTitle('release-go-no-go')).toBe('Release go/no-go');
    expect(armDisplayLabel('breakout-bubble')).toBe('Breakout Bubble');
    expect(armDisplayLabel('single-agent')).toBe('Single shared-context agent');
    expect(formatGapsScore({ meanGapsCaught: 1.6, plantedGaps: 2 })).toBe('1.6 / 2');
    expect(totalMeasuredRuns([{ runs: 5 }, { runs: 5 }, { runs: 5 }])).toBe(15);
  });
});
