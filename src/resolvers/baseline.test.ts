import { describe, expect, it } from 'vitest';
import { createBaselineHandlers } from './baseline';

describe('createBaselineHandlers', () => {
  it('returns the injected or seeded MeasuredComparisonView without mutating it', () => {
    const sample = {
      measuredAt: '2026-12-17T02:00:00.000Z',
      rows: [
        {
          scenarioId: 'settings-sync' as const,
          arm: 'breakout-bubble' as const,
          runs: 5,
          plantedGaps: 2,
          meanGapsCaught: 1.8,
          meanTokens: 3200,
          route: 'cloudflare' as const,
          model: '@cf/openai/gpt-oss-120b',
        },
      ],
    };
    expect(createBaselineHandlers(() => sample).getMeasuredComparison()).toEqual(sample);
    const defaultView = createBaselineHandlers().getMeasuredComparison();
    expect(Array.isArray(defaultView.rows)).toBe(true);
  });
});
