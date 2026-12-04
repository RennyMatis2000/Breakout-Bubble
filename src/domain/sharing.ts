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
 * The overlap check holds an item whose `paraphraseOverlap` score is above this (architecture.md,
 * Flow 4 step 6): more than a quarter of its windows private, or any of the absolute matches that
 * score 1 (a private run of `overlapLimits.run` units, or a whole short private text). This is
 * defence in depth, not proof: a model that rewrites private text in new words passes it.
 */
export const paraphraseThreshold = 0.25;

/**
 * The bounds and units of the overlap check. A unit is a content word, or, in a script written
 * without spaces (Han, Hiragana, Katakana, Thai, Hangul, Lao, Khmer, Myanmar), each overlapping run
 * of `gram` characters, so a lead-in or tail does not hide a copied sentence; a run made only of
 * Hiragana, in which Japanese writes its particles and endings, is left out like a function word.
 * `window` is the number of units in one window of the share score; `run` is how many of an item's
 * units, covered by private windows of `window` or `run` units, hold it whatever its length, and a
 * private title or excerpt of fewer than `run` units is held when the item contains all of it.
 * `textChars` is the longest crossing text it reads, and a longer text counts as full overlap, so
 * it is held; `sourceChars` is how much of each excerpt or title it reads, more than any view shows
 * of one.
 */
export const overlapLimits = {
  window: 3,
  run: 4,
  gram: 2,
  textChars: 4_000,
  sourceChars: 8_000,
} as const;

/** One item that would cross to the other side: a revealed claim, a gap, an ask's question or an answer, with its author's seat. */
export interface CrossingItem {
  readonly author: SeatId;
  readonly text: string;
  readonly citations: readonly ObjectId[];
}

/**
 * Why crossing held an item. `restricted-citation` and `restricted-overlap` mean it cites, or
 * overlaps the text of, a comment with a `visibility` restriction, which is readable by its own seat
 * only and so never crosses: no hold row releases it, and the panel shows it withheld without a
 * Share action. Only the reasons in `shareableReasons` can be shared by the item's owner.
 */
export type HoldReason =
  | 'unknown-author'
  | 'restricted-citation'
  | 'restricted-overlap'
  | 'private-citation'
  | 'private-overlap';

/** The hold reasons whose item its owner may share, so a `shared` hold row lets it cross. */
export const shareableReasons: readonly HoldReason[] = ['private-citation', 'private-overlap'];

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

const isRestricted = (rows: readonly EvidenceObject[]): boolean =>
  rows.some((row) => row.restricted !== false);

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
const spacelessRun =
  /([\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Thai}\p{scx=Hang}\p{scx=Laoo}\p{scx=Khmr}\p{scx=Mymr}]+)/u;

const stem = (word: string): string => {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
};

const tokensOf = (text: string, maxChars: number): readonly string[] =>
  text
    .slice(0, maxChars)
    .normalize('NFKD')
    .replace(marksAndFormat, '')
    .normalize('NFC')
    .toLowerCase()
    .split(nonWord)
    .filter((token) => token !== '');

/** The content words of a text, bounded to its first `maxChars` characters: case, accents, invisible format characters (zero-width spaces, soft hyphens), punctuation, whitespace and common function words removed, compatibility forms such as full-width letters folded, plurals folded. */
export const contentWords = (text: string, maxChars: number): readonly string[] =>
  tokensOf(text, maxChars)
    .filter((word) => !stopWords.has(word))
    .map(stem);

const hiraganaOnly = /^\p{sc=Hira}+$/u;

const gramsOf = (run: string, units: string[]): void => {
  const chars = Array.from(run);
  const grams =
    chars.length <= overlapLimits.gram
      ? [run]
      : chars
          .slice(0, chars.length - overlapLimits.gram + 1)
          .map((_, at) => chars.slice(at, at + overlapLimits.gram).join(''));
  for (const gram of grams) if (!hiraganaOnly.test(gram)) units.push(gram);
};

const unitsOf = (text: string, maxChars: number): readonly string[] => {
  const units: string[] = [];
  for (const token of tokensOf(text, maxChars)) {
    token.split(spacelessRun).forEach((part, at) => {
      if (at % 2 === 1) gramsOf(part, units);
      else if (part !== '' && !stopWords.has(part)) units.push(stem(part));
    });
  }
  return units;
};

const keyAt = (units: readonly string[], at: number, size: number): string =>
  units
    .slice(at, at + size)
    .toSorted()
    .join(' ');

const eachWindow = (
  units: readonly string[],
  size: number,
  known: ReadonlySet<string>,
  visit: (key: string, at: number) => void,
): void => {
  let inside = 0;
  for (let end = 0; end < units.length; end += 1) {
    if (known.has(units[end] ?? '')) inside += 1;
    if (end >= size && known.has(units[end - size] ?? '')) inside -= 1;
    const at = end + 1 - size;
    if (at >= 0 && inside === size) visit(keyAt(units, at, size), at);
  }
};

type WindowStarts = ReadonlyMap<number, ReadonlyMap<string, readonly number[]>>;
type Matches = Map<number, Set<string>>;

const startsOf = (units: readonly string[]): WindowStarts => {
  const known = new Set(units);
  const starts = new Map<number, Map<string, number[]>>();
  for (let size = 1; size <= overlapLimits.run; size += 1) {
    const bySize = new Map<string, number[]>();
    eachWindow(units, size, known, (key, at) => {
      const list = bySize.get(key);
      if (list === undefined) bySize.set(key, [at]);
      else list.push(at);
    });
    starts.set(size, bySize);
  }
  return starts;
};

const note = (matches: Matches, starts: WindowStarts, size: number, key: string): void => {
  if (starts.get(size)?.has(key) !== true) return;
  const keys = matches.get(size);
  if (keys === undefined) matches.set(size, new Set([key]));
  else keys.add(key);
};

const countOf = (matches: Matches, size: number): number => matches.get(size)?.size ?? 0;

const anyLeft = (matches: Matches): boolean => [...matches.values()].some((keys) => keys.size > 0);

const coveredUnits = (matches: Matches, starts: WindowStarts): number => {
  const covered = new Set<number>();
  for (const [size, keys] of matches) {
    for (const key of keys) {
      for (const at of starts.get(size)?.get(key) ?? []) {
        for (let unit = at; unit < at + size; unit += 1) covered.add(unit);
      }
    }
  }
  return covered.size;
};

/**
 * How much of a text repeats the private texts, from 0 to 1, leaving out what the shared texts also
 * say. Texts are compared in units (`overlapLimits`): content words, with case, accents,
 * punctuation, whitespace and function words removed, or overlapping character pairs in scripts
 * written without spaces. A window is a run of consecutive units compared as an unordered set, so
 * order inside it makes no difference; a window that also occurs in a shared text does not count.
 *
 * - The score is 1 when at least `run` (4) of the text's units lie in windows of `window` (3) or
 *   `run` units found in a private text: a private run of four content words, copied or reordered,
 *   wherever it sits and however long the text is.
 * - It is 1 when the text has, as consecutive units in any order, every unit of a private title or
 *   excerpt shorter than `run` units, such as a page titled "Layoffs planned".
 * - Otherwise it is the share of the text's windows of `window` units found in a private text; a
 *   text of fewer units is one window of them all.
 *
 * A text with no units scores 0; a text longer than `textChars`, or one that is not a string,
 * scores 1. The cost is linear in the bounded lengths: a source window is built only when all its
 * units occur in the text, and shared texts are read only once a private window matched.
 */
export const paraphraseOverlap = (
  text: string,
  privateTexts: readonly string[],
  sharedTexts: readonly string[] = [],
): number => {
  if (typeof text !== 'string' || text.length > overlapLimits.textChars) return 1;
  const units = unitsOf(text, overlapLimits.textChars);
  if (units.length === 0) return 0;
  const { window, run, sourceChars } = overlapLimits;
  const known = new Set(units);
  const starts = startsOf(units);
  const sizes = units.length < window ? [units.length] : [window, run];
  const found: Matches = new Map();
  const whole: Matches = new Map();
  for (const source of privateTexts) {
    const sourceUnits = unitsOf(source, sourceChars);
    const length = sourceUnits.length;
    if (length > 0 && length < run) note(whole, starts, length, keyAt(sourceUnits, 0, length));
    for (const size of sizes) {
      eachWindow(sourceUnits, size, known, (key) => {
        note(found, starts, size, key);
      });
    }
  }
  for (const source of sharedTexts) {
    if (!anyLeft(found) && !anyLeft(whole)) break;
    const sourceUnits = unitsOf(source, sourceChars);
    for (const size of new Set([...found.keys(), ...whole.keys()])) {
      eachWindow(sourceUnits, size, known, (key) => {
        found.get(size)?.delete(key);
        whole.get(size)?.delete(key);
      });
    }
  }
  if (anyLeft(whole)) return 1;
  if (units.length < window) return countOf(found, units.length) > 0 ? 1 : 0;
  if (coveredUnits(found, starts) >= run) return 1;
  return countOf(found, window) / (starts.get(window)?.size ?? 1);
};

const isList = (value: unknown): boolean => Array.isArray(value);

const hold = (reason: HoldReason, objectIds: readonly ObjectId[] = []): CrossingDecision => ({
  outcome: 'hold',
  reason,
  objectIds,
});

/**
 * Whether an item may cross to the other side (0004). It is held, in this order: when its author is
 * no seat (`unknown-author`); when it cites a comment with a `visibility` restriction
 * (`restricted-citation`, with those objects); when it cites an object that either person cannot
 * read, an unknown object included (`private-citation`, with those objects); or when its text
 * overlaps the author's private text above `paraphraseThreshold` (`restricted-overlap` when the
 * author's restricted comments alone overlap it, otherwise `private-overlap`). The private text is
 * the title and excerpt of every object in the author's lens the other person cannot read, the card
 * and such memory included; text of objects both can read does not count. Run it on the stored
 * item after the model answers, so no model output can push a private object across.
 */
export const crossing = (state: SharingState, item: CrossingItem): CrossingDecision => {
  const other = otherSeat(item.author);
  if (other === null) return hold('unknown-author');
  if (!isList(item.citations)) return hold('private-citation');
  const byObject = rowsByObject(state);
  const rowsOf = (objectId: ObjectId): readonly EvidenceObject[] => byObject.get(objectId) ?? [];
  const restrictedCitations = item.citations.filter((objectId) => isRestricted(rowsOf(objectId)));
  if (restrictedCitations.length > 0) return hold('restricted-citation', restrictedCitations);
  const privateCitations = item.citations.filter(
    (objectId) => !isShared(readersOf(rowsOf(objectId))),
  );
  if (privateCitations.length > 0) return hold('private-citation', privateCitations);

  const privateTexts: string[] = [];
  const restrictedTexts: string[] = [];
  const sharedTexts: string[] = [];
  for (const rows of byObject.values()) {
    const readers = readersOf(rows);
    if (isShared(readers)) {
      for (const row of rows) sharedTexts.push(row.title, row.excerpt);
    } else if (!readers[other]) {
      const texts = isRestricted(rows) ? restrictedTexts : privateTexts;
      for (const row of rows) {
        if (row.seat === item.author) texts.push(row.title, row.excerpt);
      }
    }
  }
  const overlaps = (texts: readonly string[]): boolean =>
    paraphraseOverlap(item.text, texts, sharedTexts) > paraphraseThreshold;
  if (!overlaps([...restrictedTexts, ...privateTexts])) return { outcome: 'share' };
  return hold(overlaps(restrictedTexts) ? 'restricted-overlap' : 'private-overlap');
};

/**
 * Whether an item reaches the other side, failing closed (architecture.md, `hold`): never when
 * `crossing` held it for a reason outside `shareableReasons`, such as a restricted comment, whatever
 * its `hold` rows say; when the item has a `hold` row, only if every such row is `shared` and owned
 * by the item's seat; when it has none, only if `crossing` shares it, so an item whose row is not
 * yet written stays withheld.
 */
export const crosses = (
  decision: CrossingDecision,
  holds: readonly Hold[],
  key: HoldKey,
): boolean => {
  if (decision.outcome !== 'share' && !shareableReasons.includes(decision.reason)) return false;
  const rows = holds.filter(
    (row) =>
      row.collabId === key.collabId && row.itemKind === key.itemKind && row.itemId === key.itemId,
  );
  if (rows.length > 0) {
    return rows.every((row) => row.status === 'shared' && row.seat === key.owner);
  }
  return decision.outcome === 'share';
};
