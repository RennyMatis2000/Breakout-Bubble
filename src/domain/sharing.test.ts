import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  contentWords,
  crosses,
  crossing,
  hasMixedWord,
  overlapLimits,
  paraphraseOverlap,
  paraphraseThreshold,
  shareableReasons,
  sharedReaders,
} from './sharing';
import type { SharingState } from './sharing';
import type { Collab, EvidenceObject, Hold, ObjectId, Readers, SeatId } from './types';

const collab: Collab = {
  id: 'c1',
  workItemKey: 'KAN-1',
  activeKey: null,
  kind: 'demo',
  replayed: false,
  scenarioId: null,
  assignee: null,
  initiatorSeat: 'A',
  phase: 'reviewing',
  version: 3,
  echo: false,
  revealedAt: '2026-12-05T10:00:00.000Z',
  closedAt: null,
  pageId: null,
  pageVersion: null,
  reopenDecisionId: null,
  reopenReason: null,
  createdAt: '2026-12-05T09:00:00.000Z',
};

const row = (
  seat: SeatId,
  objectId: ObjectId,
  overrides: Partial<EvidenceObject> = {},
): EvidenceObject => ({
  collabId: 'c1',
  seat,
  objectId,
  seedKey: null,
  kind: 'page',
  title: '',
  excerpt: '',
  sourceUrl: '',
  linkedToWorkItem: false,
  restricted: false,
  parentWorkItemKey: null,
  readers: { A: seat === 'A', B: seat === 'B' },
  fetchedAt: '2026-12-05T09:00:00.000Z',
  ...overrides,
});

const stateOf = (evidence: readonly EvidenceObject[]): SharingState => ({ collab, evidence });

const both = { A: true, B: true } as const;
const other = (seat: SeatId): SeatId => (seat === 'A' ? 'B' : 'A');

describe('sharedReaders', () => {
  it('lets a seat read what is in its own lens, and the other seat what the rows say it reads', () => {
    const state = stateOf([
      row('A', 'confluence:1', { readers: { A: true, B: false } }),
      row('B', 'confluence:1', { readers: { A: false, B: true } }),
      row('A', 'confluence:2', { readers: both }),
      row('A', 'confluence:3', { readers: { A: true, B: false } }),
      row('A', 'confluence:4', { readers: both }),
      row('A', 'confluence:4', { readers: { A: true, B: false } }),
    ]);
    expect(sharedReaders(state, 'confluence:1')).toEqual(both);
    expect(sharedReaders(state, 'confluence:2')).toEqual(both);
    expect(sharedReaders(state, 'confluence:3')).toEqual({ A: true, B: false });
    expect(sharedReaders(state, 'confluence:4')).toEqual({ A: true, B: false });
  });

  it('keeps a restricted comment to its own seat, and an unknown object to nobody', () => {
    const state = stateOf([
      row('A', 'jira-comment:7', { kind: 'comment', restricted: true, readers: both }),
      row('B', 'jira-comment:8', { kind: 'comment', restricted: true, readers: both }),
      row('A', 'jira-comment:8', { kind: 'comment', readers: both }),
    ]);
    expect(sharedReaders(state, 'jira-comment:7')).toEqual({ A: true, B: false });
    expect(sharedReaders(state, 'jira-comment:8')).toEqual({ A: false, B: true });
    expect(sharedReaders(state, 'jira:KAN-9')).toEqual({ A: false, B: false });
  });

  it("reads a malformed readers flag as false and ignores another collab's rows", () => {
    const malformed = JSON.parse('{"A": true, "B": "yes"}') as EvidenceObject['readers'];
    const state = stateOf([
      row('A', 'confluence:4', { readers: malformed }),
      row('B', 'confluence:5', { collabId: 'c2', readers: both }),
    ]);
    expect(sharedReaders(state, 'confluence:4')).toEqual({ A: true, B: false });
    expect(sharedReaders(state, 'confluence:5')).toEqual({ A: false, B: false });
  });
});

const objectIds = fc.constantFrom<ObjectId>(
  'jira:KAN-2',
  'jira-comment:11',
  'confluence:21',
  'confluence:22',
  'decision:31',
  'history:alex-1',
);

const noiseRow = fc
  .record({
    seat: fc.constantFrom<SeatId>('A', 'B'),
    objectId: objectIds,
    readers: fc.record({ A: fc.boolean(), B: fc.boolean() }),
    restricted: fc.boolean(),
  })
  .map(({ seat, objectId, readers, restricted }) => row(seat, objectId, { readers, restricted }));

const unreadableShape = fc.constantFrom(
  'absent',
  'author-only',
  'other-only',
  'restricted-author',
  'restricted-other',
);

const readersFor = (seat: SeatId, own: boolean, peer: boolean): Readers =>
  seat === 'A' ? { A: own, B: peer } : { A: peer, B: own };

const unreadableRows = (
  shape: string,
  author: SeatId,
  objectId: ObjectId,
  flags: { readonly own: boolean; readonly alsoOther: boolean },
): EvidenceObject[] => {
  const peer = other(author);
  switch (shape) {
    case 'author-only':
      return [row(author, objectId, { readers: readersFor(author, flags.own, false) })];
    case 'other-only':
      return [row(peer, objectId, { readers: readersFor(peer, flags.own, false) })];
    case 'restricted-author':
      return [
        row(author, objectId, { kind: 'comment', restricted: true, readers: both }),
        ...(flags.alsoOther ? [row(peer, objectId, { kind: 'comment', readers: both })] : []),
      ];
    case 'restricted-other':
      return [
        row(peer, objectId, { kind: 'comment', restricted: true, readers: both }),
        ...(flags.alsoOther ? [row(author, objectId, { kind: 'comment', readers: both })] : []),
      ];
    default:
      return [];
  }
};

describe('crossing', () => {
  it('holds every item that cites an object either person cannot read', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<SeatId>('A', 'B'),
        unreadableShape,
        fc.record({ own: fc.boolean(), alsoOther: fc.boolean() }),
        fc.array(noiseRow, { maxLength: 8 }),
        fc.string({ maxLength: 200 }),
        fc.nat({ max: 3 }),
        (author, shape, flags, noise, text, at) => {
          const unreadable: ObjectId = 'confluence:99';
          const shared: ObjectId = 'jira:KAN-1';
          const evidence = [
            row('A', shared, { readers: both }),
            row('B', shared, { readers: both }),
            ...noise,
            ...unreadableRows(shape, author, unreadable, flags),
          ];
          const citations: ObjectId[] = [shared, shared, shared];
          citations.splice(at, 0, unreadable);
          const decision = crossing(stateOf(evidence), { author, text, citations });
          expect(decision).toEqual({
            outcome: 'hold',
            reason: shape.startsWith('restricted') ? 'restricted-citation' : 'private-citation',
            objectIds: [unreadable],
          });
        },
      ),
    );
  });

  it('shares an item whose citations both people can read and whose text is its own', () => {
    const state = stateOf([
      row('A', 'jira:KAN-1', { readers: both }),
      row('B', 'confluence:1', { readers: both }),
      row('A', 'confluence:2', {
        kind: 'card',
        readers: { A: true, B: false },
        excerpt: 'Retention over new features this quarter; never break the mobile client.',
      }),
    ]);
    expect(
      crossing(state, {
        author: 'A',
        text: 'Ship settings sync behind a flag for beta tenants first.',
        citations: ['jira:KAN-1', 'confluence:1'],
      }),
    ).toEqual({ outcome: 'share' });
  });

  it('holds an item whose author is no seat or whose citations are not a list', () => {
    const state = stateOf([row('A', 'jira:KAN-1', { readers: both })]);
    expect(
      crossing(state, { author: 'C' as SeatId, text: 'x', citations: ['jira:KAN-1'] }),
    ).toMatchObject({ outcome: 'hold', reason: 'unknown-author' });
    expect(
      crossing(state, { author: 'A', text: 'x', citations: null as unknown as ObjectId[] }),
    ).toMatchObject({ outcome: 'hold', reason: 'private-citation' });
  });

  it('holds an item that cites or repeats a restricted comment as restricted, ahead of any other private object', () => {
    const state = stateOf([
      row('A', 'jira:KAN-1', { readers: both }),
      row('A', 'confluence:5', {
        readers: { A: true, B: false },
        excerpt: 'Pricing experiment shows churn doubles for annual plans.',
      }),
      row('A', 'jira-comment:501', {
        kind: 'comment',
        restricted: true,
        readers: both,
        excerpt: 'Security team only: the auth token leaks in the sync payload logs.',
      }),
    ]);
    const decide = (text: string, citations: readonly ObjectId[]) =>
      crossing(state, { author: 'A', text, citations });
    expect(decide('x', ['confluence:5', 'jira-comment:501'])).toEqual({
      outcome: 'hold',
      reason: 'restricted-citation',
      objectIds: ['jira-comment:501'],
    });
    expect(
      decide('Before the release, the auth token leaks in sync payload logs today.', [
        'jira:KAN-1',
      ]),
    ).toEqual({ outcome: 'hold', reason: 'restricted-overlap', objectIds: [] });
    expect(decide('The pricing experiment shows churn doubles, so wait.', ['jira:KAN-1'])).toEqual({
      outcome: 'hold',
      reason: 'private-overlap',
      objectIds: [],
    });
  });

  it("holds a claim that rewords the author's private card, and not one drawn from shared text", () => {
    const card =
      'Priorities: retention over new features this quarter. Constraint: the mobile client must keep working offline.';
    const state = stateOf([
      row('A', 'jira:KAN-1', {
        readers: both,
        excerpt: 'Sync user settings across devices; the mobile client must keep working offline.',
      }),
      row('A', 'confluence:2001', { kind: 'card', readers: { A: true, B: false }, excerpt: card }),
    ]);
    const claim = (text: string) =>
      crossing(state, { author: 'A', text, citations: ['jira:KAN-1'] });
    expect(claim('Our PRIORITY: new features over... retention, this quarter!')).toMatchObject({
      outcome: 'hold',
      reason: 'private-overlap',
    });
    expect(claim('The mobile client must keep working offline, so sync must queue.')).toEqual({
      outcome: 'share',
    });
  });
});

const vocabulary = [
  'ledger',
  'quota',
  'rollout',
  'latency',
  'pricing',
  'budget',
  'migration',
  'vendor',
  'contract',
  'offline',
  'cache',
  'retention',
  'churn',
  'beta',
  'flag',
  'tenant',
  'region',
  'backlog',
  'outage',
  'refund',
  'webhook',
  'invoice',
  'gateway',
  'schema',
];

const separators = fc.constantFrom(' ', '  ', ', ', '. ', '\n', ' - ', '; ', '\t', '!? ');

const recased = (word: string, mask: readonly boolean[]): string =>
  [...word].map((char, at) => (mask[at % mask.length] ? char.toUpperCase() : char)).join('');

const neutral = [
  'harbor',
  'violet',
  'marble',
  'tundra',
  'pepper',
  'canyon',
  'meadow',
  'falcon',
  'copper',
  'willow',
  'lantern',
  'orchid',
];

const shuffledIn = (size: number, words: readonly string[], seeds: readonly number[]): string[] => {
  const out: string[] = [];
  for (let at = 0; at < words.length; at += size) {
    const chunk = words.slice(at, at + size);
    const seed = seeds[at % seeds.length] ?? 0;
    const turns = seed % chunk.length;
    const rotated = [...chunk.slice(turns), ...chunk.slice(0, turns)];
    out.push(...(seed % 2 === 0 ? rotated : rotated.toReversed()));
  }
  return out;
};

describe('paraphraseOverlap', () => {
  it('holds a private run rewritten in case, punctuation, spacing and order within threes', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.constantFrom(...vocabulary), { minLength: 3, maxLength: 20 }),
        fc.nat(),
        fc.nat(),
        fc.array(fc.boolean(), { minLength: 1, maxLength: 5 }),
        fc.array(separators, { minLength: 1, maxLength: 5 }),
        fc.array(fc.nat({ max: 5 }), { minLength: 1, maxLength: 6 }),
        (words, start, length, mask, gaps, seeds) => {
          const from = start % (words.length - 2);
          const span = words.slice(from, from + 3 + (length % (words.length - from - 2)));
          const text = shuffledIn(3, span, seeds)
            .map((word, at) => recased(word, mask) + (gaps[at % gaps.length] ?? ' '))
            .join('');
          const excerpt = words.join(' ');
          expect(paraphraseOverlap(text, [excerpt])).toBeGreaterThan(paraphraseThreshold);
          const state = stateOf([
            row('A', 'jira:KAN-1', { readers: both, excerpt: 'unrelated work item' }),
            row('A', 'confluence:9', { readers: { A: true, B: false }, excerpt }),
          ]);
          expect(crossing(state, { author: 'A', text, citations: ['jira:KAN-1'] })).toEqual({
            outcome: 'hold',
            reason: 'private-overlap',
            objectIds: [],
          });
        },
      ),
    );
  });

  it('scores 0 for text that shares no window, and does not count windows both can read', () => {
    expect(paraphraseOverlap('ledger quota rollout', ['latency pricing budget'])).toBe(0);
    expect(
      paraphraseOverlap('ledger quota rollout', ['ledger quota rollout'], ['rollout quota ledger']),
    ).toBe(0);
    expect(paraphraseOverlap('the and of', ['the and of'])).toBe(0);
  });

  it('sees through zero-width characters, soft hyphens, accents and full-width letters', () => {
    expect(paraphraseOverlap('le​dger qu­ota ｒｏｌｌóｕｔ', ['ledger quota rollout'])).toBe(1);
  });

  it('holds a text with one private window in three, and shares one with one in four', () => {
    const excerpt = 'ledger quota rollout latency pricing';
    const state = stateOf([
      row('A', 'jira:KAN-1', { readers: both }),
      row('A', 'confluence:9', { readers: { A: true, B: false }, excerpt }),
    ]);
    const third = 'Ledger quota rollout: harbor violet.';
    const quarter = 'Ledger quota rollout: harbor violet marble.';
    expect(paraphraseOverlap(third, [excerpt])).toBeCloseTo(1 / 3);
    expect(paraphraseOverlap(quarter, [excerpt])).toBe(0.25);
    expect(crossing(state, { author: 'A', text: third, citations: [] })).toMatchObject({
      outcome: 'hold',
      reason: 'private-overlap',
    });
    expect(crossing(state, { author: 'A', text: quarter, citations: [] })).toEqual({
      outcome: 'share',
    });
  });

  it('fails closed on text too long to check', () => {
    expect(paraphraseOverlap('x'.repeat(overlapLimits.textChars + 1), [])).toBe(1);
    const state = stateOf([
      row('A', 'jira:KAN-1', { readers: both }),
      row('A', 'confluence:9', { title: 'Draft', excerpt: 'Harbor violet.' }),
    ]);
    expect(
      crossing(state, {
        author: 'A',
        text: 'ledger '.repeat(overlapLimits.textChars),
        citations: ['jira:KAN-1'],
      }),
    ).toEqual({ outcome: 'hold', reason: 'private-overlap', objectIds: [] });
  });

  const filler = fc.array(fc.constantFrom(...neutral), { maxLength: 40 });

  it('holds a private run of four or more words, copied or reordered in fours, wherever it sits in neutral or shared words', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.constantFrom(...vocabulary), { minLength: 4, maxLength: 20 }),
        fc.nat(),
        fc.nat(),
        fc.array(fc.nat({ max: 7 }), { minLength: 1, maxLength: 6 }),
        filler,
        filler,
        fc.array(separators, { minLength: 1, maxLength: 5 }),
        (words, start, length, seeds, before, after, gaps) => {
          const from = start % (words.length - 3);
          const span = words.slice(from, from + 4 + (length % (words.length - from - 3)));
          const text = [...before, ...shuffledIn(4, span, seeds), ...after]
            .map((word, at) => word + (gaps[at % gaps.length] ?? ' '))
            .join('');
          const excerpt = words.join(' ');
          const sharedText = [...before, ...after].join(' ');
          expect(paraphraseOverlap(text, [excerpt], [sharedText])).toBe(1);
          expect(paraphraseOverlap(sharedText, [excerpt])).toBe(0);
          const state = stateOf([
            row('A', 'jira:KAN-1', { readers: both, excerpt: sharedText }),
            row('A', 'confluence:9', { readers: { A: true, B: false }, excerpt }),
          ]);
          expect(crossing(state, { author: 'A', text, citations: ['jira:KAN-1'] })).toEqual({
            outcome: 'hold',
            reason: 'private-overlap',
            objectIds: [],
          });
        },
      ),
    );
  });

  it('holds a private title of two or three words wherever the text has it, unless shared text says it too', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.constantFrom(...vocabulary), { minLength: 2, maxLength: 3 }),
        fc.boolean(),
        filler,
        filler,
        (title, reversed, before, after) => {
          const text = [...before, ...(reversed ? title.toReversed() : title), ...after].join(' ');
          const privateTitle = title.join(' ');
          expect(paraphraseOverlap(text, [privateTitle])).toBe(1);
          expect(paraphraseOverlap(text, [privateTitle], [`Shared: ${privateTitle}.`])).toBe(0);
          const state = stateOf([
            row('A', 'jira:KAN-1', { readers: both }),
            row('A', 'confluence:9', { readers: { A: true, B: false }, title: privateTitle }),
          ]);
          expect(crossing(state, { author: 'A', text, citations: ['jira:KAN-1'] })).toMatchObject({
            outcome: 'hold',
            reason: 'private-overlap',
          });
        },
      ),
    );
  });

  it('never holds text that both people can read, wherever it sits', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.constantFrom(...vocabulary), { minLength: 1, maxLength: 20 }),
        fc.nat(),
        filler,
        filler,
        (words, start, before, after) => {
          const span = words.slice(start % words.length);
          const text = [...before, ...span, ...after].join(' ');
          const excerpt = words.join(' ');
          expect(paraphraseOverlap(text, [excerpt], [excerpt])).toBe(0);
          const state = stateOf([
            row('A', 'jira:KAN-1', { readers: both, excerpt }),
            row('A', 'confluence:9', { readers: { A: true, B: false }, excerpt }),
          ]);
          expect(crossing(state, { author: 'A', text, citations: ['jira:KAN-1'] })).toEqual({
            outcome: 'share',
          });
        },
      ),
    );
  });

  const scripts = {
    han: '顧客維持制約解約新機能優先事項四半期予算会議資料営業部長',
    katakana: 'アクメオフラインモードウェブサーバクライアント',
    thai: 'กขคงจฉชซญดตถทธนบปผพฟภมยรลวศษสหอฮ',
    hangul: '고객유지제약해지신기능우선사항분기예산회의자료',
  };

  it('holds a private run of five characters or more in a script without spaces, after any lead-in and before any tail', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...Object.values(scripts)),
        fc.nat(),
        fc.nat(),
        fc.nat(),
        fc.nat(),
        fc.nat({ max: 20 }),
        fc.nat({ max: 20 }),
        (pool, seedPrivate, start, length, seedFiller, lead, tail) => {
          const chars = Array.from(pool);
          const pick = (seed: number, count: number): string =>
            Array.from(
              { length: count },
              (_, at) => chars[(seed + at * 7 + at * at) % chars.length] ?? '',
            ).join('');
          const source = Array.from(pick(seedPrivate, 30));
          const from = start % (source.length - 4);
          const span = source.slice(from, from + 5 + (length % (source.length - from - 4)));
          const text = `${pick(seedFiller, lead)}${span.join('')}${pick(seedFiller + 1, tail)}`;
          expect(paraphraseOverlap(text, [source.join('')])).toBe(1);
        },
      ),
    );
  });

  it('compares Japanese, Chinese, Thai and Korean in character pairs, not in whole sentences', () => {
    const card =
      '優先事項：今四半期は新機能より顧客維持。制約：アクメ社は二月十四日までにオフラインモードが出なければ解約する。';
    const sources = [card, '如果离线模式在二月十四日前不上线，阿克米公司将解约。'];
    const held = [
      'まずウェブ版を出すべきだ、なぜならアクメ社は二月十四日までにオフラインモードが出なければ解約するからだ。',
      '我们应该先发布网页版，因为如果离线模式在二月十四日前不上线就麻烦了。',
    ];
    for (const text of held) expect(paraphraseOverlap(text, sources)).toBe(1);
    expect(paraphraseOverlap('ทีมควรประชุมเรื่องงบประมาณลูกค้าก่อนสิ้นเดือน', ['งบประมาณลูกค้า'])).toBe(1);
    expect(
      paraphraseOverlap('다음 분기에는 고객유지제약을 먼저 검토하자', ['고객유지제약 해지']),
    ).toBe(1);
    expect(
      paraphraseOverlap(
        'まずウェブ版を出して、モバイル版は次のスプリントで対応するべきだと考えています。',
        sources,
      ),
    ).toBe(0);
    expect(
      paraphraseOverlap('ウェブ版を先に出さなければならないと考えています。', [
        '私たちはこの機能をリリースしなければならないと考えています。',
      ]),
    ).toBe(0);
    expect(paraphraseOverlap(held[0] ?? '', [card], [card])).toBe(0);
  });
});

describe('crosses', () => {
  const key = { collabId: 'c1', itemKind: 'claim', itemId: 'A:1', owner: 'A' } as const;
  const holdRow = (status: Hold['status'], seat: SeatId = 'A'): Hold => ({
    collabId: 'c1',
    itemKind: 'claim',
    itemId: 'A:1',
    seat,
    status,
    changedAt: '2026-12-05T10:00:00.000Z',
  });
  const held = { outcome: 'hold', reason: 'private-citation', objectIds: [] } as const;

  it('keeps a held item withheld until its hold row is shared by its owner', () => {
    expect(crosses(held, [], key)).toBe(false);
    expect(crosses(held, [holdRow('held')], key)).toBe(false);
    expect(crosses(held, [holdRow('declined')], key)).toBe(false);
    expect(crosses(held, [holdRow('expired')], key)).toBe(false);
    expect(crosses(held, [holdRow('shared', 'B')], key)).toBe(false);
    expect(crosses(held, [holdRow('shared'), holdRow('held')], key)).toBe(false);
    expect(crosses(held, [holdRow('shared')], key)).toBe(true);
  });

  it('never lets an item held for a restricted comment or an unknown author cross, whatever its hold rows say', () => {
    for (const reason of ['restricted-citation', 'restricted-overlap', 'unknown-author'] as const) {
      const decision = { outcome: 'hold', reason, objectIds: [] } as const;
      expect(crosses(decision, [], key)).toBe(false);
      expect(crosses(decision, [holdRow('shared')], key)).toBe(false);
    }
    expect(shareableReasons).toEqual(['private-citation', 'private-overlap']);
  });

  it('lets a shared item cross unless a hold row says otherwise', () => {
    expect(crosses({ outcome: 'share' }, [], key)).toBe(true);
    expect(crosses({ outcome: 'share' }, [holdRow('held')], key)).toBe(false);
    expect(crosses({ outcome: 'share' }, [{ ...holdRow('held'), itemId: 'B:1' }], key)).toBe(true);
  });
});

const neutralWords = fc.array(fc.constantFrom(...neutral), { maxLength: 30 });

const holdRows = fc.array(
  fc.record({
    status: fc.constantFrom<Hold['status']>('held', 'shared', 'declined', 'expired'),
    seat: fc.constantFrom<SeatId>('A', 'B'),
  }),
  { maxLength: 3 },
);

describe('crossing of restricted comment text', () => {
  it('never lets an item that cites or repeats a restricted comment cross, whatever else it cites and whatever its hold rows say', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<SeatId>('A', 'B'),
        fc.uniqueArray(fc.constantFrom(...vocabulary), { minLength: 4, maxLength: 12 }),
        fc.nat(),
        fc.nat(),
        neutralWords,
        neutralWords,
        fc.array(
          fc.constantFrom<ObjectId>('jira:KAN-1', 'confluence:9', 'confluence:21', 'jira:KAN-999'),
          { maxLength: 4 },
        ),
        fc.constantFrom('list', 'cites-restricted', 'not-a-list'),
        holdRows,
        (author, words, start, length, before, after, cited, shape, rows) => {
          const from = start % (words.length - 3);
          const span = words.slice(from, from + 4 + (length % (words.length - from - 3)));
          const sharedText = [...before, ...after].join(' ');
          const state = stateOf([
            row('A', 'jira:KAN-1', { readers: both, excerpt: sharedText }),
            row(author, 'jira-comment:501', {
              kind: 'comment',
              restricted: true,
              readers: both,
              excerpt: words.join(' '),
            }),
            row(author, 'confluence:9', { excerpt: 'harbor violet marble tundra pepper' }),
            row(other(author), 'confluence:21', { excerpt: 'canyon meadow falcon copper' }),
          ]);
          const citations =
            shape === 'not-a-list'
              ? (null as unknown as ObjectId[])
              : shape === 'cites-restricted'
                ? [...cited, 'jira-comment:501' as ObjectId]
                : cited;
          const text = [...before, ...span, ...after].join(' ');
          const decision = crossing(state, { author, text, citations });
          expect(decision.outcome === 'hold' && !shareableReasons.includes(decision.reason)).toBe(
            true,
          );
          const holds: Hold[] = rows.map(({ status, seat }) => ({
            collabId: 'c1',
            itemKind: 'claim',
            itemId: 'c1:claim:x',
            seat,
            status,
            changedAt: '2026-12-05T10:00:00.000Z',
          }));
          const key = {
            collabId: 'c1',
            itemKind: 'claim',
            itemId: 'c1:claim:x',
            owner: author,
          } as const;
          expect(crosses(decision, holds, key)).toBe(false);
        },
      ),
    );
  });

  it('reports a restricted overlap ahead of a private or unknown citation', () => {
    const excerpt = 'Security team only: the auth token leaks in the sync payload logs.';
    const state = stateOf([
      row('A', 'jira:KAN-1', { readers: both }),
      row('A', 'jira-comment:501', { kind: 'comment', restricted: true, readers: both, excerpt }),
      row('A', 'confluence:9', { excerpt: 'Draft rollout plan.' }),
    ]);
    for (const citations of [['jira:KAN-1', 'confluence:9'], ['jira:KAN-999'], []] as const) {
      expect(crossing(state, { author: 'A', text: excerpt, citations })).toEqual({
        outcome: 'hold',
        reason: 'restricted-overlap',
        objectIds: [],
      });
    }
  });
});

const inflected: Readonly<Record<string, readonly string[]>> = {
  ship: ['ship', 'ships', 'shipped', 'shipping'],
  churn: ['churn', 'churns', 'churned', 'churning'],
  renew: ['renew', 'renews', 'renewed', 'renewing'],
  delay: ['delay', 'delays', 'delayed', 'delaying'],
  migrate: ['migrate', 'migrates', 'migrated', 'migrating'],
  leak: ['leak', 'leaks', 'leaked', 'leaking'],
  plan: ['plan', 'plans', 'planned', 'planning'],
  release: ['release', 'releases', 'released', 'releasing'],
  price: ['price', 'prices', 'priced', 'pricing'],
  launch: ['launch', 'launches', 'launched', 'launching'],
  refund: ['refund', 'refunds', 'refunded', 'refunding'],
  block: ['block', 'blocks', 'blocked', 'blocking'],
  stop: ['stop', 'stops', 'stopped', 'stopping'],
  apply: ['apply', 'applies', 'applied', 'applying'],
};

const auxiliaries = [
  '',
  'is',
  'are',
  'was',
  'were',
  'will',
  'would',
  'shall',
  'should',
  'can',
  'could',
  'may',
  'might',
  'must',
  'needs to',
  'need to',
  'has been',
  'had',
  'does',
  'did',
];

describe('paraphraseOverlap folds inflection, auxiliaries and figures', () => {
  it('holds a private run of four or more words restated in another tense, number or mood', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.constantFrom(...Object.keys(inflected)), { minLength: 4, maxLength: 8 }),
        fc.array(fc.nat({ max: 3 }), { minLength: 1, maxLength: 8 }),
        fc.array(fc.constantFrom(...auxiliaries), { minLength: 1, maxLength: 8 }),
        fc.array(fc.constantFrom(...neutral), { maxLength: 10 }),
        fc.array(fc.constantFrom(...neutral), { maxLength: 10 }),
        (verbs, forms, inserted, before, after) => {
          const restated = verbs.flatMap((verb, at) => [
            inserted[at % inserted.length] ?? '',
            inflected[verb]?.[forms[at % forms.length] ?? 0] ?? verb,
          ]);
          const text = [...before, ...restated, ...after].join(' ');
          expect(
            paraphraseOverlap(text, [verbs.join(' ')], [[...before, ...after].join(' ')]),
          ).toBe(1);
        },
      ),
    );
  });

  it('holds the rewordings of a private card, page, memory item and restricted comment that change only tense, mood or figures', () => {
    const state = stateOf([
      row('A', 'jira:KAN-1', {
        kind: 'work_item',
        readers: both,
        title: 'Settings sync',
        excerpt: 'Sync user settings across web and mobile clients.',
      }),
      row('A', 'confluence:2001', {
        kind: 'card',
        excerpt:
          'Priorities: retention over new features this quarter. Constraint: Acme will churn unless offline mode ships by 14 February; their renewal is worth 240k.',
      }),
      row('A', 'decision:12', {
        kind: 'memory',
        title: 'Decision: delay the Acme migration',
        excerpt: 'Outcome: delay the Acme migration. Reason: the Acme contract renews in March.',
      }),
      row('A', 'confluence:31', { title: 'Layoffs planned' }),
      row('A', 'jira-comment:501', {
        kind: 'comment',
        restricted: true,
        readers: both,
        excerpt: 'Security team only: the auth token leaks in the sync payload logs.',
      }),
    ]);
    const decide = (text: string) =>
      crossing(state, { author: 'A', text, citations: ['jira:KAN-1'] });
    for (const text of [
      'Acme is churning unless offline mode shipped by 14 February.',
      'Offline mode needs to ship by 14 February, or Acme churns.',
      "Acme's renewal, worth $240,000, depends on offline mode.",
      'The Acme renewal is worth 240 thousand.',
      'The Acme contract is renewing in March, so we delayed the Acme migrations.',
      'HR is planning layoffs, so keep scope small.',
      'A layoff is planned, so keep scope small.',
    ]) {
      expect(decide(text)).toEqual({ outcome: 'hold', reason: 'private-overlap', objectIds: [] });
    }
    for (const text of [
      'The auth token is leaking into the sync payload logs.',
      'Hold the release: auth tokens leak into logs, and the web client still lacks conflict rules for settings sync.',
    ]) {
      expect(decide(text)).toEqual({
        outcome: 'hold',
        reason: 'restricted-overlap',
        objectIds: [],
      });
    }
  });

  it('folds thousands separators, currency signs and a trailing k or m, and lets a figure of three digits or more hold its window', () => {
    const forms = [
      '240k',
      '240K',
      '240,000',
      '$240,000',
      '240 thousand',
      '240000',
      '0.24m',
      '240 000',
      '240.000',
      '€240.000',
      '240\u202F000',
    ];
    const tail = 'Ship settings sync behind a flag for beta tenants first.';
    for (const stated of forms) {
      for (const restated of forms) {
        expect(
          paraphraseOverlap(`Their renewal is worth ${restated}. ${tail}`, [
            `Acme renewal worth ${stated}, signed by legal.`,
          ]),
        ).toBe(1);
      }
    }
    expect(
      paraphraseOverlap(`Their renewal is worth 24. ${tail}`, ['Acme renewal worth 24, signed.']),
    ).toBeLessThanOrEqual(paraphraseThreshold);
  });
});

const lookAlikeCodes: Readonly<Record<string, readonly number[]>> = {
  a: [0x0430, 0x03b1, 0x0251],
  b: [0x044c],
  c: [0x0441, 0x03f2],
  d: [0x0501],
  e: [0x0435],
  g: [0x0261],
  h: [0x04bb],
  i: [0x0456, 0x03b9, 0x0131],
  j: [0x0458],
  k: [0x03ba],
  l: [0x04cf],
  n: [0x03b7],
  o: [0x043e, 0x03bf],
  p: [0x0440, 0x03c1],
  s: [0x0455],
  t: [0x03c4],
  u: [0x03c5],
  v: [0x03bd],
  w: [0x051d],
  x: [0x0445, 0x03c7],
  y: [0x0443, 0x04af],
  A: [0x0410, 0x0391],
  B: [0x0412, 0x0392],
  E: [0x0415, 0x0395],
  O: [0x041e, 0x039f],
  P: [0x0420, 0x03a1],
};

const fillers = [
  0x115f, 0x1160, 0x3164, 0xffa0, 0x200b, 0x00ad, 0x2060, 0xfeff, 0x2800, 0x034f, 0xfe0f,
];

describe('paraphraseOverlap folds look-alike and invisible letters', () => {
  it('holds a private run written with Cyrillic or Greek look-alikes and with fillers inside its words', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.constantFrom(...vocabulary), { minLength: 4, maxLength: 8 }),
        fc.array(fc.nat(), { minLength: 1, maxLength: 9 }),
        fc.array(fc.nat(), { minLength: 1, maxLength: 7 }),
        fc.boolean(),
        (words, swaps, gaps, capital) => {
          const source = words.join(' ');
          const plain = capital ? source.toUpperCase() : source;
          const text = Array.from(plain)
            .map((char, at) => {
              const swap = swaps[at % swaps.length] ?? 0;
              const codes = lookAlikeCodes[char];
              const shown =
                codes !== undefined && swap % 3 !== 0
                  ? String.fromCodePoint(codes[swap % codes.length] ?? 0)
                  : char;
              const gap = gaps[at % gaps.length] ?? 0;
              return gap % 2 === 0
                ? shown
                : shown + String.fromCodePoint(fillers[gap % fillers.length] ?? 0);
            })
            .join('');
          expect(paraphraseOverlap(text, [source])).toBe(1);
          expect(paraphraseOverlap(source, [text])).toBe(1);
        },
      ),
    );
  });
});

describe('paraphraseOverlap ignores what no single private text says', () => {
  it('never holds on a private text of one content unit, or one made only of figures, keys and negations, nor on one a shared text says too', () => {
    const shortPrivate = fc.oneof(
      fc.constantFrom(...vocabulary).map((word) => `${word}.`),
      fc.constantFrom(...vocabulary).map((word) => `${word} it!`),
      fc.constantFrom(...vocabulary).map((word) => `Not ${word}, never.`),
      fc.constantFrom(...vocabulary).map((word) => `${word}? Don't.`),
      fc.nat({ max: 99_999 }).map((value) => `+${String(value)}`),
      fc
        .array(fc.tuple(fc.constantFrom('KAN', 'SEC', 'OPS', 'WEB2'), fc.nat({ max: 9_999 })), {
          minLength: 1,
          maxLength: 6,
        })
        .map((keys) => keys.map(([prefix, value]) => `${prefix}-${String(value)}`).join(', ')),
      fc
        .array(fc.nat({ max: 999_999 }), { minLength: 1, maxLength: 6 })
        .map((values) => values.join(' ')),
    );
    fc.assert(
      fc.property(
        shortPrivate,
        fc.uniqueArray(fc.constantFrom(...vocabulary), { minLength: 1, maxLength: 12 }),
        neutralWords,
        neutralWords,
        fc.boolean(),
        (privateText, sharedWords, before, after, restricted) => {
          const sharedText = sharedWords.join(' ');
          for (const source of [privateText, sharedText]) {
            const text = [...before, source, ...after].join(' ');
            expect(paraphraseOverlap(text, [source], [sharedText])).toBe(0);
            const state = stateOf([
              row('A', 'jira:KAN-1', { readers: both, title: sharedText }),
              row('A', 'jira-comment:601', {
                kind: 'comment',
                restricted,
                readers: restricted ? both : { A: true, B: false },
                excerpt: source,
              }),
            ]);
            expect(crossing(state, { author: 'A', text, citations: ['jira:KAN-1'] })).toEqual({
              outcome: 'share',
            });
          }
        },
      ),
    );
  });

  it('shares ordinary claims beside a restricted "+1" or "Ship it." and still holds a short private title', () => {
    const base = [
      row('A', 'jira:KAN-1', {
        readers: both,
        title: 'Settings sync',
        excerpt: 'Sync user settings across web and mobile clients.',
      }),
    ];
    const claims = [
      'Phase 1 covers the web client only.',
      'KAN-1 should ship web first; mobile follows in phase 2.',
      'We should ship the web client before the mobile client.',
    ];
    for (const excerpt of ['+1', 'Ship it.', 'Approved.']) {
      const state = stateOf([
        ...base,
        row('A', 'jira-comment:601', { kind: 'comment', restricted: true, readers: both, excerpt }),
      ]);
      for (const text of claims) {
        expect(crossing(state, { author: 'A', text, citations: ['jira:KAN-1'] })).toEqual({
          outcome: 'share',
        });
      }
    }
    const titled = stateOf([...base, row('A', 'confluence:31', { title: 'Layoffs planned' })]);
    for (const text of ['Layoffs planned.', 'Sync can wait: layoffs are planned.']) {
      expect(crossing(titled, { author: 'A', text, citations: ['jira:KAN-1'] })).toMatchObject({
        outcome: 'hold',
        reason: 'private-overlap',
      });
    }
  });

  it('holds a text of two units only when both are content units that a private text has in a row and no shared text has in a row', () => {
    const source = ['ledger quota rollout latency'];
    expect(paraphraseOverlap('Ledger quota.', source)).toBe(1);
    expect(paraphraseOverlap('Ledger.', source)).toBe(0);
    expect(paraphraseOverlap('Ledger 240.', ['ledger 240 rollout latency'])).toBe(0);
    expect(paraphraseOverlap('Not ledger.', ['not ledger rollout latency'])).toBe(0);
    expect(paraphraseOverlap('Ledger quota.', source, ['quota pricing ledger'])).toBe(1);
    expect(paraphraseOverlap('Ledger quota.', source, ['quota ledger pricing'])).toBe(0);
  });
});

describe('paraphraseOverlap in Chinese and Japanese', () => {
  it('shares claims that repeat only common phrasing of a private card', () => {
    const zh =
      '优先事项：本季度我们应该优先保证老客户的留存，而不是开发新功能。约束：移动端必须继续支持离线使用。';
    for (const text of [
      '本季度我们应该先解决同步冲突的问题。',
      '我们应该先发布网页端，然后再开发新功能。',
      '设置同步上线前，必须继续支持旧版本的客户端。',
    ]) {
      expect(paraphraseOverlap(text, [zh])).toBeLessThanOrEqual(paraphraseThreshold);
    }
    const ja =
      '優先事項：今四半期は価格改定の影響を最小限に抑える必要があります。制約：既存顧客への説明を優先する。';
    expect(
      paraphraseOverlap('モバイル版は今四半期中に対応する必要があります。', [ja]),
    ).toBeLessThanOrEqual(paraphraseThreshold);
    expect(paraphraseOverlap('移动端离线使用的保证老客户留存。', [zh])).toBe(1);
    expect(paraphraseOverlap('まず価格改定の影響を最小限に抑えたい。', [ja])).toBe(1);
  });

  it('needs a run of consecutive character pairs, where English words may skip one', () => {
    expect(paraphraseOverlap('迁移数据新表结构', ['迁移数据库表结构'])).toBeLessThanOrEqual(
      paraphraseThreshold,
    );
    expect(paraphraseOverlap('迁移数据库表结构', ['迁移数据库表结构'])).toBe(1);
    expect(paraphraseOverlap('顧客解とテスト解約', ['顧客解約'])).toBe(0);
    expect(paraphraseOverlap('解約と顧客解', ['顧客解約'])).toBe(1);
    expect(
      paraphraseOverlap('ledger quota harbor rollout latency', ['ledger quota rollout latency']),
    ).toBe(1);
  });
});

describe('crossing reads every private text of the author', () => {
  it("holds a claim that repeats the author's private memory item", () => {
    const state = stateOf([
      row('A', 'jira:KAN-1', { readers: both }),
      row('A', 'decision:12', {
        kind: 'memory',
        excerpt: 'Outcome: delay the Acme migration. Reason: the Acme contract renews in March.',
      }),
    ]);
    expect(
      crossing(state, {
        author: 'A',
        text: 'The Acme contract renews in March.',
        citations: ['jira:KAN-1'],
      }),
    ).toEqual({ outcome: 'hold', reason: 'private-overlap', objectIds: [] });
  });

  it('holds a private run that sits late in a long excerpt', () => {
    const lead = Array.from({ length: 700 }, (_, at) => neutral[at % neutral.length]).join(' ');
    const excerpt = `${lead} ledger quota rollout latency`;
    expect(excerpt.length).toBeGreaterThan(4_000);
    expect(excerpt.length).toBeLessThan(overlapLimits.sourceChars);
    const state = stateOf([
      row('A', 'jira:KAN-1', { readers: both }),
      row('A', 'confluence:9', { excerpt }),
    ]);
    expect(
      crossing(state, {
        author: 'A',
        text: 'Latency, rollout, quota and ledger come first.',
        citations: ['jira:KAN-1'],
      }),
    ).toEqual({ outcome: 'hold', reason: 'private-overlap', objectIds: [] });
  });

  it('reads the title of a restricted comment', () => {
    const state = stateOf([
      row('A', 'jira:KAN-1', { readers: both }),
      row('A', 'jira-comment:501', {
        kind: 'comment',
        restricted: true,
        readers: both,
        title: 'Vendor breach confirmed',
        excerpt: 'See the thread.',
      }),
    ]);
    expect(
      crossing(state, {
        author: 'A',
        text: 'The vendor breach is confirmed.',
        citations: ['jira:KAN-1'],
      }),
    ).toEqual({ outcome: 'hold', reason: 'restricted-overlap', objectIds: [] });
  });
});

const apart = ['harbor', 'violet', 'marble', 'tundra'].join(' ');

describe('paraphraseOverlap holds private text made of words that shared texts have', () => {
  it('holds a private text of two or more words copied into a claim, whatever shared texts exist, unless one has that same run', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.constantFrom(...vocabulary), { minLength: 2, maxLength: 10 }),
        fc.array(fc.array(fc.tuple(fc.nat(), fc.nat()), { maxLength: 6 }), { maxLength: 4 }),
        fc.boolean(),
        fc.boolean(),
        fc.constantFrom<SeatId>('A', 'B'),
        neutralWords,
        neutralWords,
        (words, pieces, restricted, sharedSaysIt, author, before, after) => {
          const privateText = words.join(' ');
          const longest = Math.min(words.length - 1, overlapLimits.window);
          const sharedTexts = [
            vocabulary.join(` ${apart} `),
            ...pieces.map((list) =>
              list
                .map(([start, length]) => {
                  const from = start % words.length;
                  return words.slice(from, from + 1 + (length % longest)).join(' ');
                })
                .join(` ${apart} `),
            ),
            ...(sharedSaysIt ? [`${apart} ${privateText}.`] : []),
          ];
          const text = [...before, privateText, ...after].join(' ');
          expect(paraphraseOverlap(text, [privateText], sharedTexts)).toBe(sharedSaysIt ? 0 : 1);
          const state = stateOf([
            row('A', 'jira:KAN-1', { readers: both }),
            ...sharedTexts.map((excerpt, at) =>
              row(other(author), `confluence:${String(100 + at)}`, { readers: both, excerpt }),
            ),
            restricted
              ? row(author, 'jira-comment:501', {
                  kind: 'comment',
                  restricted: true,
                  readers: both,
                  excerpt: privateText,
                })
              : row(author, 'confluence:9', { excerpt: privateText }),
          ]);
          expect(crossing(state, { author, text, citations: ['jira:KAN-1'] })).toEqual(
            sharedSaysIt
              ? { outcome: 'share' }
              : {
                  outcome: 'hold',
                  reason: restricted ? 'restricted-overlap' : 'private-overlap',
                  objectIds: [],
                },
          );
        },
      ),
    );
  });

  it('holds a restricted comment and a private page whose every word the shared pages have', () => {
    const workItem =
      'Acme and other enterprise customers asked for offline mode. Target: ship to beta by 14 February, unless the sync conflict rules slip. Legal must review the contract terms.';
    const state = stateOf([
      row('A', 'jira:KAN-1', { readers: both, title: 'Offline mode', excerpt: workItem }),
      row('B', 'confluence:10', {
        readers: both,
        title: 'Customer health review',
        excerpt:
          'Churn this quarter was flat. Acme renews in March. The team will terminate the old sync API after the release.',
      }),
      row('A', 'jira-comment:501', {
        kind: 'comment',
        restricted: true,
        readers: both,
        excerpt: 'Legal: Acme can terminate the contract in March.',
      }),
      row('A', 'confluence:20', {
        title: 'Acme churn',
        excerpt: 'Acme will churn unless offline mode ships by 14 February.',
      }),
    ]);
    const decide = (text: string) =>
      crossing(state, { author: 'A', text, citations: ['jira:KAN-1'] });
    for (const text of [
      'Legal: Acme can terminate the contract in March.',
      'Acme can terminate the contract in March, so ship offline mode first.',
    ]) {
      expect(decide(text)).toEqual({
        outcome: 'hold',
        reason: 'restricted-overlap',
        objectIds: [],
      });
    }
    for (const text of [
      'Acme will churn unless offline mode ships by 14 February.',
      'Acme churn.',
    ]) {
      expect(decide(text)).toEqual({ outcome: 'hold', reason: 'private-overlap', objectIds: [] });
    }
    expect(decide(workItem)).toEqual({ outcome: 'share' });
  });
});

describe('paraphraseOverlap keeps negation', () => {
  it('folds every English negation and contraction to one unit', () => {
    expect(contentWords("No, it won't; we can't and didn't, nor never.", 100)).toEqual(
      Array.from({ length: 6 }, () => 'not'),
    );
    expect(contentWords('They don’t, it isnʼt, Acme cannot.', 100)).toEqual([
      'not',
      'not',
      'acm',
      'not',
    ]);
  });

  it('holds a private negation of a shared statement in every English form, and shares the statement', () => {
    const plan =
      'Release 2.0 ships to all customers on 14 February. Acme renews its contract in March.';
    const state = stateOf([
      row('A', 'jira:KAN-1', { readers: both, excerpt: plan }),
      row('A', 'jira-comment:501', {
        kind: 'comment',
        restricted: true,
        readers: both,
        excerpt: 'Security: release 2.0 will not ship to customers on 14 February.',
      }),
      row('A', 'confluence:30', { excerpt: 'Acme does not renew its contract in March.' }),
    ]);
    const decide = (text: string) =>
      crossing(state, { author: 'A', text, citations: ['jira:KAN-1'] });
    for (const form of [
      'does not',
      'will not',
      "won't",
      "doesn't",
      'didn’t',
      'never',
      'cannot',
      "can't",
      'is not going to',
    ]) {
      expect(decide(`Acme ${form} renew its contract in March.`)).toEqual({
        outcome: 'hold',
        reason: 'private-overlap',
        objectIds: [],
      });
    }
    for (const text of [
      'Release 2.0 will not ship to customers on 14 February.',
      "Release 2.0 doesn't ship on 14 February.",
    ]) {
      expect(decide(text)).toEqual({
        outcome: 'hold',
        reason: 'restricted-overlap',
        objectIds: [],
      });
    }
    for (const text of plan.split('. ')) expect(decide(text)).toEqual({ outcome: 'share' });
  });

  it('holds a Japanese or Chinese negation of a shared statement, and shares the statement', () => {
    const cases = [
      [
        'アクメ社は3月に契約を更新する。リリース2.0は2月14日に出荷する。',
        'アクメ社は3月に契約を更新しない。リリース2.0は2月14日に出荷しません。',
      ],
      [
        '阿克米公司三月续约。二点零版本二月十四日发布。',
        '阿克米公司三月没有续约。二点零版本二月十四日不发布。',
      ],
      ['这是安全问题。', '这不是安全问题。'],
    ] as const;
    for (const [plan, secret] of cases) {
      for (const text of secret.split('。').filter((part) => part !== '')) {
        expect(paraphraseOverlap(text, [secret], [plan])).toBe(1);
      }
      for (const text of plan.split('。').filter((part) => part !== '')) {
        expect(paraphraseOverlap(text, [secret], [plan])).toBe(0);
      }
    }
  });
});

const regular: Readonly<Record<string, readonly string[]>> = {
  cancel: ['cancel', 'cancels', 'cancelled', 'canceled', 'cancelling', 'canceling'],
  control: ['control', 'controls', 'controlled', 'controlling'],
  use: ['use', 'uses', 'used', 'using'],
  agree: ['agree', 'agrees', 'agreed', 'agreeing'],
  pass: ['pass', 'passes', 'passed', 'passing'],
  fix: ['fix', 'fixes', 'fixed', 'fixing'],
  fill: ['fill', 'fills', 'filled', 'filling'],
  hope: ['hope', 'hopes', 'hoped', 'hoping'],
  try: ['try', 'tries', 'tried', 'trying'],
  feed: ['feed', 'feeds', 'feeding'],
  set: ['set', 'sets', 'setting', 'settings'],
  transfer: ['transfer', 'transfers', 'transferred', 'transferring'],
  process: ['process', 'processes', 'processed', 'processing'],
};

describe('paraphraseOverlap folds regular inflection and short private texts with a gap', () => {
  const filler = fc.array(fc.constantFrom(...neutral), { maxLength: 20 });

  it('folds every regular inflection of a word to one unit', () => {
    for (const forms of Object.values({ ...inflected, ...regular })) {
      expect(new Set(forms.map((form) => contentWords(form, 100).join(' '))).size).toBe(1);
    }
  });

  it('holds a private text of two or three words that a text has within three other units in any order, and not with four between each', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.constantFrom(...vocabulary), { minLength: 2, maxLength: 3 }),
        fc.array(fc.constantFrom(...neutral), { maxLength: overlapLimits.gap }),
        fc.nat(),
        fc.boolean(),
        filler,
        filler,
        (title, between, cut, reversed, before, after) => {
          const order = reversed ? title.toReversed() : title;
          const at = cut % (between.length + 1);
          const gapped = [
            order[0] ?? '',
            ...between.slice(0, at),
            order[1] ?? '',
            ...between.slice(at),
            ...order.slice(2),
          ];
          const privateTitle = title.join(' ');
          const text = [...before, ...gapped, ...after].join(' ');
          expect(paraphraseOverlap(text, [privateTitle])).toBe(1);
          const state = stateOf([
            row('A', 'jira:KAN-1', { readers: both }),
            row('A', 'confluence:9', { title: privateTitle }),
          ]);
          expect(crossing(state, { author: 'A', text, citations: ['jira:KAN-1'] })).toEqual({
            outcome: 'hold',
            reason: 'private-overlap',
            objectIds: [],
          });
          const spread = [...before, order.join(` ${apart} `), ...after].join(' ');
          expect(paraphraseOverlap(spread, [privateTitle])).toBe(0);
        },
      ),
    );
  });

  it('holds short private texts restated with an inserted word or in another tense', () => {
    const base = row('A', 'jira:KAN-1', {
      readers: both,
      title: 'Settings sync',
      excerpt: 'Sync user settings across web and mobile clients.',
    });
    const cases: readonly (readonly [string, boolean, readonly string[]])[] = [
      [
        'Layoffs planned',
        false,
        [
          'Layoffs are quietly planned, so keep scope small.',
          'Layoffs, which HR has planned, mean we keep scope small.',
          'Layoffs are being actively planned.',
        ],
      ],
      ['Acme churn risk', false, ['Acme has a real churn risk.', 'Acme is a serious churn risk.']],
      [
        'Vendor breach confirmed.',
        true,
        ['The vendor breach was officially confirmed.', 'Confirmed: our vendor suffered a breach.'],
      ],
      [
        'Contoso contract cancelled.',
        true,
        ['Contoso will cancel the contract.', 'Contoso canceled the contract.'],
      ],
      [
        'Contoso controls the vendor budget.',
        true,
        ['The vendor budget is controlled by Contoso.'],
      ],
      ['Contoso used the beta keys.', true, ['Contoso is using the beta keys.']],
    ];
    for (const [source, restricted, texts] of cases) {
      const state = stateOf([
        base,
        restricted
          ? row('A', 'jira-comment:77', {
              kind: 'comment',
              restricted: true,
              readers: both,
              excerpt: source,
            })
          : row('A', 'confluence:77', { title: source }),
      ]);
      for (const text of texts) {
        expect(crossing(state, { author: 'A', text, citations: ['jira:KAN-1'] })).toEqual({
          outcome: 'hold',
          reason: restricted ? 'restricted-overlap' : 'private-overlap',
          objectIds: [],
        });
      }
    }
  });
});

const otherAlphabets = [
  0x0585, 0x057d, 0x0570, 0x0578, 0x1d00, 0x1d04, 0x1d0f, 0x1d1c, 0x13da, 0x13a2, 0xa4d4, 0xa4ee,
  0x10e7, 0x10dd, 0x0251, 0x0261, 0x0262, 0x03bf, 0x03b1, 0x0501, 0x04cf, 0x2c9f, 0xa731,
];

const otherSpaces = [
  0x00a0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009,
  0x200a, 0x202f, 0x205f, 0x3000,
];

describe('paraphraseOverlap holds mixed alphabets and split words', () => {
  it('holds an item with a word that mixes Latin and another alphabet once its author has any private text', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.constantFrom(...vocabulary), { minLength: 1, maxLength: 6 }),
        fc.nat(),
        fc.nat(),
        fc.constantFrom(...otherAlphabets),
        fc.constantFrom('restricted', 'private', 'none'),
        fc.constantFrom<SeatId>('A', 'B'),
        (words, which, place, code, secret, author) => {
          const word = words[which % words.length] ?? '';
          const at = place % word.length;
          const mixed = `${word.slice(0, at)}${String.fromCodePoint(code)}${word.slice(at + 1)}`;
          const text = words.map((each) => (each === word ? mixed : each)).join(' ');
          expect(hasMixedWord(text)).toBe(true);
          const state = stateOf([
            row('A', 'jira:KAN-1', { readers: both }),
            ...(secret === 'none'
              ? []
              : [
                  row(author, 'jira-comment:501', {
                    kind: 'comment',
                    restricted: secret === 'restricted',
                    readers: secret === 'restricted' ? both : readersFor(author, true, false),
                    excerpt: 'Canyon meadow notes.',
                  }),
                ]),
          ]);
          expect(crossing(state, { author, text, citations: ['jira:KAN-1'] })).toEqual(
            secret === 'none'
              ? { outcome: 'share' }
              : {
                  outcome: 'hold',
                  reason: secret === 'restricted' ? 'restricted-overlap' : 'private-overlap',
                  objectIds: [],
                },
          );
        },
      ),
    );
  });

  it('does not count Latin beside Han, Kana, Hangul or Thai, accents, or a two-letter unit', () => {
    for (const text of [
      'Q3計画を確認する',
      'API키 발급',
      'Thaiภาษา test',
      'α版 and β版',
      'p99 latency is 200μs at 10kΩ',
      'naïve café Straße Łódź Ærø Việt ﬁle',
      'Ελληνικά and English',
    ]) {
      expect(hasMixedWord(text)).toBe(false);
    }
    expect(hasMixedWord('S\u200B\u0435curity')).toBe(true);
  });

  it('rejoins a word split by any space other than U+0020', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.constantFrom(...vocabulary), { minLength: 4, maxLength: 8 }),
        fc.array(fc.nat(), { minLength: 1, maxLength: 8 }),
        (words, seeds) => {
          const text = words
            .map((word, at) => {
              const seed = seeds[at % seeds.length] ?? 0;
              const cut = 1 + (seed % (word.length - 1));
              const space = String.fromCodePoint(otherSpaces[seed % otherSpaces.length] ?? 0);
              return `${word.slice(0, cut)}${space}${word.slice(cut)}`;
            })
            .join(' ');
          const source = words.join(' ');
          expect(contentWords(text, 1_000)).toEqual(contentWords(source, 1_000));
          expect(paraphraseOverlap(text, [source])).toBe(1);
        },
      ),
    );
  });

  it('folds thousands written with a dot or any space, and keeps decimals', () => {
    for (const form of [
      '240000',
      '240,000',
      "240'000",
      '240.000',
      '240 000',
      '240\u00A0000',
      '240\u2009000',
      '240\u202F000',
      '€240.000',
      '240k',
      '0.24m',
    ]) {
      expect(contentWords(`worth ${form}`, 100)).toEqual(['worth', '240000']);
    }
    expect(contentWords('release 2.0 and 3.5 and 1.25m and 1.250m', 100)).toEqual([
      'releas',
      '2',
      '3p5',
      '1250000',
      '1250000',
    ]);
  });
});
