import { describe, expect, it } from 'vitest';
import type { DecisionPage } from '../domain';
import { createLogger } from '../log';
import {
  createDecisionPublisher,
  decisionPropertyKey,
  readBodyCollabVersion,
  renderDecisionPage,
} from './index';
import type { PublisherCall, PublisherRequest } from './index';

const silentLogger = () => createLogger(() => undefined);

const samplePage = (overrides: Partial<DecisionPage> = {}): DecisionPage => ({
  collabId: 'collab-42',
  workItemKey: 'KAN-1',
  workItemSummary: 'Sync sidebar settings <across> devices',
  title: 'KAN-1: Sync sidebar settings (collab-42)',
  collabVersion: 5,
  pageId: null,
  replayed: false,
  demo: true,
  positions: {
    A: {
      seatName: 'Alex',
      stance: 'Ship behind a feature flag',
      claims: [
        {
          visibility: 'visible',
          text: 'Customers requested cross-device sync.',
          citations: [
            {
              objectId: 'confluence:1001',
              title: 'Settings sync PRD',
              url: 'https://bb-jim-dev.atlassian.net/wiki/spaces/KAN/pages/1001',
            },
          ],
        },
        { visibility: 'withheld' },
      ],
    },
    B: {
      seatName: 'Sam',
      stance: 'Defer until load testing completes',
      claims: [
        {
          visibility: 'visible',
          text: 'Write amplification spikes under burst traffic.',
          citations: [
            {
              objectId: 'jira-comment:2001',
              title: 'Unsafe script link',
              url: 'javascript:alert(1)',
            },
          ],
        },
      ],
    },
  },
  gaps: [
    {
      visibility: 'visible',
      caughtBy: 'Sam',
      text: 'No storage cost budget attached.',
      status: 'decided',
      citations: [
        {
          objectId: 'jira:KAN-4',
          title: 'Storage estimate',
          url: '/browse/KAN-4',
        },
      ],
    },
    { visibility: 'withheld' },
  ],
  decisions: [
    {
      title: 'Rollout timing',
      positions: {
        A: 'Ship behind a flag',
        B: 'Defer pending load test',
      },
      choice: 'own',
      ownText: 'Ship internal dogfood first.',
      owner: 'Alex',
      decidedBy: 'Alex',
      reopenReason: null,
    },
  ],
  ...overrides,
});

describe('src/confluence', () => {
  it('renders Confluence storage format with links only, XML escaping, safe hrefs and withheld redaction', () => {
    const html = renderDecisionPage(samplePage({ replayed: true }));
    expect(html).toContain('&lt;across&gt;');
    expect(html).toContain('Recorded replay');
    expect(html).toContain(
      '<a href="https://bb-jim-dev.atlassian.net/wiki/spaces/KAN/pages/1001">Settings sync PRD</a>',
    );
    expect(html).toContain('<a href="/browse/KAN-4">Storage estimate</a>');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('<span>Unsafe script link</span>');
    expect(html).toContain('<li><em>withheld</em></li>');
    expect(html).toContain('<strong>caught by Sam</strong> [decided]');
    expect(html).toContain('Own decision: Ship internal dogfood first.');
    expect(readBodyCollabVersion(html, 'collab-42')).toBe(5);
    expect(readBodyCollabVersion(html, 'other-collab')).toBeNull();
  });

  it('creates a Confluence page, records metadata property and upserts Jira remote link keyed by collabId', async () => {
    const calls: PublisherCall[] = [];
    const request: PublisherRequest = (call) => {
      calls.push(call);
      const path = String(call.route.value).split('?')[0] ?? '';
      if (
        call.product === 'confluence' &&
        call.method === 'GET' &&
        path === '/wiki/api/v2/spaces'
      ) {
        return Promise.resolve({
          status: 200,
          body: {
            results: [
              { id: '1', key: '~me', type: 'personal', status: 'current' },
              { id: '2', key: 'KAN', type: 'global', status: 'current' },
            ],
            _links: { base: 'https://bb-jim-dev.atlassian.net/wiki' },
          },
        });
      }
      if (
        call.product === 'confluence' &&
        call.method === 'GET' &&
        path === '/wiki/api/v2/spaces/2/pages'
      ) {
        return Promise.resolve({ status: 200, body: { results: [] } });
      }
      if (
        call.product === 'confluence' &&
        call.method === 'POST' &&
        path === '/wiki/api/v2/pages'
      ) {
        return Promise.resolve({
          status: 200,
          body: {
            id: '777',
            title: samplePage().title,
            version: { number: 1 },
            _links: { webui: '/spaces/KAN/pages/777' },
          },
        });
      }
      if (
        call.product === 'confluence' &&
        call.method === 'GET' &&
        path === '/wiki/api/v2/pages/777/properties'
      ) {
        return Promise.resolve({ status: 200, body: { results: [] } });
      }
      if (
        call.product === 'confluence' &&
        call.method === 'POST' &&
        path === '/wiki/api/v2/pages/777/properties'
      ) {
        return Promise.resolve({ status: 200, body: { id: 'p-1' } });
      }
      if (
        call.product === 'jira' &&
        call.method === 'POST' &&
        path === '/rest/api/3/issue/KAN-1/remotelink'
      ) {
        return Promise.resolve({ status: 201, body: { id: 99 } });
      }
      return Promise.resolve({ status: 404, body: null });
    };

    const publisher = createDecisionPublisher({ request, logger: silentLogger() });
    const outcome = await publisher.publish(samplePage());
    expect(outcome).toEqual({
      status: 'published',
      pageId: '777',
      pageVersion: 1,
      url: 'https://bb-jim-dev.atlassian.net/wiki/spaces/KAN/pages/777',
    });

    const remoteCall = calls.find((c) => String(c.route.value).includes('/remotelink'));
    expect(remoteCall?.body).toMatchObject({
      globalId: 'collab-42',
      object: {
        url: 'https://bb-jim-dev.atlassian.net/wiki/spaces/KAN/pages/777',
        title: samplePage().title,
      },
    });
    const propCall = calls.find(
      (c) => c.method === 'POST' && String(c.route.value).includes('/properties'),
    );
    expect(propCall?.body).toEqual({
      key: decisionPropertyKey,
      value: { collabId: 'collab-42', collabVersion: 5 },
    });
  });

  it('adopts an existing page with the same fixed title without creating a duplicate', async () => {
    let creates = 0;
    const request: PublisherRequest = (call) => {
      const path = String(call.route.value).split('?')[0] ?? '';
      if (call.product === 'confluence' && path === '/wiki/api/v2/spaces') {
        return Promise.resolve({
          status: 200,
          body: { results: [{ id: '2', key: 'KAN', type: 'global', status: 'current' }] },
        });
      }
      if (call.product === 'confluence' && path === '/wiki/api/v2/spaces/2/pages') {
        return Promise.resolve({
          status: 200,
          body: {
            results: [
              {
                id: '505',
                title: samplePage().title,
                version: { number: 2 },
                _links: { webui: '/spaces/KAN/pages/505' },
              },
            ],
          },
        });
      }
      if (
        call.product === 'confluence' &&
        call.method === 'POST' &&
        path === '/wiki/api/v2/pages'
      ) {
        creates += 1;
        return Promise.resolve({ status: 500, body: null });
      }
      if (call.product === 'jira' && call.method === 'GET' && path === '/rest/api/3/issue/KAN-1') {
        return Promise.resolve({
          status: 200,
          body: { self: 'https://bb-jim-dev.atlassian.net/rest/api/3/issue/10001' },
        });
      }
      if (call.product === 'jira' && path === '/rest/api/3/issue/KAN-1/remotelink') {
        return Promise.resolve({ status: 200, body: { id: 1 } });
      }
      return Promise.resolve({ status: 404, body: null });
    };

    const publisher = createDecisionPublisher({ request, logger: silentLogger() });
    const outcome = await publisher.publish(samplePage());
    expect(creates).toBe(0);
    expect(outcome).toEqual({
      status: 'published',
      pageId: '505',
      pageVersion: 2,
      url: 'https://bb-jim-dev.atlassian.net/wiki/spaces/KAN/pages/505',
    });
  });

  it.each([
    { demo: true, keys: 'BBDEMO,BB,KAN', spaceId: '9' },
    { demo: false, keys: 'KAN', spaceId: '2' },
  ])(
    'writes a demo page to the demo space found by key whatever its type, and a real one to the project space (demo $demo)',
    async ({ demo, keys: expectedKeys, spaceId }) => {
      const spaceQueries: string[] = [];
      const request: PublisherRequest = (call) => {
        const [path = '', query = ''] = String(call.route.value).split('?');
        if (call.product === 'confluence' && path === '/wiki/api/v2/spaces') {
          spaceQueries.push(query);
          const all = [
            { id: '2', key: 'KAN', type: 'global', status: 'current' },
            { id: '9', key: 'BB', type: 'collaboration', status: 'current' },
          ];
          const keys = new URLSearchParams(query).get('keys')?.split(',');
          return Promise.resolve({
            status: 200,
            body: {
              results: all.filter((space) => keys === undefined || keys.includes(space.key)),
            },
          });
        }
        if (call.product === 'confluence' && path === `/wiki/api/v2/spaces/${spaceId}/pages`) {
          return Promise.resolve({
            status: 200,
            body: {
              results: [
                {
                  id: '909',
                  title: samplePage().title,
                  version: { number: 1 },
                  _links: { webui: '/spaces/BB/pages/909' },
                },
              ],
            },
          });
        }
        if (
          call.product === 'jira' &&
          call.method === 'GET' &&
          path === '/rest/api/3/issue/KAN-1'
        ) {
          return Promise.resolve({
            status: 200,
            body: { self: 'https://bb-jim-dev.atlassian.net/rest/api/3/issue/10001' },
          });
        }
        if (call.product === 'jira' && path === '/rest/api/3/issue/KAN-1/remotelink') {
          return Promise.resolve({ status: 200, body: { id: 1 } });
        }
        return Promise.resolve({ status: 404, body: null });
      };

      const outcome = await createDecisionPublisher({ request, logger: silentLogger() }).publish(
        samplePage({ demo }),
      );
      expect(outcome).toMatchObject({ status: 'published', pageId: '909' });
      expect(spaceQueries).toHaveLength(1);
      expect(new URLSearchParams(spaceQueries[0]).get('keys')).toBe(expectedKeys);
    },
  );

  it('reports skipped when Confluence is absent or has only personal spaces', async () => {
    const absent = createDecisionPublisher({
      request: () => Promise.resolve({ status: 404, body: null }),
      logger: silentLogger(),
    });
    expect(await absent.publish(samplePage())).toEqual({
      status: 'skipped',
      reason: 'confluence-unavailable',
    });

    const personalOnly = createDecisionPublisher({
      request: () =>
        Promise.resolve({
          status: 200,
          body: { results: [{ id: '1', key: '~me', type: 'personal', status: 'current' }] },
        }),
      logger: silentLogger(),
    });
    expect(await personalOnly.publish(samplePage())).toEqual({
      status: 'skipped',
      reason: 'confluence-unavailable',
    });
  });

  it('returns retryable error outcome with Retry-After delay on Confluence 429 or 5xx', async () => {
    const rateLimited = createDecisionPublisher({
      request: () => Promise.resolve({ status: 429, body: null, retryAfter: '45' }),
      logger: silentLogger(),
    });
    expect(await rateLimited.publish(samplePage())).toEqual({
      status: 'error',
      code: 'confluence-spaces-http-429',
      retryAfterSeconds: 45,
    });
  });

  it('reports skipped with a warn log when the Confluence space probe rejects', async () => {
    const logs: { readonly level: string; readonly line: string }[] = [];
    const publisher = createDecisionPublisher({
      request: () => Promise.reject(new Error('confluence product unavailable')),
      logger: createLogger((level, line) => {
        logs.push({ level, line });
      }),
    });
    expect(await publisher.publish(samplePage())).toEqual({
      status: 'skipped',
      reason: 'confluence-unavailable',
    });
    expect(logs).toContainEqual(
      expect.objectContaining({
        level: 'warn',
        line: expect.stringContaining('"event":"confluence.spaces.rejected"') as string,
      }),
    );
  });

  it('returns retryable error when the Jira remote link write rejects after page creation', async () => {
    const logs: { readonly level: string; readonly line: string }[] = [];
    const request: PublisherRequest = (call) => {
      const path = String(call.route.value).split('?')[0] ?? '';
      if (
        call.product === 'confluence' &&
        call.method === 'GET' &&
        path === '/wiki/api/v2/spaces'
      ) {
        return Promise.resolve({
          status: 200,
          body: {
            results: [{ id: '2', key: 'KAN', type: 'global', status: 'current' }],
            _links: { base: 'https://bb-jim-dev.atlassian.net/wiki' },
          },
        });
      }
      if (
        call.product === 'confluence' &&
        call.method === 'GET' &&
        path === '/wiki/api/v2/spaces/2/pages'
      ) {
        return Promise.resolve({ status: 200, body: { results: [] } });
      }
      if (
        call.product === 'confluence' &&
        call.method === 'POST' &&
        path === '/wiki/api/v2/pages'
      ) {
        return Promise.resolve({
          status: 200,
          body: {
            id: '777',
            title: samplePage().title,
            version: { number: 1 },
            _links: { webui: '/spaces/KAN/pages/777' },
          },
        });
      }
      if (
        call.product === 'confluence' &&
        call.method === 'GET' &&
        path === '/wiki/api/v2/pages/777/properties'
      ) {
        return Promise.resolve({ status: 200, body: { results: [] } });
      }
      if (
        call.product === 'confluence' &&
        call.method === 'POST' &&
        path === '/wiki/api/v2/pages/777/properties'
      ) {
        return Promise.resolve({ status: 200, body: { id: 'p-1' } });
      }
      if (
        call.product === 'jira' &&
        call.method === 'POST' &&
        path === '/rest/api/3/issue/KAN-1/remotelink'
      ) {
        return Promise.reject(new Error('jira remotelink failed'));
      }
      return Promise.resolve({ status: 404, body: null });
    };

    const publisher = createDecisionPublisher({
      request,
      logger: createLogger((level, line) => {
        logs.push({ level, line });
      }),
    });
    expect(await publisher.publish(samplePage())).toEqual({
      status: 'error',
      code: 'confluence-request-rejected',
      retryAfterSeconds: 15,
    });
    expect(logs).toContainEqual(
      expect.objectContaining({
        level: 'warn',
        line: expect.stringContaining('"event":"confluence.publish.rejected"') as string,
      }),
    );
  });
});
