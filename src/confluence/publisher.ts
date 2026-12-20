import { assumeTrustedRoute, route } from '@forge/api';
import type { Route } from '@forge/api';
import { demoSpaceKeys } from '../domain';
import type { DecisionPage, PublishOutcome } from '../domain';
import { createLogger } from '../log';
import type { Logger } from '../log';
import {
  asRecord,
  asString,
  forgePublisherRequest,
  isOk,
  parsePageRecord,
  retryDelayOf,
  writeDecisionProperty,
} from './http';
import type { PublisherRequest, PublisherResponse, StoredConfluencePage } from './http';
import { renderDecisionPage } from './render';
import { updateDecisionPage } from './update';

/** Optional dependencies for `createDecisionPublisher`. */
export interface DecisionPublisherDeps {
  readonly request?: PublisherRequest;
  readonly logger?: Logger;
  readonly preferredSpaceKey?: string;
}

const maxSpacePages = 10;
const maxTitlePages = 10;

const isUnavailableStatus = (status: number): boolean =>
  status === 401 || status === 403 || status === 404;

const nextCursorPath = (body: unknown): string | null => {
  const next = asString(asRecord(asRecord(body)?.['_links'])?.['next']);
  if (next === null || next.trim() === '') return null;
  if (next.startsWith('/wiki/')) return next;
  if (next.startsWith('/api/v2/')) return `/wiki${next}`;
  return null;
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
  page: DecisionPage,
  logger: Logger,
): Promise<
  | { readonly kind: 'ok'; readonly spaceId: string; readonly baseUrl: string | null }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'error'; readonly code: string; readonly retryAfterSeconds: number }
> => {
  const byKeyQuery = new URLSearchParams({
    keys: preferredKeys.join(','),
    status: 'current',
    limit: String(preferredKeys.length),
  });
  let targetRoute: Route = route`/wiki/api/v2/spaces?${byKeyQuery}`;
  const spaces: { readonly id: string; readonly key: string }[] = [];
  let baseUrl: string | null = null;
  let listingAll = false;

  for (let pageIndex = 0; pageIndex < maxSpacePages; pageIndex += 1) {
    let response: PublisherResponse;
    try {
      response = await request({ product: 'confluence', method: 'GET', route: targetRoute });
    } catch {
      logger.warn('confluence.spaces.rejected', {
        collabId: page.collabId,
        workItemKey: page.workItemKey,
        errorCode: 'request-rejected',
      });
      return { kind: 'unavailable' };
    }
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
    if (!listingAll) {
      const byKey = preferredKeys
        .map((key) => spaces.find((space) => space.key.toUpperCase() === key.toUpperCase()))
        .find((space) => space !== undefined);
      if (byKey !== undefined) return { kind: 'ok', spaceId: byKey.id, baseUrl };
      spaces.length = 0;
      listingAll = true;
      targetRoute = route`/wiki/api/v2/spaces?type=global&status=current&limit=100`;
      continue;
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

/** Creates, adopts, or version-updates a Confluence decision page and links it from the Jira work item. */
export const createDecisionPublisher = (
  deps: DecisionPublisherDeps = {},
): { publish(page: DecisionPage): Promise<PublishOutcome> } => {
  const request = deps.request ?? forgePublisherRequest;
  const logger = deps.logger ?? createLogger();

  return {
    publish: async (page: DecisionPage): Promise<PublishOutcome> => {
      try {
        if (page.pageId !== null) {
          const updated = await updateDecisionPage(request, page.pageId, page, null, logger);
          if (updated.kind === 'error') {
            return {
              status: 'error',
              code: updated.code,
              retryAfterSeconds: updated.retryAfterSeconds,
            };
          }
          if (updated.kind === 'updated') {
            return await ensureLinkAndReturn(
              request,
              page,
              updated.page,
              updated.page.baseUrl,
              logger,
            );
          }
        }

        const projectKey = page.workItemKey.split('-')[0] ?? '';
        const configured = [
          ...(deps.preferredSpaceKey === undefined ? [] : [deps.preferredSpaceKey]),
          ...(projectKey === '' ? [] : [projectKey]),
        ];
        const preferred = page.demo ? [...demoSpaceKeys, ...configured] : configured;
        const space = await findTargetSpace(request, preferred, page, logger);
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
          const updated = await updateDecisionPage(
            request,
            lookup.page.id,
            page,
            space.baseUrl,
            logger,
          );
          if (updated.kind === 'error') {
            return {
              status: 'error',
              code: updated.code,
              retryAfterSeconds: updated.retryAfterSeconds,
            };
          }
          stored = updated.kind === 'updated' ? updated.page : lookup.page;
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

        return await ensureLinkAndReturn(request, page, stored, space.baseUrl, logger);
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
