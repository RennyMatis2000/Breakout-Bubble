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
import { seedTagAliases, seedTagKey } from '../domain';
import { confluenceLimits, cqlString, searchPages } from './confluence';
import { commentObject, pageObject, workItemObject } from './account';
import type { WorkItemRead } from './jira';
import { listComments, readLinkedPageIds, searchScenario } from './jira';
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

/**
 * Reads a scenario's seeded objects as the app: one JQL search for its tagged work items (their
 * comments found through them, since comment properties are not searchable), one batch read of
 * those comments with their tags, one CQL search for its tagged pages, and the work item's remote
 * links. Readers come from the tags, never from the app's own access. Confluence absent leaves the
 * work items and comments.
 */
export const readScenario = async (
  rest: Rest,
  workItem: WorkItemRead,
  scenarioId: ScenarioId,
): Promise<ScenarioSnapshot> => {
  const [issues, linkedPages, pages] = await Promise.all([
    searchScenario(rest, scenarioId),
    readLinkedPageIds(rest, 'app', workItem.key),
    searchPages(
      rest,
      'app',
      `type = page and ${seedTagAliases.scenarioId} = ${cqlString(scenarioId)}`,
      `body.storage,metadata.properties.${seedTagKey}`,
      confluenceLimits.scenarioPages,
    ),
  ]);
  if (pages.kind === 'failed') throw new LensError(`pages-${pages.code}`);
  if (pages.kind === 'absent')
    rest.logger.warn('lens.confluence-absent', { errorCode: pages.code });

  const issueTags = new Map<string, SeedTag>();
  const commentParents = new Map<string, string>();
  for (const issue of issues) {
    const tag = tagIn(issue.seedTag, scenarioId);
    if (tag === null) continue;
    issueTags.set(issue.key, tag);
    for (const id of issue.commentIds) commentParents.set(id, issue.key);
  }
  const comments = await listComments(rest, commentParents);
  const linkedItems = new Set(workItem.linkedKeys);
  const linkedPageIds = new Set(linkedPages);
  const objects: TaggedObject[] = [];

  for (const issue of issues) {
    const tag = issueTags.get(issue.key);
    if (tag?.persona == null || issue.key === workItem.key) continue;
    objects.push({
      object: workItemObject(issue, tag.seedKey, linkedItems.has(issue.key)),
      persona: tag.persona,
      readers: new Set(tag.readers),
    });
  }
  for (const comment of comments) {
    const tag = tagIn(comment.seedTag, scenarioId);
    if (tag?.persona == null) continue;
    const parentReaders = new Set(issueTags.get(comment.workItemKey)?.readers ?? []);
    objects.push({
      object: commentObject(comment, tag.seedKey, workItem.key),
      persona: tag.persona,
      readers: new Set(tag.readers.filter((reader) => parentReaders.has(reader))),
    });
  }
  for (const page of pages.kind === 'found' ? pages.pages : []) {
    const tag = tagIn(page.seedTag, scenarioId);
    if (tag?.persona == null) continue;
    objects.push({
      object: pageObject(page, tag.seedKey, linkedPageIds.has(page.id)),
      persona: tag.persona,
      readers: new Set(tag.readers),
    });
  }
  return { workItemKey: workItem.key, objects, confluence: pages.kind === 'found' };
};

/**
 * A persona's lens: exactly the scenario's objects tagged for that persona, with readers from the
 * tags. A persona's card page arrives as an ordinary page; the lens's card status says whether it
 * was found.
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

  /** Reads the persona's tagged objects around the snapshot's work item. */
  async read(workItemKey: string): Promise<SeatLens> {
    const snapshot = await this.snapshot();
    if (snapshot.workItemKey !== workItemKey) throw new LensError('other-work-item');
    const objects = snapshot.objects
      .filter((tagged) => tagged.persona === this.persona)
      .map((tagged) => tagged.object);
    const cardStatus: CardStatus = !snapshot.confluence
      ? 'no_confluence'
      : objects.some((object) => object.kind === 'page' && object.seedKey === this.cardSeedKey)
        ? 'present'
        : 'missing';
    return { objects, cardStatus };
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
