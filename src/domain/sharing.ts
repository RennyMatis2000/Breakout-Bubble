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
 * score 1 (a private run of `overlapLimits.run` units, a whole short private text, a private window
 * that states a figure, or a word that mixes Latin with look-alike letters of another alphabet).
 * This is defence in depth, not proof (0004): a model that rewrites private text in new words,
 * synonyms and spelled-out numbers included, passes it.
 */
export const paraphraseThreshold = 0.25;

/**
 * The bounds and units of the overlap check. A unit is a content word, a negation (every English
 * negation and `n't` contraction, and the Japanese negative endings ない, なかっ, なく, なけれ,
 * ません and ず, all fold to the one unit `not`), or, in a script written without spaces (Han,
 * Hiragana, Katakana, Thai, Hangul, Lao, Khmer, Myanmar), each overlapping run of `gram` characters
 * inside a segment, so a lead-in or tail does not hide a copied sentence. Segments end at Hiragana,
 * in which Japanese writes its particles and endings, and at a small fixed list of common Chinese
 * function words, pronouns and modals (simplified and traditional, such as 我们 "we", 应该 "should",
 * 必须 "must", 继续 "keep on", 的), with three generic words of software talk (开发 "develop", 功能
 * "feature", 本季度 "this quarter"), so phrasing that English drops as function words holds nothing
 * by itself; the Chinese negations 不, 没, 未, 无 and 别 stay inside their segment.
 *
 * - `window` is the number of consecutive units in one window of the share score.
 * - `run` units of the item that lie within `span` consecutive units of a private text, in any
 *   order, hold it whatever its length; in a script without spaces the run must be consecutive.
 * - `gap` is how many other units may sit among the units of a private text shorter than `run`
 *   units when the item repeats it whole; in a script without spaces they must be consecutive.
 * - `distinct` is how many distinct content units (no digit, and not the negation) a private text
 *   needs before it can hold anything, and a text shorter than `window` units before it can be held.
 * - `figureDigits` is the shortest figure (after `1,500`, `1.500`, `1 500`, `$1.5k` and
 *   `1.5 thousand` are folded to `1500`) that holds a private window of `window` units by itself.
 * - `mixedLetters` is the shortest word in which Latin letters beside letters of another alphabet
 *   hold an item whose author has any private text.
 * - `textChars` is the longest crossing text it reads, and a longer text counts as full overlap, so
 *   it is held; `sourceChars` is how much of each excerpt or title it reads, more than any view
 *   shows of one.
 */
export const overlapLimits = {
  window: 3,
  run: 4,
  span: 6,
  gap: 3,
  gram: 2,
  distinct: 2,
  figureDigits: 3,
  mixedLetters: 3,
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

/** Whether an item's owner may share it, so that a `shared` hold row lets it cross: never one that crossing holds for a reason outside `shareableReasons`. */
export const isShareable = (decision: CrossingDecision): boolean =>
  decision.outcome === 'share' || shareableReasons.includes(decision.reason);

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
    'must my need needs now of off on once only or other others our ours out over own same shall ' +
    'she should so some such than that the their theirs them then there these they this those ' +
    'through to too under until up very was we were what when where which while who whom why will ' +
    'with would you your yours s t d m ll re ve don doesn didn isn aren wasn weren hasn haven hadn ' +
    'won wouldn shouldn couldn mustn'
  ).split(' '),
);

const negation = 'not';

const negations: ReadonlySet<string> = new Set(
  (
    'not no nor never none neither nobody nothing nowhere cannot dont doesnt didnt isnt arent wasnt ' +
    'werent hasnt havent hadnt wont wouldnt shouldnt couldnt cant mustnt neednt shant aint'
  ).split(' '),
);

const irregularNegatives: Readonly<Record<string, string>> = {
  won: 'will',
  can: 'can',
  shan: 'shall',
  ain: 'is',
};

const cjkStopWords: ReadonlySet<string> = new Set(
  (
    '我们 我們 你们 你們 他们 他們 她们 她們 它们 它們 咱们 咱們 大家 应该 應該 必须 必須 需要 可以 ' +
    '能够 能夠 已经 已經 继续 繼續 然后 然後 因为 因為 所以 但是 如果 还是 還是 或者 而且 以及 并且 ' +
    '並且 就是 这个 這個 那个 那個 这些 這些 那些 这样 這樣 什么 什麼 怎么 怎麼 为了 ' +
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
const innerSpace = /(?<=\p{L})(?:(?! )\p{Zs})+(?=\p{L})/gu;
const apostrophe = /\u02BC/gu;
const irregularNegative = /(?<![\p{L}\p{N}])(won|can|shan|ain)['’]t(?![\p{L}\p{N}])/gu;
const negativeContraction = /(?<=\p{L})n['’]t(?![\p{L}\p{N}])/gu;
const keyHyphen = /(?<=(?<![\p{L}\p{N}])[a-z][a-z0-9]*)-(?=\d+(?![\p{L}\p{N}]))/gu;
const figure =
  /(?<![\p{L}\p{N}])(\d{1,3}(?:[,'.\p{Zs}]\d{3})+|\d+)(?:\.(\d+))?(?:\s?(thousand|million|billion)|(k|m|bn)|st|nd|rd|th)?(?![\p{L}\p{N}])/gu;
const decimalGroup = /^\d{1,3}\.\d{3}$/;
const nonWord = /[^\p{L}\p{N}]+/u;
const spacelessScripts =
  '\\p{scx=Han}\\p{scx=Hira}\\p{scx=Kana}\\p{scx=Thai}\\p{scx=Hang}\\p{scx=Laoo}\\p{scx=Khmr}\\p{scx=Mymr}';
const spacelessRun = new RegExp(`([${spacelessScripts}]+)`, 'u');
const spacelessChar = new RegExp(`[${spacelessScripts}]`, 'u');
const hiragana = /^\p{sc=Hira}$/u;
const negativeEnding = /ない|なかっ|なく|なけれ|ません|ず/u;
const letterRun = /\p{L}+/gu;
const latinLetter = /^\p{sc=Latn}$/u;
const phoneticLetter =
  /^[\u0250-\u02AF\u1D00-\u1DBF\uA720-\uA7FF\uAB30-\uAB6F\u{10780}-\u{107BF}\u{1DF00}-\u{1DFFF}]$/u;
const ordinaryLetter = new RegExp(`^[${spacelessScripts}\\p{sc=Zyyy}\\p{sc=Zinh}]$`, 'u');
const hasLetterOrDigit = /[\p{L}\p{N}]/u;
const vowel = /[aeiouy]/;
const doubled = /([b-df-hj-np-tv-z])\1$/;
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
  const scale = scales[word ?? short ?? ''] ?? 1;
  const [integer, part] =
    scale > 1 && fraction === undefined && decimalGroup.test(whole)
      ? whole.split('.')
      : [whole, fraction];
  const digits = (integer ?? '').replace(/\D/g, '');
  if (digits.length > figureDigitsMax) return match;
  const value = Number(`${digits}.${part ?? '0'}`) * scale;
  if (scale > 1 || Number.isInteger(value)) return String(Math.round(value));
  return String(value).replace('.', 'p');
};

const stem = (word: string): string => {
  if (!plainWord.test(word)) return word;
  let stemmed = word;
  if (stemmed.length > 4 && /ie[sd]$/.test(stemmed)) stemmed = `${stemmed.slice(0, -3)}y`;
  else {
    if (stemmed.length > 3 && stemmed.endsWith('s') && !/(?:ss|us|is)$/.test(stemmed)) {
      stemmed = stemmed.slice(0, -1);
    }
    const base = stemmed.endsWith('eed') ? stemmed : stemmed.replace(/(?:ing|ed)$/, '');
    if (base.length >= 2 && vowel.test(base)) stemmed = base;
    if (stemmed.endsWith('eed')) stemmed = stemmed.slice(0, -1);
  }
  if (stemmed.length >= 3 && stemmed.endsWith('e')) stemmed = stemmed.slice(0, -1);
  if (stemmed.length >= 3 && doubled.test(stemmed)) stemmed = stemmed.slice(0, -1);
  if (stemmed.length >= 6 && stemmed.endsWith('er') && vowel.test(stemmed.slice(0, -2))) {
    stemmed = stemmed.slice(0, -2);
  }
  return stemmed;
};

const toLatin = (char: string): string => lookAlikes.get(char) ?? char;

const joinedText = (text: string, maxChars: number): string =>
  text.slice(0, maxChars).replace(invisible, '').replace(innerSpace, '');

const tokensOf = (text: string, maxChars: number): readonly string[] =>
  joinedText(text, maxChars)
    .replace(lookAlike, toLatin)
    .normalize('NFKD')
    .replace(invisible, '')
    .replace(lookAlike, toLatin)
    .normalize('NFC')
    .toLowerCase()
    .replace(apostrophe, '’')
    .replace(irregularNegative, (_, verb: string) => `${irregularNegatives[verb] ?? verb} not`)
    .replace(negativeContraction, ' not')
    .replace(keyHyphen, '')
    .replace(figure, foldFigure)
    .split(nonWord)
    .filter((token) => token !== '');

const wordOf = (token: string): string | null => {
  if (negations.has(token)) return negation;
  return stopWords.has(token) ? null : stem(token);
};

/**
 * The content words of a text, bounded to its first `maxChars` characters: case, accents, invisible
 * and filler characters (zero-width spaces, soft hyphens, Hangul fillers), punctuation, whitespace
 * and common function words, auxiliaries and modals removed; a space other than U+0020 between two
 * letters removed, so a word split by a thin space is one word again; compatibility forms such as
 * full-width letters, and the common Cyrillic and Greek look-alikes of Latin letters, folded to
 * Latin; every negation folded to `not`; plurals, possessives, a doubled final consonant, a final e
 * and the endings -s, -es, -ies, -ed, -ing and -er folded, so ship, ships, shipped and shipping are
 * all `ship` and use, used and using all `us`; figures folded (`$240,000`, `240.000`, `240 000` and
 * `240k` are all `240000`, while `2.0` stays `2`), and a work item key such as `KAN-1` kept as one
 * word.
 */
export const contentWords = (text: string, maxChars: number): readonly string[] =>
  tokensOf(text, maxChars).flatMap((token) => wordOf(token) ?? []);

const foreignLetter = (letter: string): boolean | null => {
  if (phoneticLetter.test(letter)) return true;
  if (latinLetter.test(letter)) return false;
  return ordinaryLetter.test(letter) ? null : true;
};

/**
 * Whether a text has a word of `overlapLimits.mixedLetters` letters or more that mixes Latin letters
 * with letters of another alphabet: Cyrillic, Greek, Armenian, Cherokee, Georgian, Lisu and the
 * like, or the IPA, phonetic and small-capital letters of the Latin blocks. Han, Kana, Hangul, Thai
 * and the other scripts written without spaces mix with Latin in ordinary text and do not count.
 */
export const hasMixedWord = (text: string): boolean => {
  const letters = joinedText(text, overlapLimits.textChars)
    .normalize('NFKD')
    .replace(invisible, '');
  for (const [word] of letters.matchAll(letterRun)) {
    const chars = Array.from(word);
    if (chars.length < overlapLimits.mixedLetters) continue;
    let latin = false;
    let foreign = false;
    for (const char of chars) {
      const kind = foreignLetter(char);
      if (kind === true) foreign = true;
      else if (kind === false) latin = true;
    }
    if (latin && foreign) return true;
  }
  return false;
};

const stopLengthAt = (chars: readonly string[], at: number): number => {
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
    if (hiragana.test(chars[at] ?? '')) {
      let end = at;
      while (end < chars.length && hiragana.test(chars[end] ?? '')) end += 1;
      if (segment.length > 0) gramsOf(segment, units);
      segment = [];
      if (negativeEnding.test(chars.slice(at, end).join(''))) units.push(negation);
      at = end;
      continue;
    }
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

const contentCount = (units: readonly string[]): number =>
  new Set(units.filter((unit) => unit !== negation && !/\d/.test(unit))).size;

const within = (sequence: readonly number[], ids: readonly number[], reach: number): boolean => {
  const counts = ids.map(() => 0);
  let present = 0;
  for (let end = 0; end < sequence.length; end += 1) {
    const entering = ids.indexOf(sequence[end] ?? -1);
    if (entering >= 0) {
      if (counts[entering] === 0) present += 1;
      counts[entering] = (counts[entering] ?? 0) + 1;
    }
    const leaving = end >= reach ? ids.indexOf(sequence[end - reach] ?? -1) : -1;
    if (leaving >= 0) {
      counts[leaving] = (counts[leaving] ?? 0) - 1;
      if (counts[leaving] === 0) present -= 1;
    }
    if (present === ids.length) return true;
  }
  return false;
};

interface Whole {
  readonly ids: readonly number[];
  readonly reach: number;
}

interface Found {
  readonly windows: Set<number>;
  readonly whole: Map<number, Whole>;
  readonly runs: Set<number>;
}

const anyFound = (found: Found): boolean =>
  found.windows.size > 0 || found.whole.size > 0 || found.runs.size > 0;

/**
 * How much of a text repeats the private texts, from 0 to 1, leaving out what the shared texts also
 * say. Texts are compared in units (`overlapLimits`): content words and the negation as
 * `contentWords` folds them, or overlapping character pairs in scripts written without spaces. A
 * window is a run of consecutive units compared as an unordered set, so order inside it makes no
 * difference. A private text with fewer than `distinct` distinct content units (a one-word comment
 * such as "+1", "Ship it." or "Approved.", or one made only of figures, keys and negations) holds
 * nothing by itself.
 *
 * A shared text cancels only a match that it makes itself, under the same rule: a window it has as
 * consecutive units, a run it has within `span` units, a short private text it has whole within the
 * same gap. Shared words never cancel anything one by one, so a private text made of common words
 * still holds, and a shared page that lists single words changes nothing.
 *
 * - The score is 1 when at least `run` (4) of the text's units are covered by windows of `window`
 *   (3) found in a private text, or by `run` distinct units that lie within `span` (6) consecutive
 *   units in both, in any order: a private run of four units, copied, reordered or with a word left
 *   out or put in, wherever it sits and however long the text is.
 * - It is 1 when the text has every unit of a private title or excerpt shorter than `run` units,
 *   in any order, within that many units plus `gap` (3), such as "Layoffs are quietly planned"
 *   against a page titled "Layoffs planned"; in a script without spaces they must be consecutive.
 * - It is 1 when a window of `window` units found in a private text has a figure of
 *   `figureDigits` digits or more, such as "renewal worth $240,000" against "renewal is worth 240k".
 * - It is 1 when the text has a word that mixes Latin with letters of another alphabet
 *   (`hasMixedWord`) and any private text has a letter or digit.
 * - Otherwise it is the share of the text's windows of `window` units found in a private text; a
 *   text of fewer units is held only when it has `distinct` distinct content units and a private
 *   text has them all in a row.
 *
 * A text with no units scores 0; a text longer than `textChars`, or one that is not a string,
 * scores 1. The cost is linear in the bounded lengths: units get small integer ids from the text,
 * a source window or run is built only when all its units occur in the text (at most ten runs per
 * unit), a short private text is looked for in one pass over the text, and shared texts are read
 * only once a private match was found.
 */
export const paraphraseOverlap = (
  text: string,
  privateTexts: readonly string[],
  sharedTexts: readonly string[] = [],
): number => {
  if (typeof text !== 'string' || text.length > overlapLimits.textChars) return 1;
  if (hasMixedWord(text) && privateTexts.some((source) => hasLetterOrDigit.test(source))) return 1;
  const units = unitsOf(text, overlapLimits.textChars);
  if (units.length === 0) return 0;
  const { window, run, gap, distinct, sourceChars } = overlapLimits;
  const ids = new Map<string, number>();
  for (const unit of units) if (!ids.has(unit)) ids.set(unit, ids.size);
  const index: Indexed = {
    ids,
    words: [...ids.keys()].map((unit) => !spacelessChar.test(unit)),
  };
  const sequence = sequenceOf(units, index);
  const size = Math.min(window, units.length);
  const starts = new Map<number, number[]>();
  eachWindow(sequence, size, (key, at) => {
    const list = starts.get(key);
    if (list === undefined) starts.set(key, [at]);
    else list.push(at);
  });
  const runs = new Map<number, (readonly number[])[]>();
  eachRun(sequence, index, (key, positions) => {
    const list = runs.get(key);
    if (list === undefined) runs.set(key, [[...positions]]);
    else list.push([...positions]);
  });

  const found: Found = { windows: new Set(), whole: new Map(), runs: new Set() };
  for (const source of privateTexts) {
    const sourceUnits = unitsOf(source, sourceChars);
    if (contentCount(sourceUnits) < distinct) continue;
    const sourceSequence = sequenceOf(sourceUnits, index);
    const length = sourceUnits.length;
    if (length < run && sourceSequence.every((id) => id >= 0)) {
      const whole = [...new Set(sourceSequence)];
      const reach = length + (whole.every((id) => index.words[id] === true) ? gap : 0);
      if (within(sequence, whole, reach))
        found.whole.set(sortedKey([...whole]), { ids: whole, reach });
    }
    if (size >= 2) {
      eachWindow(sourceSequence, size, (key) => {
        if (starts.has(key)) found.windows.add(key);
      });
    }
    eachRun(sourceSequence, index, (key) => {
      if (runs.has(key)) found.runs.add(key);
    });
  }
  if (!anyFound(found)) return 0;
  for (const source of sharedTexts) {
    if (!anyFound(found)) break;
    const sourceSequence = sequenceOf(unitsOf(source, sourceChars), index);
    if (found.windows.size > 0) {
      eachWindow(sourceSequence, size, (key) => {
        found.windows.delete(key);
      });
    }
    for (const [key, whole] of found.whole) {
      if (within(sourceSequence, whole.ids, whole.reach)) found.whole.delete(key);
    }
    if (found.runs.size > 0) {
      eachRun(sourceSequence, index, (key) => {
        found.runs.delete(key);
      });
    }
  }

  if (found.whole.size > 0) return 1;
  if (units.length < window) {
    return found.windows.size > 0 && contentCount(units) >= distinct ? 1 : 0;
  }
  const covered = new Set<number>();
  for (const key of found.windows) {
    for (const at of starts.get(key) ?? []) {
      for (let unit = at; unit < at + window; unit += 1) covered.add(unit);
    }
  }
  for (const key of found.runs) {
    for (const positions of runs.get(key) ?? []) for (const unit of positions) covered.add(unit);
  }
  if (covered.size >= run) return 1;
  for (const key of found.windows) {
    const at = starts.get(key)?.[0] ?? 0;
    if (units.slice(at, at + window).some(isFigure)) return 1;
  }
  return found.windows.size / (starts.size || 1);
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
 * text of objects both can read cancels only the matches it makes itself (`paraphraseOverlap`). A
 * word that mixes Latin with another alphabet counts as full overlap, so the item is held as
 * `restricted-overlap` when its author has a restricted comment and as `private-overlap` when the
 * author has other private text. Run it on the stored item after the model answers, so no model
 * output can push a private object across.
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
