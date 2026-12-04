import type {
  CollabState,
  EvidenceObject,
  Hold,
  HoldItemKind,
  ObjectId,
  Readers,
  SeatId,
} from './types';

/** What the sharing rules read: the collab and the stored evidence of both seats. */
export type SharingState = Pick<CollabState, 'collab' | 'evidence'>;

/**
 * The overlap check holds an item when more than this share of its three-word windows appear in
 * the author's private text (architecture.md, Flow 4 step 6). A quarter catches a claim that copies
 * or reorders a private run of about four content words or more, while a claim that only shares
 * scattered words, or text both people can read, stays under it. This is defence in depth, not
 * proof: a model that rewrites private text in new words passes it.
 */
export const paraphraseThreshold = 0.25;

/**
 * The bounds of the overlap check. `window` is the number of content words in one window;
 * `textChars` is the longest crossing text it reads, and a longer text counts as full overlap, so
 * it is held; `sourceChars` is how much of each excerpt or title it reads, more than any view
 * shows of one.
 */
export const overlapLimits = { window: 3, textChars: 4_000, sourceChars: 8_000 } as const;

/** One item that would cross to the other side: a revealed claim, a gap, an ask's question or an answer, with its author's seat. */
export interface CrossingItem {
  readonly author: SeatId;
  readonly text: string;
  readonly citations: readonly ObjectId[];
}

/** Why crossing held an item. */
export type HoldReason = 'unknown-author' | 'private-citation' | 'private-overlap';

/** Whether an item may cross: `share`, or `hold` with the reason and, for a private citation, the cited objects the other person cannot read. */
export type CrossingDecision =
  | { readonly outcome: 'share' }
  | {
      readonly outcome: 'hold';
      readonly reason: HoldReason;
      readonly objectIds: readonly ObjectId[];
    };

/** The key of the `hold` row of one item, and the seat that owns the item. */
export interface HoldKey {
  readonly collabId: string;
  readonly itemKind: HoldItemKind;
  readonly itemId: string;
  readonly owner: SeatId;
}

/** The other seat, or null for a value that is no seat. */
export const otherSeat = (seat: SeatId): SeatId | null =>
  seat === 'A' ? 'B' : seat === 'B' ? 'A' : null;

const readerFlag = (readers: unknown, seat: SeatId): boolean =>
  typeof readers === 'object' &&
  readers !== null &&
  Object.hasOwn(readers, seat) &&
  Reflect.get(readers, seat) === true;

const canRead = (rows: readonly EvidenceObject[], seat: SeatId): boolean =>
  rows.length > 0 &&
  rows.every((row) => row.restricted === false || row.seat === seat) &&
  (rows.some((row) => row.seat === seat) || rows.every((row) => readerFlag(row.readers, seat)));

const rowsByObject = (state: SharingState): ReadonlyMap<ObjectId, readonly EvidenceObject[]> => {
  const rows = new Map<ObjectId, EvidenceObject[]>();
  for (const row of state.evidence) {
    if (row.collabId !== state.collab.id) continue;
    const list = rows.get(row.objectId);
    if (list === undefined) rows.set(row.objectId, [row]);
    else list.push(row);
  }
  return rows;
};

const readersOf = (rows: readonly EvidenceObject[]): Readers => ({
  A: canRead(rows, 'A'),
  B: canRead(rows, 'B'),
});

/**
 * Which seats can read one object, from every stored row of it in this collab. A seat reads it when
 * the object is in its own lens, or when every row of it says that seat reads it; a restricted
 * comment is read by its own seat only; an object with no row is read by nobody.
 */
export const sharedReaders = (state: SharingState, objectId: ObjectId): Readers =>
  readersOf(rowsByObject(state).get(objectId) ?? []);

/** Whether both seats read an object; a missing or malformed flag reads as false. */
export const isShared = (readers: Readers): boolean =>
  readerFlag(readers, 'A') && readerFlag(readers, 'B');

const stopWords: ReadonlySet<string> = new Set(
  (
    'a about above after again all also am an and any are as at be been before being below between ' +
    'both but by can could did do does doing down during each few for from further had has have ' +
    'having he her here hers him his how i if in into is it its itself just me more most my no nor ' +
    'not now of off on once only or other our ours out over own same she should so some such than ' +
    'that the their theirs them then there these they this those through to too under until up ' +
    'very was we were what when where which while who whom why will with would you your yours'
  ).split(' '),
);

const nonWord = /[^\p{L}\p{N}]+/u;
const marksAndFormat = /[\p{M}\p{Cf}]/gu;

const stem = (word: string): string => {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
};

/** The content words of a text, bounded to its first `maxChars` characters: case, accents, invisible format characters (zero-width spaces, soft hyphens), punctuation, whitespace and common function words removed, compatibility forms such as full-width letters folded, plurals folded. */
export const contentWords = (text: string, maxChars: number): readonly string[] =>
  text
    .slice(0, maxChars)
    .normalize('NFKD')
    .replace(marksAndFormat, '')
    .toLowerCase()
    .split(nonWord)
    .filter((word) => word !== '' && !stopWords.has(word))
    .map(stem);

const windowsOf = (words: readonly string[], size: number): Set<string> => {
  const windows = new Set<string>();
  for (let at = 0; at + size <= words.length; at += 1) {
    windows.add(
      words
        .slice(at, at + size)
        .toSorted()
        .join(' '),
    );
  }
  return windows;
};

const sourceWindows = (texts: readonly string[], size: number): Set<string> => {
  const windows = new Set<string>();
  for (const text of texts) {
    for (const window of windowsOf(contentWords(text, overlapLimits.sourceChars), size)) {
      windows.add(window);
    }
  }
  return windows;
};

/**
 * The share of a text's windows of `overlapLimits.window` content words, each compared as an
 * unordered set, that occur in the private texts and in none of the shared texts: 0 for none, 1
 * for all. Case, accents, punctuation, whitespace and word order inside a window make no
 * difference. A text of fewer content words is one window of them all; a text with no content
 * words scores 0; a text longer than `overlapLimits.textChars`, or one that is not a string,
 * scores 1. The cost is linear in the bounded lengths.
 */
export const paraphraseOverlap = (
  text: string,
  privateTexts: readonly string[],
  sharedTexts: readonly string[] = [],
): number => {
  if (typeof text !== 'string' || text.length > overlapLimits.textChars) return 1;
  const words = contentWords(text, overlapLimits.textChars);
  if (words.length === 0) return 0;
  const size = Math.min(overlapLimits.window, words.length);
  const windows = windowsOf(words, size);
  const privateWindows = sourceWindows(privateTexts, size);
  const sharedWindows = sourceWindows(sharedTexts, size);
  let matched = 0;
  for (const window of windows) {
    if (privateWindows.has(window) && !sharedWindows.has(window)) matched += 1;
  }
  return matched / windows.size;
};

const isList = (value: unknown): boolean => Array.isArray(value);

const hold = (reason: HoldReason, objectIds: readonly ObjectId[] = []): CrossingDecision => ({
  outcome: 'hold',
  reason,
  objectIds,
});

/**
 * Whether an item may cross to the other side (0004). It is held when its author is no seat, when
 * it cites an object that either person cannot read (an unknown object included), or when its text
 * overlaps the author's private text above `paraphraseThreshold`. The private text is the title and
 * excerpt of every object in the author's lens the other person cannot read, the card and such
 * memory included; text of objects both can read does not count. Run it on the stored item after
 * the model answers, so no model output can push a private object across.
 */
export const crossing = (state: SharingState, item: CrossingItem): CrossingDecision => {
  const other = otherSeat(item.author);
  if (other === null) return hold('unknown-author');
  if (!isList(item.citations)) return hold('private-citation');
  const byObject = rowsByObject(state);
  const privateCitations = item.citations.filter(
    (objectId) => !isShared(readersOf(byObject.get(objectId) ?? [])),
  );
  if (privateCitations.length > 0) return hold('private-citation', privateCitations);

  const privateTexts: string[] = [];
  const sharedTexts: string[] = [];
  for (const rows of byObject.values()) {
    const readers = readersOf(rows);
    if (isShared(readers)) {
      for (const row of rows) sharedTexts.push(row.title, row.excerpt);
    } else if (!readers[other]) {
      for (const row of rows) {
        if (row.seat === item.author) privateTexts.push(row.title, row.excerpt);
      }
    }
  }
  return paraphraseOverlap(item.text, privateTexts, sharedTexts) > paraphraseThreshold
    ? hold('private-overlap')
    : { outcome: 'share' };
};

/**
 * Whether an item reaches the other side, failing closed (architecture.md, `hold`): when the item
 * has a `hold` row, only if every such row is `shared` and owned by the item's seat; when it has
 * none, only if `crossing` shares it, so an item whose row is not yet written stays withheld.
 */
export const crosses = (
  decision: CrossingDecision,
  holds: readonly Hold[],
  key: HoldKey,
): boolean => {
  const rows = holds.filter(
    (row) =>
      row.collabId === key.collabId && row.itemKind === key.itemKind && row.itemId === key.itemId,
  );
  if (rows.length > 0) {
    return rows.every((row) => row.status === 'shared' && row.seat === key.owner);
  }
  return decision.outcome === 'share';
};
