import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { appId, isAppError, isAppUrl } from './forge-errors';

const site = 'https://breakoutbubble.atlassian.net';
const appResource =
  'https://0a1b2c3d-4e5f.cdn.prod.atlassian-dev.net/84ef0db4-1683-48c0-92b9-f91c99262da1/panel/index.js';
const otherAppResource =
  'https://0a1b2c3d-4e5f.cdn.prod.atlassian-dev.net/00000000-0000-4000-8000-000000000002/panel/index.js';

describe('appId', () => {
  it("is the id in manifest.yml's app.id", () => {
    const manifest = parse(readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8')) as {
      app: { id: string };
    };
    expect(manifest.app.id).toBe(`ari:cloud:ecosystem::app/${appId}`);
  });
});

describe('isAppUrl', () => {
  it('rejects the site host and its REST calls', () => {
    expect(isAppUrl(`${site}/browse/KAN-1`)).toBe(false);
    expect(
      isAppUrl(`${site}/rest/api/3/user/properties/CROSS_JOIN_NUDGES_JIRA_TO_JPD?accountId=1`),
    ).toBe(false);
  });

  it('rejects hosts that only look like a Forge host', () => {
    expect(isAppUrl('https://atlassian-dev.net.example.com/index.js')).toBe(false);
    expect(isAppUrl('https://notatlassian-dev.net/index.js')).toBe(false);
    expect(isAppUrl(`${site}/?next=https://x.cdn.prod.atlassian-dev.net/index.js`)).toBe(false);
    expect(isAppUrl('')).toBe(false);
  });

  it("rejects another app's resources and Forge's shared files", () => {
    expect(isAppUrl(otherAppResource)).toBe(false);
    expect(isAppUrl('https://forge.cdn.prod.atlassian-dev.net/global-bridge.js')).toBe(false);
    expect(isAppUrl(`https://forge.cdn.prod.atlassian-dev.net/global-bridge.js?app=${appId}`)).toBe(
      false,
    );
  });

  it("accepts a resource on Forge's app hosts", () => {
    expect(isAppUrl(appResource)).toBe(true);
  });
});

describe('isAppError', () => {
  it("ignores the site's own errors, whatever their text says", () => {
    expect(
      isAppError(
        `${site}/rest/api/3/user/properties/CROSS_JOIN_NUDGES_JIRA_TO_JPD?accountId=1`,
        'Failed to load resource: the server responded with a status of 404 ()',
      ),
    ).toBe(false);
    expect(isAppError(`${site}/s/batch.js`, 'Forge bridge: breakout panel slow to respond')).toBe(
      false,
    );
  });

  it("ignores another app's error and a site error that only mentions an app resource", () => {
    expect(isAppError(otherAppResource, 'render failed')).toBe(false);
    expect(isAppError(`${site}/s/batch.js`, `Unused resource ${otherAppResource}`)).toBe(false);
    expect(isAppError(`${site}/s/batch.js`, `Unused resource ${appResource}`)).toBe(false);
    expect(
      isAppError(
        '',
        `TypeError: failed to load ${appResource}\n    at load (${site}/s/batch.js:4:10)`,
      ),
    ).toBe(false);
  });

  it('counts an error whose source or stack is on an app host', () => {
    expect(isAppError(appResource, 'Uncaught TypeError: view is undefined')).toBe(true);
    expect(
      isAppError('', `TypeError: view is undefined\n    at render (${appResource}:1:2048)`),
    ).toBe(true);
  });
});
