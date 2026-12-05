import type { CardStatus, LensObject, ObjectId, ReaderCheck, SeatLens } from '../domain';
import { cardLabel, evidenceLimits } from '../domain';
import type { PageCheck, PageRead } from './confluence';
import { confluenceLimits, cqlString, readablePages, searchEach, searchPages } from './confluence';
import type { BatchOutcome, CommentRead, IssueRead, WorkItemRead, WorkItemRef } from './jira';
import { bulkFetch, listComments, readComments, readLinkedPageIds, readWorkItem } from './jira';
import type { Rest } from './rest';
import { chunks, isNumericId, isWorkItemKey, LensError } from './rest';

/** A work item's lens object; a seeded work item keeps its seed key. */
export const workItemObject = (
  item: Pick<IssueRead, 'key' | 'summary' | 'excerpt'>,
  seedKey: string | null,
  linkedToWorkItem: boolean,
): LensObject => ({
  objectId: `jira:${item.key}`,
  seedKey,
  kind: 'work_item',
  title: item.summary,
  excerpt: item.excerpt,
  sourceUrl: `/browse/${item.key}`,
  linkedToWorkItem,
  restricted: false,
  parentWorkItemKey: null,
});

/** A comment's lens object: linked when it is on the collab's work item, restricted as Jira marks it. */
export const commentObject = (
  comment: CommentRead,
  seedKey: string | null,
  collabWorkItem: string,
): LensObject => ({
  objectId: `jira-comment:${comment.id}`,
  seedKey,
  kind: 'comment',
  title: `Comment on ${comment.workItemKey}`,
  excerpt: comment.excerpt,
  sourceUrl: `/browse/${comment.workItemKey}?focusedCommentId=${comment.id}`,
  linkedToWorkItem: comment.workItemKey === collabWorkItem,
  restricted: comment.restricted,
  parentWorkItemKey: comment.workItemKey,
});

/** A page's lens object; `cardObject` makes an agent card's. */
export const pageObject = (
  page: PageRead,
  seedKey: string | null,
  linkedToWorkItem: boolean,
): LensObject => ({
  objectId: `confluence:${page.id}`,
  seedKey,
  kind: 'page',
  title: page.title,
  excerpt: page.excerpt,
  sourceUrl: page.sourceUrl,
  linkedToWorkItem,
  restricted: false,
  parentWorkItemKey: null,
});

/** An agent card's lens object: its page as kind `card`, its excerpt cut to `evidenceLimits.cardChars`. */
export const cardObject = (page: PageRead, seedKey: string | null): LensObject => ({
  ...pageObject(page, seedKey, false),
  kind: 'card',
  excerpt: page.excerpt.slice(0, evidenceLimits.cardChars),
});

/** The CQL that finds the present user's agent card: pages labelled `cardLabel` that they created, newest first. */
export const cardQuery = `type = page and label = ${cqlString(cardLabel)} and creator = currentUser() order by created desc`;

/** What the card search found: the card, or why the seat has none. */
export interface CardRead {
  readonly card: LensObject | null;
  readonly status: CardStatus;
}

/** Finds the present user's newest agent card with one CQL search of one result as them; Confluence absent gives `no_confluence`, no page `missing`, and any other failure fails the read. */
export const readCard = async (rest: Rest): Promise<CardRead> => {
  const found = await searchPages(rest, 'user', cardQuery, 'body.storage', 1, 1);
  if (found.kind === 'failed') throw new LensError(`card-${found.code}`);
  if (found.kind === 'absent') {
    rest.logger.warn('lens.confluence-absent', { errorCode: found.code });
    return { card: null, status: 'no_confluence' };
  }
  const [page] = found.pages;
  return page === undefined
    ? { card: null, status: 'missing' }
    : { card: cardObject(page, null), status: 'present' };
};

/** What the batch reader check asks for one of the other seat's objects. */
export type CheckTarget =
  | { readonly kind: 'work_item'; readonly key: string }
  | { readonly kind: 'comment'; readonly id: string; readonly workItemKey: string }
  | { readonly kind: 'page'; readonly id: string };

/** What the batch reader check asks for an object, or null for an object that is never readable by the other seat. */
export const checkTarget = (check: ReaderCheck): CheckTarget | null => {
  if (check.restricted) return null;
  const [kind, id] = [
    check.objectId.slice(0, check.objectId.indexOf(':')),
    check.objectId.slice(check.objectId.indexOf(':') + 1),
  ];
  if (kind === 'jira' && isWorkItemKey(id)) return { kind: 'work_item', key: id };
  if (kind === 'jira-comment' && isNumericId(id) && isWorkItemKey(check.parentWorkItemKey))
    return { kind: 'comment', id, workItemKey: check.parentWorkItemKey };
  if (kind === 'confluence' && isNumericId(id)) return { kind: 'page', id };
  return null;
};

const fields = ['summary', 'description'];

const lensPageQueries = (ids: readonly string[], workItemKey: string): readonly string[] => {
  const mention = `text ~ ${cqlString(`"${workItemKey}"`)}`;
  const [first = [], ...others] = chunks(ids, confluenceLimits.pageSize);
  return [
    `type = page and (${first.length > 0 ? `id in (${first.join(',')}) or ` : ''}${mention})`,
    ...others.map((chunk) => `type = page and id in (${chunk.join(',')})`),
  ];
};

const noIssues: BatchOutcome<IssueRead> = { ok: true, found: new Map() };
const noComments: BatchOutcome<CommentRead> = { ok: true, found: new Map() };
const noPages: PageCheck = { kind: 'found', ids: new Set() };

/**
 * A real account's lens, read as the present user with `asUser()`: their agent card first, then
 * the work items linked to the collab's work item, its newest comments (a role or group
 * restriction marked), and the pages its remote links point to or that mention its key, the card
 * page not again. Every read runs as the person, so the lens holds only what they can read.
 * Confluence absent leaves a Jira-only lens with `no_confluence`.
 */
export class AccountLensSource {
  private readonly rest: Rest;

  constructor(rest: Rest) {
    this.rest = rest;
  }

  /** Reads the lens on a work item. */
  async read(workItemKey: string): Promise<SeatLens> {
    return this.readOn(await readWorkItem(this.rest, 'user', workItemKey));
  }

  /** Reads the lens on a work item already read as the present user, the person's agent card first. */
  async readOn(workItem: WorkItemRead): Promise<SeatLens> {
    const [card, linked, comments, pages] = await Promise.all([
      readCard(this.rest),
      bulkFetch(this.rest, 'user', workItem.linkedKeys, fields),
      readComments(this.rest, workItem.key),
      readLinkedPageIds(this.rest, 'user', workItem.key).then(async (ids) => ({
        ids: new Set(ids),
        search: await searchEach(
          this.rest,
          'user',
          lensPageQueries(ids, workItem.key),
          'body.storage',
        ),
      })),
    ]);
    if (!linked.ok) throw new LensError(`linked-work-items-${linked.code}`);
    if (pages.search.kind === 'failed') throw new LensError(`pages-${pages.search.code}`);
    if (pages.search.kind === 'absent')
      this.rest.logger.warn('lens.confluence-absent', { errorCode: pages.search.code });
    const cardStatus: CardStatus =
      card.card === null && pages.search.kind === 'absent' ? 'no_confluence' : card.status;
    return {
      objects: [
        ...(card.card === null ? [] : [card.card]),
        ...workItem.linkedKeys.flatMap((key) => {
          const item = linked.found.get(key);
          return item === undefined ? [] : [workItemObject(item, null, true)];
        }),
        ...comments.map((comment) => commentObject(comment, null, workItem.key)),
        ...(pages.search.kind === 'found' ? pages.search.pages : [])
          .filter((page) => card.card?.objectId !== `confluence:${page.id}`)
          .map((page) => pageObject(page, null, pages.ids.has(page.id))),
      ],
      cardStatus,
    };
  }

  /**
   * Which of the other seat's objects the present user can read now: one batch fetch over the work
   * items and the comments' work items, one CQL `id in (...)` per hundred pages, then one comment
   * list over the comments whose work item they can read. A comment is readable only when that list
   * returns it now, on the same work item, with no visibility restriction; a comment marked
   * restricted when it was stored never is. A failed or unanswered check counts as not readable.
   */
  async readableBy(objects: readonly ReaderCheck[]): Promise<readonly ObjectId[]> {
    const targets = objects.map((check) => ({ check, target: checkTarget(check) }));
    const workItems = targets.flatMap(({ target }) =>
      target?.kind === 'work_item'
        ? [target.key]
        : target?.kind === 'comment'
          ? [target.workItemKey]
          : [],
    );
    const pageIds = targets.flatMap(({ target }) => (target?.kind === 'page' ? [target.id] : []));
    const [items, pages] = await Promise.all([
      workItems.length === 0 ? noIssues : bulkFetch(this.rest, 'user', workItems, ['summary']),
      pageIds.length === 0 ? noPages : readablePages(this.rest, 'user', pageIds),
    ]);
    if (!items.ok) this.failed(items.code, workItems.length);
    if (pages.kind !== 'found') this.failed(pages.code, pageIds.length);
    const readableItems = items.ok ? items.found : new Map<string, IssueRead>();
    const readablePageIds = pages.kind === 'found' ? pages.ids : new Set<string>();

    const asked = new Map<string, WorkItemRef>();
    for (const { target } of targets) {
      const item = target?.kind === 'comment' ? readableItems.get(target.workItemKey) : undefined;
      if (target?.kind === 'comment' && item !== undefined)
        asked.set(target.id, { key: item.key, id: item.id });
    }
    const comments =
      asked.size === 0 ? noComments : await listComments(this.rest, 'user', asked, false);
    if (!comments.ok) this.failed(comments.code, asked.size);
    const readableComments = comments.ok ? comments.found : new Map<string, CommentRead>();

    const isReadable = (target: CheckTarget | null): boolean => {
      if (target === null) return false;
      if (target.kind === 'work_item') return readableItems.has(target.key);
      if (target.kind === 'page') return readablePageIds.has(target.id);
      const comment = readableComments.get(target.id);
      return (
        comment !== undefined && !comment.restricted && comment.workItemKey === target.workItemKey
      );
    };
    return [
      ...new Set(
        targets.filter(({ target }) => isReadable(target)).map(({ check }) => check.objectId),
      ),
    ];
  }

  private failed(errorCode: string, count: number): void {
    this.rest.logger.warn('lens.check-failed', { errorCode, count });
  }
}
