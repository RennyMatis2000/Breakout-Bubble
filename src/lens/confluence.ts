import { route } from '@forge/api';
import { seedTagKey } from '../domain';
import type { LensActor, LensResponse, Rest } from './rest';
import { chunks, field, isNumericId, isOk, list, storageText, text } from './rest';

/** The bounds of every Confluence search. */
export const confluenceLimits = { pageSize: 100, scenarioPages: 3 } as const;

/** One Confluence page a search returned. */
export interface PageRead {
  readonly id: string;
  readonly title: string;
  readonly excerpt: string;
  readonly sourceUrl: string;
  /** The raw value of its seed tag content property, or undefined when it has none or was not asked for. */
  readonly seedTag: unknown;
}

/**
 * What a CQL search found: the pages, Confluence absent (no Confluence on the site, or the API
 * answered 401, 403 or 404), or another failure.
 */
export type SearchOutcome =
  | { readonly kind: 'found'; readonly pages: readonly PageRead[] }
  | { readonly kind: 'absent'; readonly code: string }
  | { readonly kind: 'failed'; readonly code: string };

const absentStatuses: ReadonlySet<number> = new Set([401, 403, 404]);

const pageOf = (content: unknown): PageRead | null => {
  const id = text(field(content, 'id'));
  if (!isNumericId(id) || field(content, 'type') !== 'page') return null;
  const webui = text(field(field(content, '_links'), 'webui'));
  return {
    id,
    title: text(field(content, 'title')) ?? id,
    excerpt: storageText(field(field(field(content, 'body'), 'storage'), 'value')),
    sourceUrl: webui?.startsWith('/') === true ? `/wiki${webui}` : `/wiki/pages/${id}`,
    seedTag: field(field(field(field(content, 'metadata'), 'properties'), seedTagKey), 'value'),
  };
};

const cursorOf = (body: unknown): string | null => {
  const next = text(field(field(body, '_links'), 'next'));
  const query = next?.split('?')[1];
  return query === undefined ? null : new URLSearchParams(query).get('cursor');
};

/** Runs one CQL content search, as the app or the present user, over at most `pages` result pages of `limit` results, expanding `expand` on each; it never throws. */
export const searchPages = async (
  rest: Rest,
  as: LensActor,
  cql: string,
  expand: string,
  pages = 1,
  limit: number = confluenceLimits.pageSize,
): Promise<SearchOutcome> => {
  const found: PageRead[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < pages; page += 1) {
    const query = new URLSearchParams({
      cql,
      limit: String(limit),
      ...(expand === '' ? {} : { expand }),
      ...(cursor === null ? {} : { cursor }),
    });
    let response: LensResponse;
    try {
      response = await rest.send({
        product: 'confluence',
        as,
        method: 'GET',
        route: route`/wiki/rest/api/content/search?${query}`,
      });
    } catch {
      return { kind: 'absent', code: 'request-rejected' };
    }
    if (!isOk(response)) {
      const code = `http-${response.status}`;
      return absentStatuses.has(response.status)
        ? { kind: 'absent', code }
        : { kind: 'failed', code };
    }
    found.push(
      ...list(field(response.body, 'results'))
        .map(pageOf)
        .filter((read): read is PageRead => read !== null),
    );
    cursor = cursorOf(response.body);
    if (cursor === null) break;
  }
  return { kind: 'found', pages: found };
};

/** Runs several CQL searches of one page each and joins what they found: any failure fails them all, else any absence makes Confluence absent. */
export const searchEach = async (
  rest: Rest,
  as: LensActor,
  cqls: readonly string[],
  expand: string,
): Promise<SearchOutcome> => {
  const outcomes = await Promise.all(cqls.map((cql) => searchPages(rest, as, cql, expand)));
  const failed = outcomes.find((outcome) => outcome.kind === 'failed');
  if (failed !== undefined) return failed;
  const pages = new Map<string, PageRead>();
  for (const outcome of outcomes) {
    if (outcome.kind !== 'found') return outcome;
    for (const page of outcome.pages) if (!pages.has(page.id)) pages.set(page.id, page);
  }
  return { kind: 'found', pages: [...pages.values()] };
};

/** What a batch page check found: the ids the caller can read, Confluence absent, or another failure. */
export type PageCheck =
  | { readonly kind: 'found'; readonly ids: ReadonlySet<string> }
  | { readonly kind: 'absent' | 'failed'; readonly code: string };

/** Which of the page ids the caller can read now, one CQL `id in (...)` per `pageSize` ids; only an id returned exactly as asked counts. */
export const readablePages = async (
  rest: Rest,
  as: LensActor,
  ids: readonly string[],
): Promise<PageCheck> => {
  const readable = new Set<string>();
  for (const chunk of chunks([...new Set(ids)].filter(isNumericId), confluenceLimits.pageSize)) {
    const outcome = await searchPages(rest, as, `type = page and id in (${chunk.join(',')})`, '');
    if (outcome.kind !== 'found') return outcome;
    const asked = new Set(chunk);
    for (const page of outcome.pages) if (asked.has(page.id)) readable.add(page.id);
  }
  return { kind: 'found', ids: readable };
};

/** A CQL string literal. */
export const cqlString = (value: string): string =>
  `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
