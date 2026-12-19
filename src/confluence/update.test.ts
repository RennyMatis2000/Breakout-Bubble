import { describe, expect, it } from 'vitest';
import type { DecisionPage } from '../domain';
import { createLogger } from '../log';
import { createDecisionPublisher, decisionPropertyKey, renderDecisionPage } from './index';
import type { PublisherRequest } from './index';

const silentLogger = () => createLogger(() => undefined);

const makePage = (collabVersion: number, pageId: string | null = '777'): DecisionPage => ({
  collabId: 'collab-reopen',
  workItemKey: 'KAN-1',
  workItemSummary: 'Sync sidebar settings',
  title: 'KAN-1: Sync sidebar settings (collab-reopen)',
  collabVersion,
  pageId,
  replayed: false,
  demo: false,
  positions: {
    A: { seatName: 'Alex', stance: 'Ship now', claims: [] },
    B: { seatName: 'Sam', stance: 'Wait for load test', claims: [] },
  },
  gaps: [],
  decisions: [
    {
      title: 'Rollout timing',
      positions: { A: 'Ship now', B: 'Wait for load test' },
      choice: collabVersion > 5 ? 'B' : 'A',
      ownText: null,
      owner: 'Alex',
      decidedBy: 'Alex',
      reopenReason: collabVersion > 5 ? 'New latency spike found in staging.' : null,
    },
  ],
});

describe('updateDecisionPage (review-reopen)', () => {
  it('increments the existing Confluence page version after reopen without creating a duplicate', async () => {
    let pageVersion = 1;
    let storedCollabVersion = 5;
    let puts = 0;
    let posts = 0;
    let propVersion = 1;
    let capturedVersion = 0;
    let capturedBody = '';

    const request: PublisherRequest = (call) => {
      const path = String(call.route.value).split('?')[0] ?? '';
      if (
        call.product === 'confluence' &&
        call.method === 'POST' &&
        path === '/wiki/api/v2/pages'
      ) {
        posts += 1;
        return Promise.resolve({ status: 500, body: null });
      }
      if (
        call.product === 'confluence' &&
        call.method === 'GET' &&
        path === '/wiki/api/v2/pages/777'
      ) {
        return Promise.resolve({
          status: 200,
          body: {
            id: '777',
            title: makePage(storedCollabVersion).title,
            version: { number: pageVersion },
            body: { storage: { value: renderDecisionPage(makePage(storedCollabVersion)) } },
            _links: {
              base: 'https://bb-jim-dev.atlassian.net/wiki',
              webui: '/spaces/KAN/pages/777',
            },
          },
        });
      }
      if (
        call.product === 'confluence' &&
        call.method === 'GET' &&
        path === '/wiki/api/v2/pages/777/properties'
      ) {
        return Promise.resolve({
          status: 200,
          body: {
            results: [
              {
                id: 'prop-1',
                key: decisionPropertyKey,
                value: { collabId: 'collab-reopen', collabVersion: storedCollabVersion },
                version: { number: propVersion },
              },
            ],
          },
        });
      }
      if (
        call.product === 'confluence' &&
        call.method === 'PUT' &&
        path === '/wiki/api/v2/pages/777'
      ) {
        puts += 1;
        const body = call.body as {
          readonly version: { readonly number: number };
          readonly body: { readonly representation: string; readonly value: string };
        };
        capturedVersion = body.version.number;
        capturedBody = body.body.value;
        pageVersion = body.version.number;
        storedCollabVersion = 7;
        return Promise.resolve({
          status: 200,
          body: {
            id: '777',
            title: makePage(7).title,
            version: { number: pageVersion },
            _links: {
              base: 'https://bb-jim-dev.atlassian.net/wiki',
              webui: '/spaces/KAN/pages/777',
            },
          },
        });
      }
      if (
        call.product === 'confluence' &&
        call.method === 'PUT' &&
        path === '/wiki/api/v2/pages/777/properties/prop-1'
      ) {
        propVersion += 1;
        return Promise.resolve({ status: 200, body: { id: 'prop-1' } });
      }
      if (call.product === 'jira' && path === '/rest/api/3/issue/KAN-1/remotelink') {
        return Promise.resolve({ status: 200, body: { id: 1 } });
      }
      return Promise.resolve({ status: 404, body: null });
    };

    const publisher = createDecisionPublisher({ request, logger: silentLogger() });

    const skippedSame = await publisher.publish(makePage(5, '777'));
    expect(skippedSame).toEqual({
      status: 'published',
      pageId: '777',
      pageVersion: 1,
      url: 'https://bb-jim-dev.atlassian.net/wiki/spaces/KAN/pages/777',
    });
    expect(puts).toBe(0);

    const updated = await publisher.publish(makePage(7, '777'));
    expect(updated).toEqual({
      status: 'published',
      pageId: '777',
      pageVersion: 2,
      url: 'https://bb-jim-dev.atlassian.net/wiki/spaces/KAN/pages/777',
    });
    expect(puts).toBe(1);
    expect(posts).toBe(0);
    expect(capturedVersion).toBe(2);
    expect(capturedBody).toContain('New latency spike found in staging.');

    const redelivered = await publisher.publish(makePage(7, '777'));
    expect(redelivered).toMatchObject({ status: 'published', pageId: '777', pageVersion: 2 });
    expect(puts).toBe(1);
  });

  it('adopts a concurrent 409 update when the re-read page already shows the target collabVersion', async () => {
    let reads = 0;
    const request: PublisherRequest = (call) => {
      const path = String(call.route.value).split('?')[0] ?? '';
      if (
        call.product === 'confluence' &&
        call.method === 'GET' &&
        path === '/wiki/api/v2/pages/777'
      ) {
        reads += 1;
        const ver = reads === 1 ? 5 : 7;
        return Promise.resolve({
          status: 200,
          body: {
            id: '777',
            title: makePage(ver).title,
            version: { number: reads === 1 ? 1 : 2 },
            body: { storage: { value: renderDecisionPage(makePage(ver)) } },
            _links: {
              base: 'https://bb-jim-dev.atlassian.net/wiki',
              webui: '/spaces/KAN/pages/777',
            },
          },
        });
      }
      if (call.product === 'confluence' && path.endsWith('/properties')) {
        return Promise.resolve({ status: 200, body: { results: [] } });
      }
      if (
        call.product === 'confluence' &&
        call.method === 'PUT' &&
        path === '/wiki/api/v2/pages/777'
      ) {
        return Promise.resolve({ status: 409, body: null });
      }
      if (call.product === 'jira' && path === '/rest/api/3/issue/KAN-1/remotelink') {
        return Promise.resolve({ status: 200, body: { id: 1 } });
      }
      return Promise.resolve({ status: 404, body: null });
    };

    const publisher = createDecisionPublisher({ request, logger: silentLogger() });
    const outcome = await publisher.publish(makePage(7, '777'));
    expect(outcome).toEqual({
      status: 'published',
      pageId: '777',
      pageVersion: 2,
      url: 'https://bb-jim-dev.atlassian.net/wiki/spaces/KAN/pages/777',
    });
  });
});
