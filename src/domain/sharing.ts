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
 * score 1 (a private run of `overlapLimits.run` units, a whole short private text, or a private
 * window that states a figure). This is defence in depth, not proof (0004): a model that rewrites
 * private text in new words, synonyms included, passes it.
 */
export const paraphraseThreshold = 0.25;

/**
 * The bounds and units of the overlap check. A unit is a content word, or, in a script written
 * without spaces (Han, Hiragana, Katakana, Thai, Hangul, Lao, Khmer, Myanmar), each overlapping run
 * of `gram` characters inside a segment, so a lead-in or tail does not hide a copied sentence.
 * Segments end at Hiragana, in which Japanese writes its particles and endings, and at a small fixed
 * list of common Chinese function words, pronouns and modals (simplified and traditional, such as
 * 我们 "we", 应该 "should", 必须 "must", 继续 "keep on", 的), with three generic words of software
 * talk (开发 "develop", 功能 "feature", 本季度 "this quarter"), so phrasing that English drops as
 * function words holds nothing by itself.
 *
 * - `window` is the number of consecutive units in one window of the share score.
 * - `run` units of the item that lie within `span` consecutive units of a private text, in any
 *   order, hold it whatever its length; in a script without spaces the run must be consecutive.
 * - `distinct` is how many distinctive units (no digit, and not found in any text both people can
 *   read) a private text needs before it can hold anything, and a text shorter than `window` units
 *   before it can be held.
 * - `figureDigits` is the shortest figure (after `1,500`, `$1.5k` and `1.5 thousand` are folded to
 *   `1500`) that holds a private window of `window` units by itself.
 * - `textChars` is the longest crossing text it reads, and a longer text counts as full overlap, so
 *   it is held; `sourceChars` is how much of each excerpt or title it reads, more than any view
 *   shows of one.
 */
export const overlapLimits = {
  window: 3,
  run: 4,
  span: 6,
  gram: 2,
  distinct: 2,
  figureDigits: 3,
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
    'having he her here hers him his how i if in into is it its itself just may me might more most ' +
    'must my need needs no nor not now of off on once only or other our ours out over own same shall ' +
    'she should so some such than that the their theirs them then there these they this those ' +
    'through to too under until up very was we were what when where which while who whom why will ' +
    'with would you your yours s t d m ll re ve don doesn didn isn aren wasn weren hasn haven hadn ' +
    'won wouldn shouldn couldn mustn'
  ).split(' '),
);

const cjkStopWords: ReadonlySet<string> = new Set(
  (
    '我们 我們 你们 你們 他们 他們 她们 她們 它们 它們 咱们 咱們 大家 应该 應該 必须 必須 需要 可以 ' +
    '能够 能夠 已经 已經 继续 繼續 然后 然後 因为 因為 所以 但是 如果 还是 還是 或者 而且 以及 并且 ' +
    '並且 就是 不是 没有 沒有 这个 這個 那个 那個 这些 這些 那些 这样 這樣 什么 什麼 怎么 怎麼 为了 ' +
    '為了 关于 關於 之前 之后 之後 以前 以后 以後 现在 現在 目前 一个 一個 本季度 开发 開發 功能 ' +
    '的 了 是 在 和 与 與 也 都 就 还 還 再 又 把 被 让 讓 对 對 这 這 那 我 你 他 她 它 吗 嗎 呢 吧 啊 ' +
    '着 著 过 過 将 將 而 及 或 并 並 之 其 此 该 該 本 很 更'
  ).split(' '),
);

const cjkStopLength = 3;

const lookAlikes: ReadonlyMap<string, string> = new Map(
  (
    '0410A 0412B 0415E 0405S 0406I 0408J 041AK 041CM 041DH 041EO 0420P 0421C 0422T 0423Y 0425X ' +
    '04AEY 04C0I 0500D 051AQ 051CW 04BAH 0430a 0432b 0435e 0455s 0456i 0458j 043Ak 043Cm 043Dh ' +
    '043Eo 0440p 0441c 0442t 0443y 0445x 04AFy 04CFl 0501d 051Bq 051Dw 04BBh 044Cb 0391A 0392B ' +
    '0395E 0396Z 0397H 0399I 039AK 039CM 039DN 039FO 03A1P 03A4T 03A5Y 03A7X 03F9C 037FJ 03B1a ' +
    '03B2b 03B3y 03B5e 03B7n 03B9i 03BAk 03BDv 03BFo 03C1p 03C4t 03C5u 03C7x 03F2c 03F3j 0131i ' +
    '0251a 0261g'
  )
    .split(' ')
    .map((pair): [string, string] => [
      String.fromCodePoint(Number.parseInt(pair.slice(0, 4), 16)),
      pair.slice(4),
    ]),
);

const lookAlike = new RegExp(`[${[...lookAlikes.keys()].join('')}]`, 'gu');
const invisible = /[\p{M}\p{Cf}\p{Default_Ignorable_Code_Point}\p{sc=Brai}]/gu;
const keyHyphen = /(?<=(?<![\p{L}\p{N}])[a-z][a-z0-9]*)-(?=\d+(?![\p{L}\p{N}]))/gu;
const figure =
  /(?<![\p{L}\p{N}])(\d{1,3}(?:[,']\d{3})+|\d+)(?:\.(\d+))?(?:\s?(thousand|million|billion)|(k|m|bn)|st|nd|rd|th)?(?![\p{L}\p{N}])/gu;
const nonWord = /[^\p{L}\p{N}]+/u;
const spacelessScripts =
  '\\p{scx=Han}\\p{scx=Hira}\\p{scx=Kana}\\p{scx=Thai}\\p{scx=Hang}\\p{scx=Laoo}\\p{scx=Khmr}\\p{scx=Mymr}';
const spacelessRun = new RegExp(`([${spacelessScripts}]+)`, 'u');
const spacelessChar = new RegExp(`[${spacelessScripts}]`, 'u');
const hiragana = /^\p{sc=Hira}$/u;
const vowel = /[aeiouy]/;
const doubled = /([bcdfghjkmnpqrtvwx])\1$/;
const plainWord = /^[a-z]+$/;

const scales: Readonly<Record<string, number>> = {
  k: 1e3,
  thousand: 1e3,
  m: 1e6,
  million: 1e6,
  bn: 1e9,
  billion: 1e9,
};

const figureDigitsMax = 15;

const foldFigure = (
  match: string,
  whole: string,
  fraction: string | undefined,
  word: string | undefined,
  short: string | undefined,
): string => {
  const digits = whole.replace(/\D/g, '');
  if (digits.length > figureDigitsMax) return match;
  const scale = scales[word ?? short ?? ''] ?? 1;
  const value = Number(`${digits}.${fraction ?? '0'}`) * scale;
  if (scale > 1 || Number.isInteger(value)) return String(Math.round(value));
  return String(value).replace('.', 'p');
};

const stem = (word: string): string => {
  if (!plainWord.test(word)) return word;
  let stemmed = word;
  if (stemmed.length > 4 && /ie[sd]$/.test(stemmed)) stemmed = `${stemmed.slice(0, -3)}y`;
  else if (stemmed.length > 3 && stemmed.endsWith('s') && !/(?:ss|us|is)$/.test(stemmed)) {
    stemmed = stemmed.slice(0, -1);
  }
  if (stemmed.length > 4 && stemmed.endsWith('eed')) stemmed = stemmed.slice(0, -1);
  else {
    const base = stemmed.replace(/(?:ing|ed)$/, '');
    if (base !== stemmed && base.length >= 3 && vowel.test(base)) stemmed = base;
  }
  if (stemmed.length >= 6 && stemmed.endsWith('er') && vowel.test(stemmed.slice(0, -2))) {
    stemmed = stemmed.slice(0, -2);
  }
  if (doubled.test(stemmed)) stemmed = stemmed.slice(0, -1);
  if (stemmed.length > 3 && stemmed.endsWith('e')) stemmed = stemmed.slice(0, -1);
  return stemmed;
};

const toLatin = (char: string): string => lookAlikes.get(char) ?? char;

const tokensOf = (text: string, maxChars: number): readonly string[] =>
  text
    .slice(0, maxChars)
    .replace(lookAlike, toLatin)
    .normalize('NFKD')
    .replace(invisible, '')
    .replace(lookAlike, toLatin)
    .normalize('NFC')
    .toLowerCase()
    .replace(keyHyphen, '')
    .replace(figure, foldFigure)
    .split(nonWord)
    .filter((token) => token !== '');

const wordOf = (token: string): string | null => {
  if (stopWords.has(token)) return null;
  const stemmed = stem(token);
  return stopWords.has(stemmed) ? null : stemmed;
};

/**
 * The content words of a text, bounded to its first `maxChars` characters: case, accents, invisible
 * and filler characters (zero-width spaces, soft hyphens, Hangul fillers), punctuation, whitespace
 * and common function words, auxiliaries and modals removed; compatibility forms such as full-width
 * letters, and the common Cyrillic and Greek look-alikes of Latin letters, folded to Latin; plurals,
 * possessives and the endings -ed, -ing and -er folded; figures folded (`$240,000` and `240k` are
 * both `240000`), and a work item key such as `KAN-1` kept as one word.
 */
export const contentWords = (text: string, maxChars: number): readonly string[] =>
  tokensOf(text, maxChars).flatMap((token) => wordOf(token) ?? []);

const stopLengthAt = (chars: readonly string[], at: number): number => {
  if (hiragana.test(chars[at] ?? '')) return 1;
  let candidate = '';
  let found = 0;
  for (let length = 1; length <= cjkStopLength && at + length <= chars.length; length += 1) {
    candidate += chars[at + length - 1] ?? '';
    if (cjkStopWords.has(candidate)) found = length;
  }
  return found;
};

const gramsOf = (segment: readonly string[], units: string[]): void => {
  const { gram } = overlapLimits;
  const last = Math.max(0, segment.length - gram);
  for (let at = 0; at <= last; at += 1) {
    let unit = '';
    for (let char = at; char < Math.min(segment.length, at + gram); char += 1) {
      unit += segment[char] ?? '';
    }
    units.push(unit);
  }
};

const spacelessUnits = (run: string, units: string[]): void => {
  const chars = Array.from(run);
  let segment: string[] = [];
  for (let at = 0; at < chars.length;) {
    const stop = stopLengthAt(chars, at);
    if (stop === 0) {
      segment.push(chars[at] ?? '');
      at += 1;
      continue;
    }
    if (segment.length > 0) gramsOf(segment, units);
    segment = [];
    at += stop;
  }
  if (segment.length > 0) gramsOf(segment, units);
};

const unitsOf = (text: string, maxChars: number): readonly string[] => {
  const units: string[] = [];
  for (const token of tokensOf(text, maxChars)) {
    token.split(spacelessRun).forEach((part, at) => {
      if (at % 2 === 1) spacelessUnits(part, units);
      else if (part !== '') {
        const word = wordOf(part);
        if (word !== null) units.push(word);
      }
    });
  }
  return units;
};

const idRange = 8_192;

const sortedKey = (ids: number[]): number => {
  for (let at = 1; at < ids.length; at += 1) {
    const id = ids[at] ?? 0;
    let to = at;
    while (to > 0 && (ids[to - 1] ?? 0) > id) {
      ids[to] = ids[to - 1] ?? 0;
      to -= 1;
    }
    ids[to] = id;
  }
  let key = 0;
  for (const id of ids) key = key * idRange + id + 1;
  return key;
};

interface Indexed {
  readonly ids: ReadonlyMap<string, number>;
  readonly words: readonly boolean[];
}

const sequenceOf = (units: readonly string[], index: Indexed): readonly number[] =>
  units.map((unit) => index.ids.get(unit) ?? -1);

const eachWindow = (
  sequence: readonly number[],
  size: number,
  visit: (key: number, at: number) => void,
): void => {
  const scratch: number[] = [];
  let known = 0;
  for (let end = 0; end < sequence.length; end += 1) {
    if ((sequence[end] ?? -1) >= 0) known += 1;
    if (end >= size && (sequence[end - size] ?? -1) >= 0) known -= 1;
    const at = end + 1 - size;
    if (at < 0 || known !== size) continue;
    scratch.length = 0;
    for (let unit = at; unit <= end; unit += 1) scratch.push(sequence[unit] ?? -1);
    visit(sortedKey(scratch), at);
  }
};

const eachRun = (
  sequence: readonly number[],
  index: Indexed,
  visit: (key: number, positions: readonly number[]) => void,
): void => {
  const { run, span } = overlapLimits;
  const picked: number[] = [];
  const scratch: number[] = [];
  const extend = (from: number, end: number): void => {
    if (picked.length === run) {
      scratch.length = 0;
      let words = true;
      for (const position of picked) {
        const id = sequence[position] ?? -1;
        if (scratch.includes(id)) return;
        scratch.push(id);
        if (index.words[id] !== true) words = false;
      }
      if (words || (picked[run - 1] ?? 0) - (picked[0] ?? 0) === run - 1) {
        visit(sortedKey(scratch), picked);
      }
      return;
    }
    for (let next = from; next < end; next += 1) {
      if ((sequence[next] ?? -1) < 0) continue;
      picked.push(next);
      extend(next + 1, end);
      picked.pop();
    }
  };
  for (let first = 0; first < sequence.length; first += 1) {
    const id = sequence[first] ?? -1;
    if (id < 0) continue;
    picked.push(first);
    extend(first + 1, Math.min(sequence.length, first + (index.words[id] === true ? span : run)));
    picked.pop();
  }
};

const isFigure = (unit: string): boolean =>
  /^\d+$/.test(unit) && unit.length >= overlapLimits.figureDigits;

const distinctiveCount = (units: readonly string[], shared: ReadonlySet<string>): number =>
  new Set(units.filter((unit) => !/\d/.test(unit) && !shared.has(unit))).size;

interface Found {
  readonly windows: Map<number, Set<number>>;
  readonly whole: Map<number, Set<number>>;
  readonly runs: Set<number>;
}

const anyFound = (found: Found): boolean =>
  found.runs.size > 0 ||
  [...found.windows.values(), ...found.whole.values()].some((keys) => keys.size > 0);

const add = (map: Map<number, Set<number>>, size: number, key: number): void => {
  const keys = map.get(size);
  if (keys === undefined) map.set(size, new Set([key]));
  else keys.add(key);
};

/**
 * How much of a text repeats the private texts, from 0 to 1, leaving out what the shared texts also
 * say. Texts are compared in units (`overlapLimits`): content words as `contentWords` folds them, or
 * overlapping character pairs in scripts written without spaces. A window is a run of consecutive
 * units compared as an unordered set, so order inside it makes no difference; a window or run that
 * also occurs in a shared text does not count, and a private text with fewer than `distinct`
 * distinctive units (a one-word comment such as "+1" or "Ship it.", or one made only of figures,
 * keys and words a shared text has) holds nothing by itself.
 *
 * - The score is 1 when at least `run` (4) of the text's units are covered by windows of `window`
 *   (3) found in a private text, or by `run` distinct units that lie within `span` (6) consecutive
 *   units in both, in any order: a private run of four content words, copied, reordered or with a
 *   word left out or put in, wherever it sits and however long the text is.
 * - It is 1 when the text has, as consecutive units in any order, every unit of a private title or
 *   excerpt shorter than `run` units, such as a page titled "Layoffs planned".
 * - It is 1 when a window of `window` units found in a private text has a figure of
 *   `figureDigits` digits or more, such as "renewal worth $240,000" against "renewal is worth 240k".
 * - Otherwise it is the share of the text's windows of `window` units found in a private text; a
 *   text of fewer units is held only when it has `distinct` distinctive units and a private text
 *   has them all in a row.
 *
 * A text with no units scores 0; a text longer than `textChars`, or one that is not a string,
 * scores 1. The cost is linear in the bounded lengths: units get small integer ids from the text,
 * a source window or run is built only when all its units occur in the text (at most ten runs per
 * unit), and shared texts are read only once a private window matched.
 */
export const paraphraseOverlap = (
  text: string,
  privateTexts: readonly string[],
  sharedTexts: readonly string[] = [],
): number => {
  if (typeof text !== 'string' || text.length > overlapLimits.textChars) return 1;
  const units = unitsOf(text, overlapLimits.textChars);
  if (units.length === 0) return 0;
  const { window, run, distinct, sourceChars } = overlapLimits;
  const ids = new Map<string, number>();
  for (const unit of units) if (!ids.has(unit)) ids.set(unit, ids.size);
  const index: Indexed = {
    ids,
    words: [...ids.keys()].map((unit) => !spacelessChar.test(unit)),
  };
  const sequence = sequenceOf(units, index);
  const size = Math.min(window, units.length);
  const starts = new Map<number, Map<number, number[]>>();
  for (let length = 2; length < run; length += 1) {
    const bySize = new Map<number, number[]>();
    eachWindow(sequence, length, (key, at) => {
      const list = bySize.get(key);
      if (list === undefined) bySize.set(key, [at]);
      else list.push(at);
    });
    starts.set(length, bySize);
  }
  const runs = new Map<number, (readonly number[])[]>();
  eachRun(sequence, index, (key, positions) => {
    const list = runs.get(key);
    if (list === undefined) runs.set(key, [[...positions]]);
    else list.push([...positions]);
  });

  let sharedUnits: readonly (readonly string[])[] | null = null;
  const sharedOnce = (): readonly (readonly string[])[] => {
    sharedUnits ??= sharedTexts.map((source) => unitsOf(source, sourceChars));
    return sharedUnits;
  };
  let sharedWords: ReadonlySet<string> | null = null;
  const sharedSet = (): ReadonlySet<string> => {
    sharedWords ??= new Set(sharedOnce().flat());
    return sharedWords;
  };

  const found: Found = { windows: new Map(), whole: new Map(), runs: new Set() };
  for (const source of privateTexts) {
    const sourceUnits = unitsOf(source, sourceChars);
    const sourceSequence = sequenceOf(sourceUnits, index);
    const candidate: Found = { windows: new Map(), whole: new Map(), runs: new Set() };
    const length = sourceUnits.length;
    if (length >= 2 && length < run && sourceSequence.every((id) => id >= 0)) {
      const key = sortedKey([...sourceSequence]);
      if (starts.get(length)?.has(key) === true) add(candidate.whole, length, key);
    }
    if (size >= 2) {
      eachWindow(sourceSequence, size, (key) => {
        if (starts.get(size)?.has(key) === true) add(candidate.windows, size, key);
      });
    }
    eachRun(sourceSequence, index, (key) => {
      if (runs.has(key)) candidate.runs.add(key);
    });
    if (!anyFound(candidate) || distinctiveCount(sourceUnits, sharedSet()) < distinct) continue;
    for (const [length, keys] of candidate.whole)
      for (const key of keys) add(found.whole, length, key);
    for (const [length, keys] of candidate.windows) {
      for (const key of keys) add(found.windows, length, key);
    }
    for (const key of candidate.runs) found.runs.add(key);
  }
  if (!anyFound(found)) return 0;
  for (const sourceUnits of sharedOnce()) {
    if (!anyFound(found)) break;
    const sourceSequence = sequenceOf(sourceUnits, index);
    for (const length of new Set([...found.windows.keys(), ...found.whole.keys()])) {
      eachWindow(sourceSequence, length, (key) => {
        found.windows.get(length)?.delete(key);
        found.whole.get(length)?.delete(key);
      });
    }
    if (found.runs.size > 0) {
      eachRun(sourceSequence, index, (key) => {
        found.runs.delete(key);
      });
    }
  }

  if ([...found.whole.values()].some((keys) => keys.size > 0)) return 1;
  const matched = found.windows.get(size) ?? new Set<number>();
  if (units.length < window) {
    return matched.size > 0 && distinctiveCount(units, sharedSet()) >= distinct ? 1 : 0;
  }
  const covered = new Set<number>();
  for (const key of matched) {
    for (const at of starts.get(window)?.get(key) ?? []) {
      for (let unit = at; unit < at + window; unit += 1) covered.add(unit);
    }
  }
  for (const key of found.runs) {
    for (const positions of runs.get(key) ?? []) for (const unit of positions) covered.add(unit);
  }
  if (covered.size >= run) return 1;
  for (const key of matched) {
    const at = starts.get(window)?.get(key)?.[0] ?? 0;
    if (units.slice(at, at + window).some(isFigure)) return 1;
  }
  return matched.size / (starts.get(window)?.size ?? 1);
};

const isList = (value: unknown): boolean => Array.isArray(value);

const hold = (reason: HoldReason, objectIds: readonly ObjectId[] = []): CrossingDecision => ({
  outcome: 'hold',
  reason,
  objectIds,
});

/**
 * Whether an item may cross to the other side (0004). Every check runs before a shareable reason
 * is returned, so a reason outside `shareableReasons` always wins. It is held: when its author is no
 * seat (`unknown-author`); when it cites a comment with a `visibility` restriction
 * (`restricted-citation`, with those objects); when its text overlaps the author's restricted
 * comments above `paraphraseThreshold` (`restricted-overlap`), whatever else it cites; when its
 * citations are not a list, or cite an object that either person cannot read, an unknown object
 * included (`private-citation`, with those objects); or when its text overlaps the author's private
 * text above the threshold (`private-overlap`). The private text is the title and excerpt of every
 * object in the author's lens the other person cannot read, the card and such memory included;
 * text of objects both can read does not count. Run it on the stored item after the model answers,
 * so no model output can push a private object across.
 */
export const crossing = (state: SharingState, item: CrossingItem): CrossingDecision => {
  const other = otherSeat(item.author);
  if (other === null) return hold('unknown-author');
  const byObject = rowsByObject(state);
  const rowsOf = (objectId: ObjectId): readonly EvidenceObject[] => byObject.get(objectId) ?? [];
  const citations = isList(item.citations) ? item.citations : null;
  const restrictedCitations = (citations ?? []).filter((objectId) =>
    isRestricted(rowsOf(objectId)),
  );
  if (restrictedCitations.length > 0) return hold('restricted-citation', restrictedCitations);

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
  if (restrictedTexts.length > 0 && overlaps(restrictedTexts)) return hold('restricted-overlap');
  if (citations === null) return hold('private-citation');
  const privateCitations = citations.filter((objectId) => !isShared(readersOf(rowsOf(objectId))));
  if (privateCitations.length > 0) return hold('private-citation', privateCitations);
  if (!overlaps([...restrictedTexts, ...privateTexts])) return { outcome: 'share' };
  return hold('private-overlap');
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
