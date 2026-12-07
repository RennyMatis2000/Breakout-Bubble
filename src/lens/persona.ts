import type {
  CardStatus,
  LensObject,
  ObjectId,
  PersonaId,
  ReaderCheck,
  ScenarioId,
  SeatLens,
  SeedTag,
} from '../domain';
import { evidenceLimits, seedTagAliases, seedTagKey } from '../domain';
import type { PageCheck } from './confluence';
import { confluenceLimits, cqlString, readablePages, searchPages } from './confluence';
import { commentObject, pageObject, workItemObject } from './account';

const asCard = (page: LensObject): LensObject => ({
  ...page,
  kind: 'card',
  linkedToWorkItem: false,
  excerpt: page.excerpt.slice(0, evidenceLimits.cardChars),
});
import type { BatchOutcome, IssueRead, WorkItemRead, WorkItemRef } from './jira';
import {
  bulkFetch,
  jiraLimits,
  listComments,
  readCommentIds,
  readLinkedPageIds,
  searchScenario,
} from './jira';
import type { Rest } from './rest';
import { LensError } from './rest';
import { parseSeedTag } from './tags';

/** One seeded object of a scenario, with the persona whose lens holds it and the personas who can read it. */
export interface TaggedObject {
  readonly object: LensObject;
  readonly persona: PersonaId;
  /** From the tag; for a comment, only the personas its tag and its work item's tag both name. */
  readonly readers: ReadonlySet<PersonaId>;
}

/** Every seeded object of a scenario around one work item, read once as the app for both persona lenses. */
export interface ScenarioSnapshot {
  readonly workItemKey: string;
  readonly objects: readonly TaggedObject[];
  readonly confluence: boolean;
}

const tagIn = (value: unknown, scenarioId: ScenarioId): SeedTag | null => {
  const tag = parseSeedTag(value);
  return tag !== null && tag.scenarioId === scenarioId ? tag : null;
};

const holder = (tag: SeedTag | null, readers: ReadonlySet<PersonaId>): PersonaId | null =>
  tag?.persona != null && readers.has(tag.persona) ? tag.persona : null;

const noIssues: BatchOutcome<IssueRead> = { ok: true, found: new Map() };
const noPages: PageCheck = { kind: 'found', ids: new Set() };

const readSeededComments = async (
  rest: Rest,
  scenarioId: ScenarioId,
  workItemKey: string,
  parents: ReadonlyMap<string, WorkItemRef>,
  issueTags: ReadonlyMap<string, SeedTag>,
): Promise<readonly TaggedObject[]> => {
  if (parents.size === 0) return [];
  const tagged = await listComments(rest, 'app', parents, true);
  if (!tagged.ok) throw new LensError(`comments-${tagged.code}`);
  const held = [...tagged.found.values()].flatMap((comment) => {
    const tag = tagIn(comment.seedTag, scenarioId);
    const parentReaders = new Set(issueTags.get(comment.workItemKey)?.readers ?? []);
    const readers = new Set(tag?.readers.filter((reader) => parentReaders.has(reader)) ?? []);
    const persona = holder(tag, readers);
    const parent = parents.get(comment.id);
    return tag === null || persona === null || parent === undefined
      ? []
      : [{ comment, tag, persona, readers, parent }];
  });
  if (held.length === 0) return [];
  const seen = await listComments(
    rest,
    'user',
    new Map(held.map(({ comment, parent }) => [comment.id, parent])),
    false,
  );
  if (!seen.ok) throw new LensError(`comments-${seen.code}`);
  return held.flatMap(({ comment, tag, persona, readers }) => {
    const now = seen.found.get(comment.id);
    return now === undefined || now.workItemKey !== comment.workItemKey
      ? []
      : [
          {
            object: commentObject(
              { ...comment, restricted: comment.restricted || now.restricted },
              tag.seedKey,
              workItemKey,
            ),
            persona,
            readers,
          },
        ];
  });
};

/**
 * Reads a scenario's seeded objects: one JQL search as the app for its tagged work items (their
 * comments found through them, since comment properties are not searchable, and paged as the app
 * for a work item whose comments the search did not all embed), one comment list of
 * their tags, one CQL search for its tagged pages, and the work item's remote links. Readers come
 * from the tags, never from the app's own access, and an object sits in its persona's lens only
 * when that persona is among its readers; a comment's readers are the personas both its own tag
 * and its work item's tag name. The search runs site-wide as the app, so every
 * object a lens would hold is then checked as the present user in a batch (a bulk fetch, a comment
 * list and CQL `id in (...)`), and one they cannot read now is dropped; a failed check fails the
 * read. Confluence absent, for the app or the present user, leaves the work items and comments.
 *
 * The page search matches the scenario alias or any of `pageSeedKeys` (the cards' and seeded
 * pages' seed keys), since Confluence's CQL index can hold a wrong value in one indexed field of a
 * page whose stored property is right. The stored property stays the only authority: a page found
 * either way whose tag names another scenario is left out.
 */
export const readScenario = async (
  rest: Rest,
  workItem: WorkItemRead,
  scenarioId: ScenarioId,
  pageSeedKeys: readonly string[],
): Promise<ScenarioSnapshot> => {
  const byScenario = `${seedTagAliases.scenarioId} = ${cqlString(scenarioId)}`;
  const pageMatch =
    pageSeedKeys.length === 0
      ? byScenario
      : `(${byScenario} or ${seedTagAliases.seedKey} in (${pageSeedKeys.map(cqlString).join(', ')}))`;
  const [issues, linkedPages, pages] = await Promise.all([
    searchScenario(rest, scenarioId),
    readLinkedPageIds(rest, 'app', workItem.key),
    searchPages(
      rest,
      'app',
      `type = page and ${pageMatch}`,
      `body.storage,metadata.properties.${seedTagKey}`,
      confluenceLimits.scenarioPages,
    ),
  ]);
  if (pages.kind === 'failed') throw new LensError(`pages-${pages.code}`);
  if (pages.kind === 'absent')
    rest.logger.warn('lens.confluence-absent', { errorCode: pages.code });

  const issueTags = new Map<string, SeedTag>();
  const commentParents = new Map<string, WorkItemRef>();
  for (const issue of issues) {
    const tag = tagIn(issue.seedTag, scenarioId);
    if (tag === null) continue;
    issueTags.set(issue.key, tag);
    for (const id of issue.commentIds) {
      if (commentParents.size < jiraLimits.commentListChunk)
        commentParents.set(id, { key: issue.key, id: issue.id });
    }
  }
  for (const issue of issues) {
    if (commentParents.size >= jiraLimits.commentListChunk) break;
    if (!issueTags.has(issue.key) || issue.commentTotal <= issue.commentIds.length) continue;
    const ids = await readCommentIds(
      rest,
      issue.key,
      issue.commentTotal,
      jiraLimits.commentListChunk,
    );
    for (const id of ids) {
      if (commentParents.size < jiraLimits.commentListChunk && !commentParents.has(id))
        commentParents.set(id, { key: issue.key, id: issue.id });
    }
  }
  const heldItems = issues.flatMap((issue) => {
    const tag = issueTags.get(issue.key) ?? null;
    const readers = new Set(tag?.readers ?? []);
    const persona = holder(tag, readers);
    return tag === null || persona === null || issue.key === workItem.key
      ? []
      : [{ issue, tag, persona, readers }];
  });
  const heldPages = (pages.kind === 'found' ? pages.pages : []).flatMap((page) => {
    const tag = tagIn(page.seedTag, scenarioId);
    const readers = new Set(tag?.readers ?? []);
    const persona = holder(tag, readers);
    return tag === null || persona === null ? [] : [{ page, tag, persona, readers }];
  });

  const [comments, items, readable] = await Promise.all([
    readSeededComments(rest, scenarioId, workItem.key, commentParents, issueTags),
    heldItems.length === 0
      ? noIssues
      : bulkFetch(
          rest,
          'user',
          heldItems.map(({ issue }) => issue.key),
          ['summary'],
        ),
    heldPages.length === 0
      ? noPages
      : readablePages(
          rest,
          'user',
          heldPages.map(({ page }) => page.id),
        ),
  ]);
  if (!items.ok) throw new LensError(`work-items-${items.code}`);
  if (readable.kind === 'failed') throw new LensError(`pages-${readable.code}`);
  if (readable.kind === 'absent')
    rest.logger.warn('lens.confluence-absent', { errorCode: readable.code });

  const linkedItems = new Set(workItem.linkedKeys);
  const linkedPageIds = new Set(linkedPages);
  const objects: TaggedObject[] = [
    ...heldItems
      .filter(({ issue }) => items.found.has(issue.key))
      .map(({ issue, tag, persona, readers }) => ({
        object: workItemObject(issue, tag.seedKey, linkedItems.has(issue.key)),
        persona,
        readers,
      })),
    ...comments,
    ...heldPages
      .filter(({ page }) => readable.kind === 'found' && readable.ids.has(page.id))
      .map(({ page, tag, persona, readers }) => ({
        object: pageObject(page, tag.seedKey, linkedPageIds.has(page.id)),
        persona,
        readers,
      })),
  ];
  return {
    workItemKey: workItem.key,
    objects,
    confluence: pages.kind === 'found' && readable.kind === 'found',
  };
};

/**
 * A persona's lens: exactly the scenario's objects tagged for that persona, with readers from the
 * tags. A persona's card is its tagged page with the card seed key, read like any page and put
 * first as kind `card`; the lens's card status says whether it was found.
 */
export class PersonaLensSource {
  private readonly snapshot: () => Promise<ScenarioSnapshot>;
  private readonly persona: PersonaId;
  private readonly cardSeedKey: string;

  constructor(snapshot: () => Promise<ScenarioSnapshot>, persona: PersonaId, cardSeedKey: string) {
    this.snapshot = snapshot;
    this.persona = persona;
    this.cardSeedKey = cardSeedKey;
  }

  /** Reads the persona's tagged objects around the snapshot's work item, its card page first as kind `card`. */
  async read(workItemKey: string): Promise<SeatLens> {
    const snapshot = await this.snapshot();
    if (snapshot.workItemKey !== workItemKey) throw new LensError('other-work-item');
    const isCard = (object: LensObject): boolean =>
      object.kind === 'page' && object.seedKey === this.cardSeedKey;
    const objects = snapshot.objects
      .filter((tagged) => tagged.persona === this.persona)
      .map((tagged) => tagged.object);
    const card = objects.find(isCard);
    const cardStatus: CardStatus = !snapshot.confluence
      ? 'no_confluence'
      : card === undefined
        ? 'missing'
        : 'present';
    return {
      objects: [
        ...(card === undefined ? [] : [asCard(card)]),
        ...objects.filter((object) => !isCard(object)),
      ],
      cardStatus,
    };
  }

  /** Which of the given objects this persona can read, from their tags: an object the snapshot does not hold, or a restricted comment, never. */
  async readableBy(objects: readonly ReaderCheck[]): Promise<readonly ObjectId[]> {
    const snapshot = await this.snapshot();
    const byId = new Map(snapshot.objects.map((tagged) => [tagged.object.objectId, tagged]));
    const readable = objects
      .filter((check) => {
        const tagged = byId.get(check.objectId);
        return (
          !check.restricted &&
          tagged !== undefined &&
          !tagged.object.restricted &&
          tagged.readers.has(this.persona)
        );
      })
      .map((check) => check.objectId);
    return [...new Set(readable)];
  }
}
