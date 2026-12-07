import api, { route } from '@forge/api';
import type { Route } from '@forge/api';
import type { Logger } from '../log';
import { decisionPropertyKey } from './render';

/** One REST call made by the Confluence decision publisher. */
export interface PublisherCall {
  readonly product: 'jira' | 'confluence';
  readonly method: 'GET' | 'POST' | 'PUT';
  readonly route: Route;
  readonly body?: unknown;
}

/** Parsed REST response returned to the decision publisher. */
export interface PublisherResponse {
  readonly status: number;
  readonly body: unknown;
  readonly retryAfter?: string | null;
}

/** Injectable REST port: Forge `asApp()` in production, a fake in unit tests. */
export type PublisherRequest = (call: PublisherCall) => Promise<PublisherResponse>;

/** Normalised Confluence page record used across publish and update paths. */
export interface StoredConfluencePage {
  readonly id: string;
  readonly title: string;
  readonly version: number;
  readonly webui: string | null;
  readonly baseUrl: string | null;
  readonly bodyStorage: string | null;
}

const parseJson = (raw: string): unknown => {
  if (raw === '') return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
};

/** Default Forge `asApp()` REST adapter for `DecisionPublisher`. */
export const forgePublisherRequest: PublisherRequest = async ({
  product,
  method,
  route: target,
  body,
}) => {
  const init = {
    method,
    headers: {
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
  const response =
    product === 'jira'
      ? await api.asApp().requestJira(target, init)
      : await api.asApp().requestConfluence(target, init);
  return {
    status: response.status,
    body: parseJson(await response.text()),
    retryAfter: response.headers.get('retry-after'),
  };
};

/** Narrowing helper returning a plain record or null. */
export const asRecord = (value: unknown): Readonly<Record<string, unknown>> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/** Narrowing helper returning a string or null. */
export const asString = (value: unknown): string | null =>
  typeof value === 'string' ? value : null;

/** Narrowing helper returning a positive integer or null. */
export const asPositiveInt = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;

/** Whether an HTTP status code is 2xx. */
export const isOk = (status: number): boolean => status >= 200 && status < 300;

/** Parses `Retry-After` header seconds into a bounded delay. */
export const retryDelayOf = (status: number, retryAfter?: string | null): number => {
  if (typeof retryAfter === 'string' && retryAfter.trim() !== '') {
    const numeric = Number(retryAfter.trim());
    if (Number.isFinite(numeric) && numeric > 0) {
      return Math.min(300, Math.max(1, Math.ceil(numeric)));
    }
    const atMs = Date.parse(retryAfter);
    if (!Number.isNaN(atMs)) {
      const diff = Math.ceil((atMs - Date.now()) / 1000);
      return Math.min(300, Math.max(1, diff));
    }
  }
  return status === 429 ? 30 : 15;
};

/** Extracts a `StoredConfluencePage` from a Confluence v2 page response object. */
export const parsePageRecord = (
  raw: unknown,
  fallbackBase: string | null = null,
): StoredConfluencePage | null => {
  const record = asRecord(raw);
  if (record === null) return null;
  const id = asString(record['id']);
  const title = asString(record['title']);
  if (id === null || id.trim() === '' || title === null) return null;
  const version = asPositiveInt(asRecord(record['version'])?.['number']) ?? 1;
  const links = asRecord(record['_links']);
  const webui = asString(links?.['webui']);
  const baseUrl = asString(links?.['base']) ?? fallbackBase;
  const bodyStorage = asString(asRecord(asRecord(record['body'])?.['storage'])?.['value']);
  return { id: id.trim(), title, version, webui, baseUrl, bodyStorage };
};

/** Reads one Confluence v2 page by id, optionally including storage-format body. */
export const getConfluencePage = async (
  request: PublisherRequest,
  pageId: string,
  includeBody = false,
): Promise<
  | { readonly kind: 'found'; readonly page: StoredConfluencePage }
  | { readonly kind: 'missing' }
  | { readonly kind: 'error'; readonly code: string; readonly retryAfterSeconds: number }
> => {
  const targetRoute = includeBody
    ? route`/wiki/api/v2/pages/${pageId}?body-format=storage`
    : route`/wiki/api/v2/pages/${pageId}`;
  const response = await request({ product: 'confluence', method: 'GET', route: targetRoute });
  if (response.status === 404) return { kind: 'missing' };
  if (!isOk(response.status)) {
    return {
      kind: 'error',
      code: `confluence-get-http-${String(response.status)}`,
      retryAfterSeconds: retryDelayOf(response.status, response.retryAfter),
    };
  }
  const parsed = parsePageRecord(response.body);
  return parsed === null
    ? { kind: 'error', code: 'confluence-get-malformed', retryAfterSeconds: 15 }
    : { kind: 'found', page: parsed };
};

/** Upserts the `breakoutbubble_decision` content property recording the published collab version. */
export const writeDecisionProperty = async (
  request: PublisherRequest,
  pageId: string,
  collabId: string,
  collabVersion: number,
  logger: Logger,
): Promise<void> => {
  try {
    const list = await request({
      product: 'confluence',
      method: 'GET',
      route: route`/wiki/api/v2/pages/${pageId}/properties?key=${decisionPropertyKey}&limit=5`,
    });
    if (!isOk(list.status)) return;
    const results = Array.isArray(asRecord(list.body)?.['results'])
      ? (asRecord(list.body)?.['results'] as unknown[])
      : [];
    const existing = results.map(asRecord).find((entry) => entry?.['key'] === decisionPropertyKey);
    const value = { collabId, collabVersion };
    if (existing !== undefined && existing !== null) {
      const propId = asString(existing['id']);
      const propVersion = asPositiveInt(asRecord(existing['version'])?.['number']) ?? 1;
      if (propId !== null) {
        await request({
          product: 'confluence',
          method: 'PUT',
          route: route`/wiki/api/v2/pages/${pageId}/properties/${propId}`,
          body: {
            key: decisionPropertyKey,
            value,
            version: { number: propVersion + 1 },
          },
        });
      }
      return;
    }
    await request({
      product: 'confluence',
      method: 'POST',
      route: route`/wiki/api/v2/pages/${pageId}/properties`,
      body: { key: decisionPropertyKey, value },
    });
  } catch {
    logger.warn('confluence.property.failed', { collabId, version: collabVersion });
  }
};
