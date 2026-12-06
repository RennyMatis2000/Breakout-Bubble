import { route } from '@forge/api';
import type { Assignee, ScenarioId } from '../domain';
import { seedTagAliases, seedTagKey } from '../domain';
import type { LensActor, Rest } from './rest';
import {
  adfText,
  chunks,
  field,
  isNumericId,
  isOk,
  isWorkItemKey,
  LensError,
  list,
  sendOrThrow,
  text,
} from './rest';

/** The bounds of every Jira read, so each entry function makes a fixed, small number of requests. */
export const jiraLimits = {
  searchPageSize: 100,
  searchPages: 3,
  linkedWorkItems: 100,
  comments: 100,
  bulkFetchChunk: 1_000,
  commentListChunk: 1_000,
  commentListPages: 10,
} as const;

/** The collab's work item as one read returned it. */
export interface WorkItemRead {
  readonly key: string;
  /** Its numeric id, or null when the response left it out. */
  readonly id: string | null;
  readonly summary: string;
  readonly excerpt: string;
  readonly assignee: Assignee | null;
  /** Work items linked to it, its sub-tasks and its parent, at most `jiraLimits.linkedWorkItems`. */
  readonly linkedKeys: readonly string[];
  /** The raw value of its seed tag property, or undefined when it has none. */
  readonly seedTag: unknown;
}

/** One Jira comment, with its work item and whether a visibility restriction keeps it owner-only. */
export interface CommentRead {
  readonly id: string;
  readonly workItemKey: string;
  readonly excerpt: string;
  readonly restricted: boolean;
  /** The raw value of its seed tag property, or undefined when it has none or was not asked for. */
  readonly seedTag: unknown;
}

/** A work item a search or bulk fetch returned. */
export interface IssueRead {
  readonly key: string;
  /** Its numeric id, or null when the response left it out. */
  readonly id: string | null;
  readonly summary: string;
  readonly excerpt: string;
  readonly seedTag: unknown;
  /** The ids of the comments the response embedded, which may be only the first of them. */
  readonly commentIds: readonly string[];
  /** How many comments the work item has, as the response reported it; the embedded count when it reported none. */
  readonly commentTotal: number;
}

/** Whether a batch check succeeded, and what it found. */
export type BatchOutcome<T> =
  | { readonly ok: true; readonly found: ReadonlyMap<string, T> }
  | { readonly ok: false; readonly code: string };

const workItemFields = 'summary,description,assignee,issuelinks,subtasks,parent';

const keyOf = (value: unknown): string | null => {
  const key = field(value, 'key');
  return isWorkItemKey(key) ? key : null;
};

const linkedKeysOf = (fields: unknown, own: string): readonly string[] => {
  const keys = [
    ...list(field(fields, 'issuelinks')).flatMap((link) => [
      keyOf(field(link, 'inwardIssue')),
      keyOf(field(link, 'outwardIssue')),
    ]),
    ...list(field(fields, 'subtasks')).map(keyOf),
    keyOf(field(fields, 'parent')),
  ].filter((key): key is string => key !== null && key !== own);
  return [...new Set(keys)].slice(0, jiraLimits.linkedWorkItems);
};

const assigneeOf = (fields: unknown): Assignee | null => {
  const accountId = text(field(field(fields, 'assignee'), 'accountId'));
  const displayName = text(field(field(fields, 'assignee'), 'displayName'));
  return accountId === null || displayName === null ? null : { accountId, displayName };
};

const seedTagOf = (issue: unknown): unknown => field(field(issue, 'properties'), seedTagKey);

const restrictedComment = (comment: unknown): boolean =>
  (field(comment, 'visibility') ?? null) !== null || field(comment, 'jsdPublic') === false;

const commentOf = (comment: unknown, workItemKey: string): CommentRead | null => {
  const id = text(field(comment, 'id'));
  if (!isNumericId(id)) return null;
  const property = list(field(comment, 'properties')).find(
    (entry) => field(entry, 'key') === seedTagKey,
  );
  return {
    id,
    workItemKey,
    excerpt: adfText(field(comment, 'body')),
    restricted: restrictedComment(comment),
    seedTag: field(property, 'value'),
  };
};

const issueOf = (issue: unknown): IssueRead | null => {
  const key = keyOf(issue);
  if (key === null) return null;
  const fields = field(issue, 'fields');
  const id = text(field(issue, 'id'));
  const comments = field(fields, 'comment');
  const commentIds = list(field(comments, 'comments'))
    .map((comment) => text(field(comment, 'id')))
    .filter(isNumericId);
  const total = field(comments, 'total');
  return {
    key,
    id: isNumericId(id) ? id : null,
    summary: text(field(fields, 'summary')) ?? key,
    excerpt: adfText(field(fields, 'description')),
    seedTag: seedTagOf(issue),
    commentIds,
    commentTotal:
      typeof total === 'number' && Number.isSafeInteger(total) && total >= 0
        ? total
        : commentIds.length,
  };
};

/** Reads the collab's work item, as the app or the present user; a work item they cannot read, or one moved to another key, fails the read. */
export const readWorkItem = async (
  rest: Rest,
  as: LensActor,
  key: string,
): Promise<WorkItemRead> => {
  if (!isWorkItemKey(key)) throw new LensError('invalid-work-item-key');
  const query = new URLSearchParams({ fields: workItemFields, properties: seedTagKey });
  const body = await sendOrThrow(rest, {
    product: 'jira',
    as,
    method: 'GET',
    route: route`/rest/api/3/issue/${key}?${query}`,
  });
  if (keyOf(body) !== key) throw new LensError('work-item-moved');
  const fields = field(body, 'fields');
  const id = text(field(body, 'id'));
  return {
    key,
    id: isNumericId(id) ? id : null,
    summary: text(field(fields, 'summary')) ?? key,
    excerpt: adfText(field(fields, 'description')),
    assignee: assigneeOf(fields),
    linkedKeys: linkedKeysOf(fields, key),
    seedTag: seedTagOf(body),
  };
};

/** The present user's account id and display name. */
export const readMyself = async (
  rest: Rest,
): Promise<{ readonly accountId: string; readonly displayName: string }> => {
  const body = await sendOrThrow(rest, {
    product: 'jira',
    as: 'user',
    method: 'GET',
    route: route`/rest/api/3/myself`,
  });
  const accountId = text(field(body, 'accountId'));
  if (accountId === null) throw new LensError('no-present-user');
  return { accountId, displayName: text(field(body, 'displayName')) ?? accountId };
};

/** Another account's display name, read as the present user. */
export const readDisplayName = async (rest: Rest, accountId: string): Promise<string> => {
  const query = new URLSearchParams({ accountId });
  const body = await sendOrThrow(rest, {
    product: 'jira',
    as: 'user',
    method: 'GET',
    route: route`/rest/api/3/user?${query}`,
  });
  if (text(field(body, 'accountId')) !== accountId) throw new LensError('other-account-not-found');
  return text(field(body, 'displayName')) ?? accountId;
};

/** The newest comments on a work item the present user can read, each marked restricted when a visibility restriction applies. */
export const readComments = async (rest: Rest, key: string): Promise<readonly CommentRead[]> => {
  const query = new URLSearchParams({
    orderBy: '-created',
    maxResults: String(jiraLimits.comments),
  });
  const body = await sendOrThrow(rest, {
    product: 'jira',
    as: 'user',
    method: 'GET',
    route: route`/rest/api/3/issue/${key}/comment?${query}`,
  });
  return list(field(body, 'comments'))
    .map((comment) => commentOf(comment, key))
    .filter((comment): comment is CommentRead => comment !== null);
};

/**
 * The ids of a work item's comments, oldest first, through the pages of
 * `GET /rest/api/3/issue/{key}/comment` as the app, for the comments a search did not embed. It
 * stops at an empty page, at `total`, at `limit` ids or after `jiraLimits.commentListPages` pages;
 * a failed or malformed page fails the read.
 */
export const readCommentIds = async (
  rest: Rest,
  key: string,
  total: number,
  limit: number,
): Promise<readonly string[]> => {
  if (!isWorkItemKey(key)) throw new LensError('invalid-work-item-key');
  const ids: string[] = [];
  let startAt = 0;
  for (
    let page = 0;
    page < jiraLimits.commentListPages && startAt < total && ids.length < limit;
    page += 1
  ) {
    const query = new URLSearchParams({
      startAt: String(startAt),
      maxResults: String(jiraLimits.comments),
      orderBy: 'created',
    });
    const body = await sendOrThrow(rest, {
      product: 'jira',
      as: 'app',
      method: 'GET',
      route: route`/rest/api/3/issue/${key}/comment?${query}`,
    });
    const comments = field(body, 'comments');
    if (!Array.isArray(comments) || field(body, 'startAt') !== startAt)
      throw new LensError('comments-malformed-page');
    if (comments.length === 0) break;
    for (const comment of comments) {
      const id = text(field(comment, 'id'));
      if (isNumericId(id) && ids.length < limit) ids.push(id);
    }
    startAt += comments.length;
  }
  return ids;
};

const pageIdPattern = /(?:pageId=|\/pages\/)([1-9][0-9]{0,18})(?:\D|$)/;

/** The ids of the Confluence pages a work item's remote links point to, the first `jiraLimits.linkedWorkItems` of them. */
export const readLinkedPageIds = async (
  rest: Rest,
  as: LensActor,
  key: string,
): Promise<readonly string[]> => {
  const body = await sendOrThrow(rest, {
    product: 'jira',
    as,
    method: 'GET',
    route: route`/rest/api/3/issue/${key}/remotelink`,
  });
  const ids = list(body).flatMap((link) =>
    [text(field(link, 'globalId')), text(field(field(link, 'object'), 'url'))]
      .map((value) => (value === null ? null : (pageIdPattern.exec(value)?.[1] ?? null)))
      .filter(isNumericId),
  );
  return [...new Set(ids)].slice(0, jiraLimits.linkedWorkItems);
};

/**
 * Fetches work items by key in batches. Jira leaves out every work item the caller cannot browse,
 * so only a key returned exactly as asked counts as found; a moved work item returns under its new
 * key and counts as not found.
 */
export const bulkFetch = async (
  rest: Rest,
  as: LensActor,
  keys: readonly string[],
  fields: readonly string[],
): Promise<BatchOutcome<IssueRead>> => {
  const asked = new Set(keys.filter(isWorkItemKey));
  const found = new Map<string, IssueRead>();
  for (const chunk of chunks([...asked], jiraLimits.bulkFetchChunk)) {
    const response = await rest.send({
      product: 'jira',
      as,
      method: 'POST',
      route: route`/rest/api/3/issue/bulkfetch`,
      body: { issueIdsOrKeys: chunk, fields },
    });
    if (!isOk(response)) return { ok: false, code: `http-${response.status}` };
    for (const issue of list(field(response.body, 'issues')).map(issueOf)) {
      if (issue !== null && asked.has(issue.key)) found.set(issue.key, issue);
    }
  }
  return { ok: true, found };
};

/** Every work item tagged for a scenario, with its seed tag and comment ids, read as the app; at most `searchPages` pages. */
export const searchScenario = async (
  rest: Rest,
  scenarioId: ScenarioId,
): Promise<readonly IssueRead[]> => {
  const issues: IssueRead[] = [];
  let nextPageToken: string | null = null;
  for (let page = 0; page < jiraLimits.searchPages; page += 1) {
    const body = await sendOrThrow(rest, {
      product: 'jira',
      as: 'app',
      method: 'POST',
      route: route`/rest/api/3/search/jql`,
      body: {
        jql: `${seedTagAliases.scenarioId} = "${scenarioId}" ORDER BY key ASC`,
        fields: ['summary', 'description', 'comment'],
        properties: [seedTagKey],
        maxResults: jiraLimits.searchPageSize,
        ...(nextPageToken === null ? {} : { nextPageToken }),
      },
    });
    issues.push(
      ...list(field(body, 'issues'))
        .map(issueOf)
        .filter((issue): issue is IssueRead => issue !== null),
    );
    nextPageToken = text(field(body, 'nextPageToken'));
    if (nextPageToken === null || field(body, 'isLast') === true) break;
  }
  return issues;
};

/** The work item a comment is asked for on: its key, and its numeric id when a read returned it. */
export interface WorkItemRef {
  readonly key: string;
  readonly id: string | null;
}

const commentSelfPattern = /\/issue\/([^/?#]+)\/comment\/([1-9][0-9]{0,18})$/;

const isOn = (comment: unknown, id: string, workItem: WorkItemRef): boolean => {
  const match = commentSelfPattern.exec(text(field(comment, 'self')) ?? '');
  return (
    match !== null &&
    match[2] === id &&
    (match[1] === workItem.key || (workItem.id !== null && match[1] === workItem.id))
  );
};

const commentListRoute = (withTags: boolean, startAt: number) => {
  const query = new URLSearchParams({
    ...(withTags ? { expand: 'properties' } : {}),
    ...(startAt === 0 ? {} : { startAt: String(startAt) }),
  });
  return query.toString() === ''
    ? route`/rest/api/3/comment/list`
    : route`/rest/api/3/comment/list?${query}`;
};

/**
 * Comments by id through every page of `POST /rest/api/3/comment/list`, as the app or the present
 * user. Jira returns only the comments the caller can see, visibility restrictions applied, so a
 * comment counts as found only when it comes back under its id on the work item it was asked on. A
 * failed or malformed page, or more than `commentListPages` pages for one chunk of ids, fails the
 * whole read.
 */
export const listComments = async (
  rest: Rest,
  as: LensActor,
  asked: ReadonlyMap<string, WorkItemRef>,
  withTags: boolean,
): Promise<BatchOutcome<CommentRead>> => {
  const found = new Map<string, CommentRead>();
  const ids = [...asked.keys()].filter((id) => isNumericId(id) && Number.isSafeInteger(Number(id)));
  for (const chunk of chunks(ids, jiraLimits.commentListChunk)) {
    let startAt = 0;
    for (let page = 0; ; page += 1) {
      if (page === jiraLimits.commentListPages) return { ok: false, code: 'too-many-pages' };
      const response = await rest.send({
        product: 'jira',
        as,
        method: 'POST',
        route: commentListRoute(withTags, startAt),
        body: { ids: chunk.map(Number) },
      });
      if (!isOk(response)) return { ok: false, code: `http-${response.status}` };
      const values = field(response.body, 'values');
      const isLast = field(response.body, 'isLast');
      if (
        !Array.isArray(values) ||
        typeof isLast !== 'boolean' ||
        field(response.body, 'startAt') !== startAt ||
        (!isLast && values.length === 0)
      )
        return { ok: false, code: 'malformed-page' };
      for (const comment of values) {
        const id = text(field(comment, 'id'));
        const workItem = id === null ? undefined : asked.get(id);
        if (id === null || workItem === undefined || !isOn(comment, id, workItem)) continue;
        const read = commentOf(comment, workItem.key);
        if (read !== null) found.set(read.id, read);
      }
      if (isLast) break;
      startAt += values.length;
    }
  }
  return { ok: true, found };
};
