import { route } from '@forge/api';
import type { DecisionPage } from '../domain';
import type { Logger } from '../log';
import {
  asRecord,
  getConfluencePage,
  isOk,
  parsePageRecord,
  retryDelayOf,
  writeDecisionProperty,
} from './http';
import type { PublisherRequest, StoredConfluencePage } from './http';
import { decisionPropertyKey, readBodyCollabVersion, renderDecisionPage } from './render';

/** Result of updating an existing Confluence decision page to match `page.collabVersion`. */
export type UpdatePageResult =
  | { readonly kind: 'updated'; readonly page: StoredConfluencePage; readonly wrote: boolean }
  | { readonly kind: 'missing' }
  | { readonly kind: 'error'; readonly code: string; readonly retryAfterSeconds: number };

const readStoredCollabVersion = async (
  request: PublisherRequest,
  stored: StoredConfluencePage,
  collabId: string,
): Promise<number | null> => {
  try {
    const response = await request({
      product: 'confluence',
      method: 'GET',
      route: route`/wiki/api/v2/pages/${stored.id}/properties?key=${decisionPropertyKey}&limit=5`,
    });
    if (isOk(response.status)) {
      const results = Array.isArray(asRecord(response.body)?.['results'])
        ? (asRecord(response.body)?.['results'] as unknown[])
        : [];
      const match = results.map(asRecord).find((entry) => entry?.['key'] === decisionPropertyKey);
      const value = asRecord(match?.['value']);
      const propCollab = value?.['collabId'];
      const propVersion = value?.['collabVersion'];
      if (
        propCollab === collabId &&
        typeof propVersion === 'number' &&
        Number.isInteger(propVersion) &&
        propVersion > 0
      ) {
        return propVersion;
      }
    }
  } catch {
    return stored.bodyStorage === null ? null : readBodyCollabVersion(stored.bodyStorage, collabId);
  }
  return stored.bodyStorage === null ? null : readBodyCollabVersion(stored.bodyStorage, collabId);
};

/**
 * Updates an existing Confluence decision page as a new version (`current + 1`) when its stored
 * `collabVersion` trails `page.collabVersion`, or skips the write cleanly when already up to date.
 */
export const updateDecisionPage = async (
  request: PublisherRequest,
  pageId: string,
  page: DecisionPage,
  fallbackBase: string | null,
  logger: Logger,
): Promise<UpdatePageResult> => {
  const current = await getConfluencePage(request, pageId, true);
  if (current.kind === 'missing') return { kind: 'missing' };
  if (current.kind === 'error') return current;

  const existing = current.page;
  const recordedVersion = await readStoredCollabVersion(request, existing, page.collabId);
  if (recordedVersion !== null && recordedVersion >= page.collabVersion) {
    return { kind: 'updated', page: existing, wrote: false };
  }

  const nextVersion = existing.version + 1;
  const bodyValue = renderDecisionPage(page);
  const put = await request({
    product: 'confluence',
    method: 'PUT',
    route: route`/wiki/api/v2/pages/${existing.id}`,
    body: {
      id: existing.id,
      status: 'current',
      title: page.title,
      body: { representation: 'storage', value: bodyValue },
      version: {
        number: nextVersion,
        message: `Breakout Bubble decision update (v${String(page.collabVersion)})`,
      },
    },
  });

  if (put.status === 409) {
    const reread = await getConfluencePage(request, existing.id, true);
    if (reread.kind === 'found') {
      const latestVersion = await readStoredCollabVersion(request, reread.page, page.collabId);
      if (latestVersion !== null && latestVersion >= page.collabVersion) {
        return { kind: 'updated', page: reread.page, wrote: false };
      }
    }
    return {
      kind: 'error',
      code: 'confluence-update-http-409',
      retryAfterSeconds: retryDelayOf(put.status, put.retryAfter),
    };
  }

  if (!isOk(put.status)) {
    return {
      kind: 'error',
      code: `confluence-update-http-${String(put.status)}`,
      retryAfterSeconds: retryDelayOf(put.status, put.retryAfter),
    };
  }

  const parsed = parsePageRecord(put.body, existing.baseUrl ?? fallbackBase) ?? {
    ...existing,
    title: page.title,
    version: nextVersion,
    bodyStorage: bodyValue,
  };
  await writeDecisionProperty(request, parsed.id, page.collabId, page.collabVersion, logger);
  return { kind: 'updated', page: parsed, wrote: true };
};
