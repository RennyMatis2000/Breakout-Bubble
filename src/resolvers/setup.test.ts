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
      const path = String(call.route.value).split('?')[0] ?? '';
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
      const path = String(call.route.value).split('?')[0] ?? '';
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

  it('forwards trusted siteUrl and installContext from Forge context to seedDemo', async () => {
    const remoteUrls: string[] = [];
    let createdIssues = 0;
    const scenario = {
      id: 'settings-sync' as const,
      title: 'Settings sync',
      question: 'Ship?',
      personas: {
        alex: {
          displayName: 'Alex',
          role: 'PM',
          domain: 'product',
          card: { seedKey: 'c-a', title: 'Alex card', body: 'Role: PM' },
          history: [],
        },
        sam: {
          displayName: 'Sam',
          role: 'BE',
          domain: 'backend',
          card: { seedKey: 'c-s', title: 'Sam card', body: 'Role: BE' },
          history: [],
        },
      },
      workItem: { seedKey: 'm-1', summary: 'Main', description: 'Desc', issueType: 'Story' },
      objects: [
        {
          kind: 'page' as const,
          seedKey: 'p-1',
          persona: 'alex' as const,
          readers: ['alex', 'sam'] as const,
          title: 'Linked page',
          body: 'Page body',
          linkedToWorkItem: true,
        },
      ],
      plantedGaps: [],
    };
    const pages = new Map<string, { readonly id: string; readonly title: string }>();
    let nextPage = 500;
    const request: SeedRequest = (call) => {
      const path = String(call.route.value).split('?')[0] ?? '';
      if (call.product === 'jira') {
        if (path === '/rest/api/3/mypermissions') {
          return Promise.resolve({
            status: 200,
            body: { permissions: { ADMINISTER: { havePermission: true } } },
          });
        }
        if (path === '/rest/api/3/project/search') {
          return Promise.resolve({ status: 200, body: { values: [{ key: 'KAN' }] } });
        }
        if (path === '/rest/api/3/project/KAN') {
          return Promise.resolve({
            status: 200,
            body: { key: 'KAN', issueTypes: [{ name: 'Story', subtask: false }] },
          });
        }
        if (path === '/rest/api/3/issueLinkType') {
          return Promise.resolve({ status: 200, body: { issueLinkTypes: [{ name: 'Relates' }] } });
        }
        if (call.method === 'POST' && path === '/rest/api/3/search/jql') {
          return Promise.resolve({ status: 200, body: { isLast: true, issues: [] } });
        }
        if (call.method === 'POST' && path === '/rest/api/3/issue') {
          createdIssues += 1;
          return Promise.resolve({ status: 201, body: { id: '10001', key: 'KAN-1' } });
        }
        if (call.method === 'GET' && path === '/rest/api/3/issue/10001') {
          return Promise.resolve({
            status: 200,
            body: {
              id: '10001',
              key: 'KAN-1',
              fields: { summary: 'Main', issuelinks: [], comment: { total: 0, comments: [] } },
              properties: {
                breakoutbubble_seed: {
                  scenarioId: 'settings-sync',
                  seedKey: 'm-1',
                  persona: null,
                  readers: ['alex', 'sam'],
                },
              },
            },
          });
        }
        if (call.method === 'GET' && path === '/rest/api/3/issue/KAN-1/remotelink') {
          return Promise.resolve({ status: 200, body: [] });
        }
        if (call.method === 'POST' && path === '/rest/api/3/issue/KAN-1/remotelink') {
          const body = call.body as { readonly object: { readonly url: string } };
          remoteUrls.push(body.object.url);
          return Promise.resolve({ status: 201, body: { id: 1 } });
        }
      }
      if (call.product === 'confluence') {
        if (call.method === 'GET' && path === '/wiki/api/v2/spaces') {
          return Promise.resolve({
            status: 200,
            body: { results: [{ id: '1', key: 'BB', type: 'global', status: 'current' }] },
          });
        }
        if (call.method === 'GET' && path === '/wiki/rest/api/content/search') {
          return Promise.resolve({ status: 200, body: { results: [] } });
        }
        if (call.method === 'GET' && path === '/wiki/api/v2/spaces/1/pages') {
          return Promise.resolve({ status: 200, body: { results: [] } });
        }
        if (call.method === 'POST' && path === '/wiki/api/v2/pages') {
          const id = String(nextPage++);
          const body = call.body as { readonly title: string };
          pages.set(id, { id, title: body.title });
          return Promise.resolve({
            status: 200,
            body: { id, title: body.title, _links: { webui: `/spaces/BB/pages/${id}` } },
          });
        }
        if (call.method === 'GET' && /^\/wiki\/api\/v2\/pages\/\d+$/.test(path)) {
          const id = path.split('/').pop() ?? '';
          const entry = pages.get(id);
          return Promise.resolve(
            entry === undefined
              ? { status: 404, body: null }
              : {
                  status: 200,
                  body: {
                    id,
                    status: 'current',
                    title: entry.title,
                    _links: { webui: `/spaces/BB/pages/${id}` },
                  },
                },
          );
        }
        if (call.method === 'GET' && /^\/wiki\/api\/v2\/pages\/\d+\/properties$/.test(path)) {
          return Promise.resolve({ status: 200, body: { results: [] } });
        }
        if (call.method === 'POST' && /^\/wiki\/api\/v2\/pages\/\d+\/properties$/.test(path)) {
          return Promise.resolve({ status: 200, body: { id: '9' } });
        }
        if (call.method === 'GET' && /^\/wiki\/api\/v2\/pages\/\d+\/labels$/.test(path)) {
          return Promise.resolve({
            status: 200,
            body: { results: [{ name: 'breakout-bubble-card', prefix: 'global' }] },
          });
        }
        if (call.method === 'POST' && /^\/wiki\/rest\/api\/content\/\d+\/label$/.test(path)) {
          return Promise.resolve({ status: 200, body: { results: [] } });
        }
      }
      return Promise.resolve({ status: 404, body: null });
    };

    const handlers = createAdminHandlers(fakeRoutes({ routes: [], activeCheckSet: null }), {
      request,
      scenarios: [scenario],
      logger: silentLogger(),
      now: () => '2026-12-06T03:05:00.000Z',
    });
    const ctx = {
      accountId: 'acc-admin',
      installContext: 'ari:cloud:jira::site/setup-test-install',
      siteUrl: 'https://bb-jim-dev.atlassian.net',
    };
    const [first, second] = await Promise.all([handlers.setUpDemo(ctx), handlers.setUpDemo(ctx)]);
    expect(first.connectivity?.confluence).toBe('connected');
    expect(second.connectivity?.confluence).toBe('connected');
    expect(createdIssues).toBe(1);
    expect(remoteUrls[0]).toMatch(
      /^https:\/\/bb-jim-dev\.atlassian\.net\/wiki\/spaces\/BB\/pages\//,
    );
  });
});
