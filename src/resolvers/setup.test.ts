import { describe, expect, it } from 'vitest';
import type { ModelPing } from '../domain';
import { createLogger } from '../log';
import type { ModelRoutes } from '../model';
import type { SeedRequest } from '../seed';
import { createAdminHandlers } from './setup';

const samplePing: ModelPing = {
  routes: [
    { route: 'cloudflare', ok: true, latencyMs: 140, error: null },
    { route: 'groq', ok: false, latencyMs: null, error: 'missing-key' },
  ],
  activeCheckSet: 'held-gap',
};

const fakeRoutes = (ping: ModelPing = samplePing): ModelRoutes => ({
  call: () => Promise.reject(new Error('not used in admin tests')),
  ping: () => Promise.resolve(ping),
});

const silentLogger = () => createLogger(() => undefined);

describe('createAdminHandlers', () => {
  it('rejects calls without a signed-in account in Forge context', async () => {
    const request: SeedRequest = () => Promise.resolve({ status: 200, body: {} });
    const handlers = createAdminHandlers(fakeRoutes(), { request, logger: silentLogger() });
    await expect(handlers.getSetup({})).rejects.toThrow('signed-in account');
    await expect(handlers.setUpDemo(null)).rejects.toThrow('signed-in account');
  });

  it('assembles connectivity, active check set and admin flag on getSetup', async () => {
    const request: SeedRequest = (call) => {
      const path = String(call.route.value).split('?')[0];
      if (call.product === 'jira' && path === '/rest/api/3/mypermissions') {
        expect(call.as).toBe('user');
        return Promise.resolve({
          status: 200,
          body: { permissions: { ADMINISTER: { havePermission: true } } },
        });
      }
      if (call.product === 'confluence' && path === '/wiki/api/v2/spaces') {
        return Promise.resolve({
          status: 200,
          body: { results: [{ id: '1', key: 'BB', name: 'Breakout Bubble', status: 'current' }] },
        });
      }
      return Promise.resolve({ status: 404, body: null });
    };

    const handlers = createAdminHandlers(fakeRoutes(), {
      request,
      logger: silentLogger(),
      now: () => '2026-12-06T03:00:00.000Z',
    });
    const view = await handlers.getSetup({ accountId: 'acc-1' });
    expect(view).toEqual({
      canSetUp: true,
      lastRun: null,
      connectivity: {
        confluence: 'connected',
        routes: samplePing.routes,
        activeCheckSet: 'held-gap',
        checkedAt: '2026-12-06T03:00:00.000Z',
      },
    });
  });

  it('refuses writes and leaves lastRun null when a non-admin invokes setUpDemo', async () => {
    const methods: string[] = [];
    const request: SeedRequest = (call) => {
      methods.push(call.method);
      const path = String(call.route.value).split('?')[0];
      if (call.product === 'jira' && path === '/rest/api/3/mypermissions') {
        return Promise.resolve({
          status: 200,
          body: { permissions: { ADMINISTER: { havePermission: false } } },
        });
      }
      return Promise.resolve({ status: 404, body: null });
    };

    const handlers = createAdminHandlers(fakeRoutes(), {
      request,
      logger: silentLogger(),
      now: () => '2026-12-06T03:00:00.000Z',
    });
    const view = await handlers.setUpDemo({ accountId: 'acc-viewer' });
    expect(view.canSetUp).toBe(false);
    expect(view.lastRun).toBeNull();
    expect(view.connectivity?.confluence).toBe('not-installed');
    expect(methods.every((method) => method === 'GET')).toBe(true);
  });

  it('runs seedDemo and returns scenario counts for a Jira administrator', async () => {
    const request: SeedRequest = (call) => {
      const path = String(call.route.value).split('?')[0];
      if (call.product === 'jira' && path === '/rest/api/3/mypermissions') {
        return Promise.resolve({
          status: 200,
          body: { permissions: { ADMINISTER: { havePermission: true } } },
        });
      }
      if (call.product === 'jira' && path === '/rest/api/3/project/search') {
        return Promise.resolve({ status: 200, body: { values: [{ key: 'KAN' }] } });
      }
      if (call.product === 'jira' && path === '/rest/api/3/project/KAN') {
        return Promise.resolve({
          status: 200,
          body: { key: 'KAN', issueTypes: [{ name: 'Story', subtask: false }] },
        });
      }
      if (call.product === 'jira' && path === '/rest/api/3/issueLinkType') {
        return Promise.resolve({ status: 200, body: { issueLinkTypes: [] } });
      }
      return Promise.resolve({ status: 404, body: null });
    };

    const handlers = createAdminHandlers(fakeRoutes({ routes: [], activeCheckSet: null }), {
      request,
      scenarios: [],
      logger: silentLogger(),
      now: () => '2026-12-06T03:05:00.000Z',
    });
    const view = await handlers.setUpDemo({ accountId: 'acc-admin' });
    expect(view.canSetUp).toBe(true);
    expect(view.lastRun).toEqual({ ranAt: '2026-12-06T03:05:00.000Z', scenarios: [] });
    expect(view.connectivity?.checkedAt).toBe('2026-12-06T03:05:00.000Z');
  });
});
