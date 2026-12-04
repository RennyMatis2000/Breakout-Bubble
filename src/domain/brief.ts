import { briefKinds, evidenceLimits } from './budget';
import type { BriefKind } from './budget';
import { contentWords, isShared, otherSeat, overlapLimits, sharedReaders } from './sharing';
import type { SharingState } from './sharing';
import type { BriefItem, EvidenceKind, EvidenceObject, ObjectId, SeatId } from './types';

/** What the ranking reads of one object. */
export type RankedObject = Pick<
  EvidenceObject,
  'objectId' | 'kind' | 'title' | 'excerpt' | 'linkedToWorkItem'
>;

/** What the ranking compares objects with: the collab's work item key, title and excerpt. */
export interface RankTarget {
  readonly workItemKey: string;
  readonly title: string;
  readonly excerpt: string;
}

const mentionKeyChars = 64;

const keywordsOf = (texts: readonly string[]): ReadonlySet<string> =>
  new Set(
    texts
      .flatMap((text) => contentWords(text, overlapLimits.sourceChars))
      .filter((word) => word.length >= 3),
  );

const isWordChar = (char: string | undefined): boolean =>
  char !== undefined && /[\p{L}\p{N}]/u.test(char);

const mentions = (text: string, key: string): boolean => {
  if (key === '' || key.length > mentionKeyChars) return false;
  const haystack = text.slice(0, overlapLimits.sourceChars).toLowerCase();
  const needle = key.toLowerCase();
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + 1)) {
    if (!isWordChar(haystack[at - 1]) && !isWordChar(haystack[at + needle.length])) return true;
  }
  return false;
};

interface Score {
  readonly linked: number;
  readonly mention: number;
  readonly keywords: number;
}

const scoreOf = (object: RankedObject, key: string, targetWords: ReadonlySet<string>): Score => {
  const words = keywordsOf([object.title, object.excerpt]);
  let keywords = 0;
  for (const word of words) if (targetWords.has(word)) keywords += 1;
  return {
    linked: object.linkedToWorkItem === true ? 1 : 0,
    mention: mentions(object.title, key) || mentions(object.excerpt, key) ? 1 : 0,
    keywords,
  };
};

const relevant = (score: Score): boolean =>
  score.linked > 0 || score.mention > 0 || score.keywords > 0;

const scoredAgainst = <T extends RankedObject>(target: RankTarget, objects: readonly T[]) => {
  const targetWords = keywordsOf([target.title, target.excerpt]);
  return objects
    .map((object) => ({ object, score: scoreOf(object, target.workItemKey, targetWords) }))
    .toSorted(
      (left, right) =>
        right.score.linked - left.score.linked ||
        right.score.mention - left.score.mention ||
        right.score.keywords - left.score.keywords ||
        (left.object.objectId < right.object.objectId
          ? -1
          : left.object.objectId > right.object.objectId
            ? 1
            : 0),
    );
};

/**
 * Objects ranked best first against the work item (architecture.md, Flow 3): linked to it first,
 * then those that mention its key, then by how many distinct keywords they share with its title and
 * excerpt, then by object id, so the order never depends on how the store lists rows.
 */
export const rankObjects = <T extends RankedObject>(
  target: RankTarget,
  objects: readonly T[],
): readonly T[] => scoredAgainst(target, objects).map((entry) => entry.object);

/** Whether an evidence kind may enter the brief: a work item, comment or page, never the card or memory. */
export const isBriefKind = (kind: EvidenceKind): kind is BriefKind =>
  (briefKinds as readonly EvidenceKind[]).includes(kind);

/** The collab's work item's object id, as in `jira:KAN-1`. */
export const workItemIdOf = (workItemKey: string): ObjectId => `jira:${workItemKey}`;

/** The stored row of the work item the ranking compares with: the given seat's own row first, then any other. */
export const workItemTarget = (
  state: SharingState,
  preferSeat: SeatId,
): RankTarget & { readonly row: EvidenceObject | null } => {
  const workItemId = workItemIdOf(state.collab.workItemKey);
  const rows = state.evidence.filter(
    (row) => row.collabId === state.collab.id && row.objectId === workItemId,
  );
  const row = rows.find((candidate) => candidate.seat === preferSeat) ?? rows[0] ?? null;
  return {
    workItemKey: state.collab.workItemKey,
    title: row?.title ?? '',
    excerpt: row?.excerpt ?? '',
    row,
  };
};

/**
 * The initiator's objects that may enter the brief, one row each: never the work item itself, and
 * never an object that either seat holds as a card or memory item, or of an unknown kind (0013:
 * neither enters the brief), so the brief never takes the other person's card or memory.
 */
export const briefCandidates = (state: SharingState): readonly EvidenceObject[] => {
  const initiator = state.collab.initiatorSeat;
  if (otherSeat(initiator) === null) return [];
  const rows = state.evidence.filter((row) => row.collabId === state.collab.id);
  const excluded = new Set<ObjectId>([workItemIdOf(state.collab.workItemKey)]);
  for (const row of rows) if (!isBriefKind(row.kind)) excluded.add(row.objectId);
  return rows.filter((row) => {
    if (row.seat !== initiator || excluded.has(row.objectId)) return false;
    excluded.add(row.objectId);
    return true;
  });
};

/**
 * Proposes the brief, without a model call (architecture.md, Flow 3): after the work item, which
 * every brief leads with, up to `evidenceLimits.briefItems` of `briefCandidates`, ranked by
 * `rankObjects`: work items, comments and pages from the initiator's lens, never an object either
 * seat holds as its card or memory. An object needs a link to the work item, a mention of its key or a shared keyword. An
 * item that both people cannot read is `withheld`, every other is `proposed`. A collab whose
 * initiator is no seat gets no items.
 */
export const buildBrief = (state: SharingState): readonly BriefItem[] => {
  const target = workItemTarget(state, state.collab.initiatorSeat);
  return scoredAgainst(target, briefCandidates(state))
    .filter((entry) => relevant(entry.score))
    .slice(0, evidenceLimits.briefItems)
    .map(({ object }) => ({
      collabId: state.collab.id,
      objectId: object.objectId,
      status: isShared(sharedReaders(state, object.objectId)) ? 'proposed' : 'withheld',
    }));
};
