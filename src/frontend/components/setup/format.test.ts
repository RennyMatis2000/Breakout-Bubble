import { describe, expect, it } from 'vitest';
import type { SetupView } from '../../../domain';
import { describeConfluence, describeRoute, hasLiveRoute, summarizeRun } from './format';

describe('setup page view formatting', () => {
  it('maps each Confluence status to a clear label and semantic appearance', () => {
    expect(describeConfluence('connected')).toMatchObject({
      label: 'connected',
      appearance: 'success',
    });
    expect(describeConfluence('not-installed')).toMatchObject({
      label: 'not-installed',
      appearance: 'moved',
    });
    expect(describeConfluence('error')).toMatchObject({ label: 'error', appearance: 'removed' });
    expect(describeConfluence(undefined)).toMatchObject({
      label: 'not checked',
      appearance: 'default',
    });
  });

  it('formats live and failing model route pings', () => {
    expect(describeRoute({ route: 'cloudflare', ok: true, latencyMs: 128.6, error: null })).toEqual(
      {
        name: 'Cloudflare Workers AI (primary)',
        label: 'answers',
        appearance: 'success',
        latency: '129 ms',
      },
    );
    expect(
      describeRoute({ route: 'groq', ok: false, latencyMs: null, error: 'missing-key' }),
    ).toEqual({
      name: 'Groq (fallback)',
      label: 'missing-key',
      appearance: 'removed',
      latency: '—',
    });
  });

  it('distinguishes first-run creation from idempotent zero-change re-runs', () => {
    const first = summarizeRun([
      {
        scenarioId: 'settings-sync',
        title: 'Settings sync',
        workItemKey: 'KAN-10',
        created: 10,
        unchanged: 0,
      },
    ]);
    expect(first.allUnchanged).toBe(false);
    expect(first.created).toBe(10);
    expect(first.summary).toContain('Created 10');

    const second = summarizeRun([
      {
        scenarioId: 'settings-sync',
        title: 'Settings sync',
        workItemKey: 'KAN-10',
        created: 0,
        unchanged: 10,
      },
      {
        scenarioId: 'api-v1-retirement',
        title: 'Retiring API v1',
        workItemKey: 'KAN-12',
        created: 0,
        unchanged: 10,
      },
    ]);
    expect(second.allUnchanged).toBe(true);
    expect(second.unchanged).toBe(20);
    expect(second.summary).toContain('Already up to date: 0 created, 20 unchanged');
  });

  it('detects whether at least one live route answers', () => {
    const down: SetupView = {
      canSetUp: true,
      lastRun: null,
      connectivity: {
        confluence: 'connected',
        routes: [{ route: 'cloudflare', ok: false, latencyMs: null, error: 'missing-key' }],
        activeCheckSet: null,
        checkedAt: '2026-12-06T03:00:00.000Z',
      },
    };
    expect(hasLiveRoute(down)).toBe(false);
    expect(
      hasLiveRoute({
        ...down,
        connectivity: {
          ...(down.connectivity as NonNullable<SetupView['connectivity']>),
          routes: [{ route: 'cloudflare', ok: true, latencyMs: 50, error: null }],
        },
      }),
    ).toBe(true);
  });
});
