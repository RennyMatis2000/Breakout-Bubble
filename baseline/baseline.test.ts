import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveSeedRefs } from '../src/domain';
import type { ModelCall, ModelOutcome } from '../src/domain';
import type { ModelAdapter } from '../src/engine';
import { recordedRuns, scenarios } from '../src/seed';
import { loadExistingRecords, parseCliArgs } from './cli';
import { assertAllowedProviderUrl } from './http';
import { buildSingleAgentState, runBreakoutBubbleTrial, runSingleAgentTrial } from './runner';
import {
  aggregateComparison,
  extractRecordedRuns,
  isRecordedRun,
  runFileName,
  scorePlantedGaps,
  toSeedRefs,
} from './score';
import type { BaselineRunRecord } from './score';

describe('baseline comparison harness', () => {
  it('scores planted gaps strictly by cited evidence seed keys with zero prose false positives', () => {
    const sync = scenarios.find((item) => item.id === 'settings-sync');
    if (sync === undefined) throw new Error('missing settings-sync scenario');
    const firstGap = sync.plantedGaps[0];
    const firstKey = firstGap?.evidence[0];
    if (firstGap === undefined || firstKey === undefined) throw new Error('missing planted gap');

    const empty = scorePlantedGaps(sync, ['jira:sync-1']);
    expect(empty.caughtGapIds).not.toContain(firstGap.id);

    const hitByFixtureId = scorePlantedGaps(sync, [`confluence:${firstKey}`]);
    expect(hitByFixtureId.caughtGapIds).toContain(firstGap.id);

    const hitBySeedRef = scorePlantedGaps(sync, [`seed:${firstKey}`]);
    expect(hitBySeedRef.caughtGapIds).toContain(firstGap.id);
  });

  it('aggregates trials into MeasuredComparisonView and handles empty state honestly', () => {
    expect(aggregateComparison([], scenarios)).toEqual({ measuredAt: null, rows: [] });

    const records: readonly BaselineRunRecord[] = [
      {
        scenarioId: 'settings-sync',
        arm: 'breakout-bubble',
        runIndex: 1,
        recordedAt: '2026-12-15T01:00:00.000Z',
        route: 'cloudflare',
        model: '@cf/openai/gpt-oss-120b',
        tokensIn: 2000,
        tokensOut: 500,
        plantedGapIds: ['g1', 'g2'],
        caughtGapIds: ['g1', 'g2'],
        citedSeedKeys: ['sync-cost'],
        echoDetected: false,
      },
      {
        scenarioId: 'settings-sync',
        arm: 'breakout-bubble',
        runIndex: 2,
        recordedAt: '2026-12-15T02:00:00.000Z',
        route: 'cloudflare',
        model: '@cf/openai/gpt-oss-120b',
        tokensIn: 2200,
        tokensOut: 700,
        plantedGapIds: ['g1', 'g2'],
        caughtGapIds: ['g1'],
        citedSeedKeys: ['sync-cost'],
        echoDetected: false,
      },
      {
        scenarioId: 'settings-sync',
        arm: 'single-agent',
        runIndex: 1,
        recordedAt: '2026-12-15T01:30:00.000Z',
        route: 'cloudflare',
        model: '@cf/openai/gpt-oss-120b',
        tokensIn: 1800,
        tokensOut: 400,
        plantedGapIds: ['g1', 'g2'],
        caughtGapIds: ['g1'],
        citedSeedKeys: ['sync-1'],
        echoDetected: false,
      },
    ];

    const view = aggregateComparison(records, scenarios);
    expect(view.measuredAt).toBe('2026-12-15T02:00:00.000Z');
    expect(view.rows).toHaveLength(2);
    expect(view.rows[0]).toMatchObject({
      scenarioId: 'settings-sync',
      arm: 'breakout-bubble',
      runs: 2,
      meanGapsCaught: 1.5,
      meanTokens: 2700,
    });
    expect(view.rows[1]).toMatchObject({
      scenarioId: 'settings-sync',
      arm: 'single-agent',
      runs: 1,
      meanGapsCaught: 1,
      meanTokens: 2200,
    });
  });

  it('gives the single-agent arm both personas cards, seeded history and evidence, and executes both arms end to end', async () => {
    const sync = scenarios.find((item) => item.id === 'settings-sync');
    if (sync === undefined) throw new Error('missing settings-sync scenario');

    const singleState = buildSingleAgentState(sync, '2026-12-15T00:00:00.000Z');
    const cards = singleState.evidence.filter((row) => row.kind === 'card');
    const memories = singleState.evidence.filter((row) => row.kind === 'memory');
    expect(cards).toHaveLength(2);
    expect(memories.length).toBe(
      sync.personas.alex.history.length + sync.personas.sam.history.length,
    );

    const singleModel: ModelAdapter = {
      ping: () => Promise.resolve({ routes: [], activeCheckSet: null }),
      call: (): Promise<ModelOutcome> =>
        Promise.resolve({
          status: 'output',
          route: 'cloudflare',
          tokensIn: 900,
          tokensOut: 200,
          output: {
            stance: 'Defer until costs are reviewed.',
            claims: [
              {
                text: 'Review the shared work item and storage cost sheet.',
                citations: ['jira:BASE-SET', 'confluence:sync-cost'],
              },
            ],
          },
        }),
    };
    const singleOutcome = await runSingleAgentTrial(
      sync,
      1,
      singleModel,
      () => '2026-12-15T00:00:00.000Z',
    );
    expect(singleOutcome.status).toBe('completed');
    if (singleOutcome.status === 'completed') {
      expect(singleOutcome.record.arm).toBe('single-agent');
      expect(singleOutcome.record.citedSeedKeys).toContain('sync-cost');
    }

    const runFixture = recordedRuns.find((run) => run.scenarioId === 'settings-sync');
    if (runFixture === undefined) throw new Error('missing recorded run');
    expect(isRecordedRun(runFixture)).toBe(true);

    const replayBackedModel: ModelAdapter = {
      ping: () => Promise.resolve({ routes: [], activeCheckSet: null }),
      call: (call: ModelCall): Promise<ModelOutcome> => {
        if (call.replay === null) {
          return Promise.resolve({
            status: 'provider-error',
            route: 'cloudflare',
            code: 'no-replay',
            retryAfterSeconds: 1,
          });
        }
        const { kind, persona, index, mode } = call.replay.key;
        const reply = runFixture.replies.find(
          (item) =>
            item.kind === kind &&
            item.persona === persona &&
            item.index === index &&
            item.mode === mode,
        );
        if (reply === undefined) {
          return Promise.resolve({
            status: 'provider-error',
            route: 'cloudflare',
            code: 'missing-reply',
            retryAfterSeconds: 1,
          });
        }
        return Promise.resolve({
          status: 'output',
          route: 'cloudflare',
          tokensIn: 400,
          tokensOut: 120,
          output: resolveSeedRefs(reply.output, call.replay.seedObjects),
        });
      },
    };
    const bbOutcome = await runBreakoutBubbleTrial(
      sync,
      1,
      replayBackedModel,
      () => '2026-12-15T00:05:00.000Z',
    );
    expect(bbOutcome.status).toBe('completed');
    if (bbOutcome.status === 'completed') {
      expect(bbOutcome.record.arm).toBe('breakout-bubble');
      expect(bbOutcome.record.replies?.length).toBeGreaterThanOrEqual(4);
      const exported = extractRecordedRuns([bbOutcome.record], []);
      expect(exported).toHaveLength(1);
      expect(exported[0]?.scenarioId).toBe('settings-sync');
      const serialized = JSON.stringify(exported[0]?.replies);
      expect(serialized).toMatch(/"seed:sync-[^"]+"/);
      expect(serialized).not.toMatch(/"(jira|jira-comment|confluence|history):/);
    }
  });

  it('round-trips toSeedRefs, enforces free-provider URL allowlist, and parses/resumes CLI records', () => {
    const seedObjects = { 'sync-1': 'jira:KAN-1', 'sync-cost': 'confluence:99' } as const;
    const portable = toSeedRefs(
      { claims: [{ text: 't', citations: ['jira:KAN-1', 'confluence:99'] }] },
      seedObjects,
    );
    expect(portable).toEqual({
      claims: [{ text: 't', citations: ['seed:sync-1', 'seed:sync-cost'] }],
    });
    expect(resolveSeedRefs(portable, seedObjects)).toEqual({
      claims: [{ text: 't', citations: ['jira:KAN-1', 'confluence:99'] }],
    });

    expect(
      assertAllowedProviderUrl('https://api.cloudflare.com/client/v4/accounts/x/ai/v1').hostname,
    ).toBe('api.cloudflare.com');
    expect(
      assertAllowedProviderUrl('https://api.groq.com/openai/v1/chat/completions').hostname,
    ).toBe('api.groq.com');
    expect(() => assertAllowedProviderUrl('https://api.openai.com/v1/chat/completions')).toThrow(
      'Disallowed baseline host',
    );
    expect(() => assertAllowedProviderUrl('http://api.groq.com/openai/v1')).toThrow(
      'Disallowed baseline host',
    );

    const parsed = parseCliArgs([
      '--scenario',
      'settings-sync',
      '--arm',
      'single-agent',
      '--runs',
      '3',
      '--max-attempts',
      '4',
      '--route',
      'cloudflare',
      '--write-summary',
      '--dry-run',
    ]);
    expect(parsed).toMatchObject({
      scenario: 'settings-sync',
      arm: 'single-agent',
      runs: 3,
      maxAttempts: 4,
      route: 'cloudflare',
      writeSummary: true,
      dryRun: true,
    });

    const dir = mkdtempSync(join(tmpdir(), 'bb-baseline-'));
    try {
      mkdirSync(dir, { recursive: true });
      const sample: BaselineRunRecord = {
        scenarioId: 'settings-sync',
        arm: 'single-agent',
        runIndex: 1,
        recordedAt: '2026-12-15T00:00:00.000Z',
        route: 'cloudflare',
        model: '@cf/openai/gpt-oss-120b',
        tokensIn: 100,
        tokensOut: 50,
        plantedGapIds: ['g1'],
        caughtGapIds: [],
        citedSeedKeys: ['sync-1'],
        echoDetected: false,
      };
      writeFileSync(
        join(dir, runFileName('settings-sync', 'single-agent', 1)),
        JSON.stringify(sample),
      );
      expect(loadExistingRecords(dir)).toEqual([sample]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
