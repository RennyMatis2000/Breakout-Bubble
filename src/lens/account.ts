import type { CardStatus, LensObject, ObjectId, ReaderCheck, SeatLens } from '../domain';
import type { PageRead, SearchOutcome } from './confluence';
import { confluenceLimits, cqlString, searchPages } from './confluence';
import type { BatchOutcome, CommentRead, IssueRead, WorkItemRead } from './jira';
import { bulkFetch, readComments, readLinkedPageIds, readWorkItem } from './jira';
import type { Rest } from './rest';
import { isNumericId, isWorkItemKey, LensError } from './rest';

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

/** A page's lens object; a card page arrives here as an ordinary page. */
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

/** What the batch reader check asks for: each readable object's work item key or page id, or null for an object that is never readable by the other seat. */
export const checkTarget = (
  check: ReaderCheck,
): { readonly workItem: string } | { readonly page: string } | null => {
  if (check.restricted) return null;
  const [kind, id] = [
    check.objectId.slice(0, check.objectId.indexOf(':')),
    check.objectId.slice(check.objectId.indexOf(':') + 1),
  ];
  if (kind === 'jira' && isWorkItemKey(id)) return { workItem: id };
  if (kind === 'jira-comment' && isNumericId(id) && isWorkItemKey(check.parentWorkItemKey))
    return { workItem: check.parentWorkItemKey };
  if (kind === 'confluence' && isNumericId(id)) return { page: id };
  return null;
};

const fields = ['summary', 'description'];

/**
 * A real account's lens, read as the present user with `asUser()`: the work items linked to the
 * collab's work item, its newest comments (a role or group restriction marked), and the pages its
 * remote links point to or that mention its key. Every read runs as the person, so the lens holds
 * only what they can read. Confluence absent leaves a Jira-only lens with `no_confluence`.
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

  /** Reads the lens on a work item already read as the present user. */
  async readOn(workItem: WorkItemRead): Promise<SeatLens> {
    const [linked, comments, pages] = await Promise.all([
      bulkFetch(this.rest, 'user', workItem.linkedKeys, fields),
      readComments(this.rest, workItem.key),
      readLinkedPageIds(this.rest, 'user', workItem.key).then(async (ids) => ({
        ids: new Set(ids),
        search: await searchPages(
          this.rest,
          'user',
          `type = page and (${ids.length > 0 ? `id in (${ids.join(',')}) or ` : ''}text ~ ${cqlString(`"${workItem.key}"`)})`,
          'body.storage',
        ),
      })),
    ]);
    if (!linked.ok) throw new LensError(`linked-work-items-${linked.code}`);
    if (pages.search.kind === 'failed') throw new LensError(`pages-${pages.search.code}`);
    if (pages.search.kind === 'absent')
      this.rest.logger.warn('lens.confluence-absent', { errorCode: pages.search.code });
    const cardStatus: CardStatus = pages.search.kind === 'absent' ? 'no_confluence' : 'missing';
    return {
      objects: [
        ...workItem.linkedKeys.flatMap((key) => {
          const item = linked.found.get(key);
          return item === undefined ? [] : [workItemObject(item, null, true)];
        }),
        ...comments.map((comment) => commentObject(comment, null, workItem.key)),
        ...(pages.search.kind === 'found' ? pages.search.pages : []).map((page) =>
          pageObject(page, null, pages.ids.has(page.id)),
        ),
      ],
      cardStatus,
    };
  }

  /**
   * Which of the other seat's objects the present user can read: one batch fetch over the work
   * items and the comments' work items, one CQL `id in (...)` over the pages. A restricted comment
   * is never readable, and a failed or unanswered check counts as not readable.
   */
  async readableBy(objects: readonly ReaderCheck[]): Promise<readonly ObjectId[]> {
    const targets = objects.map((check) => ({ check, target: checkTarget(check) }));
    const workItems = targets.flatMap(({ target }) =>
      target !== null && 'workItem' in target ? [target.workItem] : [],
    );
    const pageIds = [
      ...new Set(
        targets.flatMap(({ target }) => (target !== null && 'page' in target ? [target.page] : [])),
      ),
    ];
    const [readableItems, readablePages] = await Promise.all([
      workItems.length === 0
        ? Promise.resolve<BatchOutcome<IssueRead>>({ ok: true, found: new Map() })
        : bulkFetch(this.rest, 'user', workItems, ['summary']),
      this.readablePages(pageIds),
    ]);
    if (!readableItems.ok)
      this.rest.logger.warn('lens.check-failed', {
        errorCode: readableItems.code,
        count: workItems.length,
      });
    const items = readableItems.ok ? readableItems.found : new Map<string, IssueRead>();
    const readable = targets
      .filter(({ target }) =>
        target === null
          ? false
          : 'workItem' in target
            ? items.has(target.workItem)
            : readablePages.has(target.page),
      )
      .map(({ check }) => check.objectId);
    return [...new Set(readable)];
  }

  private async readablePages(ids: readonly string[]): Promise<ReadonlySet<string>> {
    const readable = new Set<string>();
    for (let start = 0; start < ids.length; start += confluenceLimits.pageSize) {
      const chunk = ids.slice(start, start + confluenceLimits.pageSize);
      const outcome: SearchOutcome = await searchPages(
        this.rest,
        'user',
        `type = page and id in (${chunk.join(',')})`,
        '',
      );
      if (outcome.kind !== 'found') {
        this.rest.logger.warn('lens.check-failed', {
          errorCode: outcome.code,
          count: chunk.length,
        });
        return new Set();
      }
      const asked = new Set(chunk);
      for (const page of outcome.pages) if (asked.has(page.id)) readable.add(page.id);
    }
    return readable;
  }
}
