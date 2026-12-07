import api, { assumeTrustedRoute, route } from '@forge/api';
import type { Route } from '@forge/api';
import type { DecisionPage, PublishOutcome } from '../domain';
import { createLogger } from '../log';
import type { Logger } from '../log';
import { decisionPropertyKey, renderDecisionPage } from './render';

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

/** Optional dependencies for `createDecisionPublisher`. */
export interface DecisionPublisherDeps {
  readonly request?: PublisherRequest;
  readonly logger?: Logger;
  readonly preferredSpaceKey?: string;
}

/** Normalised Confluence page record used across publish and update paths. */
export interface StoredConfluencePage {
  readonly id: string;
  readonly title: string;
  readonly version: number;
  readonly webui: string | null;
  readonly baseUrl: string | null;
  readonly bodyStorage: string | null;
}

const maxSpacePages = 10;
const maxTitlePages = 10;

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

const asString = (value: unknown): string | null => (typeof value === 'string' ? value : null);

const asPositiveInt = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;

const isOk = (status: number): boolean => status >= 200 && status < 300;

const isUnavailableStatus = (status: number): boolean =>
  status === 401 || status === 403 || status === 404;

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

const nextCursorPath = (body: unknown): string | null => {
  const next = asString(asRecord(asRecord(body)?.['_links'])?.['next']);
  if (next === null || next.trim() === '') return null;
  if (next.startsWith('/wiki/')) return next;
  if (next.startsWith('/api/v2/')) return `/wiki${next}`;
  return null;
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

const originOf = (value: string | null): string | null => {
  if (value === null || value.trim() === '') return null;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.origin : null;
  } catch {
    return null;
  }
};

/** Builds the display/remote-link URL for a published Confluence page. */
export const pageUrlOf = (page: StoredConfluencePage, tenantOrigin: string | null): string => {
  const wikiPath =
    page.webui !== null && page.webui.startsWith('/')
      ? page.webui.startsWith('/wiki/')
        ? page.webui
        : `/wiki${page.webui}`
      : `/wiki/pages/viewpage.action?pageId=${encodeURIComponent(page.id)}`;
  const origin = originOf(page.baseUrl) ?? originOf(tenantOrigin);
  return origin !== null ? `${origin}${wikiPath}` : wikiPath;
};

const resolveJiraOrigin = async (
  request: PublisherRequest,
  workItemKey: string,
): Promise<string | null> => {
  try {
    const response = await request({
      product: 'jira',
      method: 'GET',
      route: route`/rest/api/3/issue/${workItemKey}?fields=summary`,
    });
    if (!isOk(response.status)) return null;
    return originOf(asString(asRecord(response.body)?.['self']));
  } catch {
    return null;
  }
};

const findTargetSpace = async (
  request: PublisherRequest,
  preferredKeys: readonly string[],
): Promise<
  | { readonly kind: 'ok'; readonly spaceId: string; readonly baseUrl: string | null }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'error'; readonly code: string; readonly retryAfterSeconds: number }
> => {
  let targetRoute: Route = route`/wiki/api/v2/spaces?type=global&status=current&limit=100`;
  const spaces: { readonly id: string; readonly key: string }[] = [];
  let baseUrl: string | null = null;

  for (let pageIndex = 0; pageIndex < maxSpacePages; pageIndex += 1) {
    const response = await request({ product: 'confluence', method: 'GET', route: targetRoute });
    if (isUnavailableStatus(response.status)) return { kind: 'unavailable' };
    if (!isOk(response.status)) {
      return {
        kind: 'error',
        code: `confluence-spaces-http-${String(response.status)}`,
        retryAfterSeconds: retryDelayOf(response.status, response.retryAfter),
      };
    }
    const record = asRecord(response.body);
    baseUrl = baseUrl ?? asString(asRecord(record?.['_links'])?.['base']);
    const results = Array.isArray(record?.['results']) ? record['results'] : [];
    for (const item of results) {
      const space = asRecord(item);
      if (space === null) continue;
      const type = asString(space['type']);
      const status = asString(space['status']);
      const id = asString(space['id']);
      const key = asString(space['key']);
      if (type === 'personal' || (status !== null && status !== 'current')) continue;
      if (id !== null && id !== '' && key !== null) spaces.push({ id, key });
    }
    const next = nextCursorPath(response.body);
    if (next === null) break;
    targetRoute = assumeTrustedRoute(next);
  }

  for (const key of preferredKeys) {
    const match = spaces.find((space) => space.key.toUpperCase() === key.toUpperCase());
    if (match !== undefined) return { kind: 'ok', spaceId: match.id, baseUrl };
  }
  const first = spaces[0];
  return first === undefined ? { kind: 'unavailable' } : { kind: 'ok', spaceId: first.id, baseUrl };
};

const findPageByTitle = async (
  request: PublisherRequest,
  spaceId: string,
  title: string,
  baseUrl: string | null,
): Promise<
  | { readonly kind: 'found'; readonly page: StoredConfluencePage }
  | { readonly kind: 'missing' }
  | { readonly kind: 'error'; readonly code: string; readonly retryAfterSeconds: number }
> => {
  let targetRoute: Route = route`/wiki/api/v2/spaces/${spaceId}/pages?title=${title}&status=current&limit=25`;
  for (let pageIndex = 0; pageIndex < maxTitlePages; pageIndex += 1) {
    const response = await request({ product: 'confluence', method: 'GET', route: targetRoute });
    if (!isOk(response.status)) {
      return {
        kind: 'error',
        code: `confluence-search-http-${String(response.status)}`,
        retryAfterSeconds: retryDelayOf(response.status, response.retryAfter),
      };
    }
    const record = asRecord(response.body);
    const linksBase = asString(asRecord(record?.['_links'])?.['base']) ?? baseUrl;
    const results = Array.isArray(record?.['results']) ? record['results'] : [];
    for (const item of results) {
      const parsed = parsePageRecord(item, linksBase);
      if (parsed !== null && parsed.title === title) {
        return { kind: 'found', page: parsed };
      }
    }
    const next = nextCursorPath(response.body);
    if (next === null) break;
    targetRoute = assumeTrustedRoute(next);
  }
  return { kind: 'missing' };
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

const upsertRemoteLink = async (
  request: PublisherRequest,
  page: DecisionPage,
  absoluteUrl: string,
): Promise<
  | { readonly ok: true }
  | { readonly ok: false; readonly code: string; readonly retryAfterSeconds: number }
> => {
  const response = await request({
    product: 'jira',
    method: 'POST',
    route: route`/rest/api/3/issue/${page.workItemKey}/remotelink`,
    body: {
      globalId: page.collabId,
      object: {
        url: absoluteUrl,
        title: page.title,
        summary: `Breakout Bubble decision (v${String(page.collabVersion)})`,
      },
    },
  });
  if (!isOk(response.status)) {
    return {
      ok: false,
      code: `jira-remotelink-http-${String(response.status)}`,
      retryAfterSeconds: retryDelayOf(response.status, response.retryAfter),
    };
  }
  return { ok: true };
};

const ensureLinkAndReturn = async (
  request: PublisherRequest,
  page: DecisionPage,
  stored: StoredConfluencePage,
  fallbackBase: string | null,
  logger: Logger,
): Promise<PublishOutcome> => {
  let tenantOrigin = originOf(stored.baseUrl) ?? originOf(fallbackBase);
  if (tenantOrigin === null) {
    tenantOrigin = await resolveJiraOrigin(request, page.workItemKey);
  }
  const url = pageUrlOf(stored, tenantOrigin);
  if (url.startsWith('https://') || url.startsWith('http://')) {
    const linked = await upsertRemoteLink(request, page, url);
    if (!linked.ok) {
      logger.warn('confluence.remotelink.failed', {
        collabId: page.collabId,
        workItemKey: page.workItemKey,
        errorCode: linked.code,
      });
      return {
        status: 'error',
        code: linked.code,
        retryAfterSeconds: linked.retryAfterSeconds,
      };
    }
  }
  return {
    status: 'published',
    pageId: stored.id,
    pageVersion: stored.version,
    url,
  };
};

/** Creates or adopts a Confluence decision page (links only, withheld redacted) and links it from the Jira work item. */
export const createDecisionPublisher = (
  deps: DecisionPublisherDeps = {},
): { publish(page: DecisionPage): Promise<PublishOutcome> } => {
  const request = deps.request ?? forgePublisherRequest;
  const logger = deps.logger ?? createLogger();

  return {
    publish: async (page: DecisionPage): Promise<PublishOutcome> => {
      try {
        if (page.pageId !== null) {
          const existing = await getConfluencePage(request, page.pageId);
          if (existing.kind === 'error') {
            return {
              status: 'error',
              code: existing.code,
              retryAfterSeconds: existing.retryAfterSeconds,
            };
          }
          if (existing.kind === 'found') {
            return ensureLinkAndReturn(request, page, existing.page, existing.page.baseUrl, logger);
          }
        }

        const projectKey = page.workItemKey.split('-')[0] ?? '';
        const preferred = [
          ...(deps.preferredSpaceKey === undefined ? [] : [deps.preferredSpaceKey]),
          ...(projectKey === '' ? [] : [projectKey]),
        ];
        const space = await findTargetSpace(request, preferred);
        if (space.kind === 'unavailable') {
          return { status: 'skipped', reason: 'confluence-unavailable' };
        }
        if (space.kind === 'error') {
          return {
            status: 'error',
            code: space.code,
            retryAfterSeconds: space.retryAfterSeconds,
          };
        }

        const lookup = await findPageByTitle(request, space.spaceId, page.title, space.baseUrl);
        if (lookup.kind === 'error') {
          return {
            status: 'error',
            code: lookup.code,
            retryAfterSeconds: lookup.retryAfterSeconds,
          };
        }

        let stored: StoredConfluencePage;
        if (lookup.kind === 'found') {
          stored = lookup.page;
        } else {
          const bodyValue = renderDecisionPage(page);
          const created = await request({
            product: 'confluence',
            method: 'POST',
            route: route`/wiki/api/v2/pages`,
            body: {
              spaceId: space.spaceId,
              status: 'current',
              title: page.title,
              body: { representation: 'storage', value: bodyValue },
            },
          });
          if (isUnavailableStatus(created.status)) {
            return { status: 'skipped', reason: 'confluence-unavailable' };
          }
          if (created.status === 400 || created.status === 409) {
            const retried = await findPageByTitle(
              request,
              space.spaceId,
              page.title,
              space.baseUrl,
            );
            if (retried.kind === 'found') {
              stored = retried.page;
            } else {
              return {
                status: 'error',
                code: `confluence-create-http-${String(created.status)}`,
                retryAfterSeconds: retryDelayOf(created.status, created.retryAfter),
              };
            }
          } else if (!isOk(created.status)) {
            return {
              status: 'error',
              code: `confluence-create-http-${String(created.status)}`,
              retryAfterSeconds: retryDelayOf(created.status, created.retryAfter),
            };
          } else {
            const parsed = parsePageRecord(created.body, space.baseUrl);
            if (parsed === null) {
              return {
                status: 'error',
                code: 'confluence-create-malformed',
                retryAfterSeconds: 15,
              };
            }
            stored = parsed;
            await writeDecisionProperty(
              request,
              stored.id,
              page.collabId,
              page.collabVersion,
              logger,
            );
          }
        }

        return ensureLinkAndReturn(request, page, stored, space.baseUrl, logger);
      } catch {
        logger.warn('confluence.publish.rejected', {
          collabId: page.collabId,
          workItemKey: page.workItemKey,
        });
        return { status: 'error', code: 'confluence-request-rejected', retryAfterSeconds: 15 };
      }
    },
  };
};
