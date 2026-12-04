import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  crosses,
  crossing,
  overlapLimits,
  paraphraseOverlap,
  paraphraseThreshold,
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
    ]);
    expect(sharedReaders(state, 'confluence:1')).toEqual(both);
    expect(sharedReaders(state, 'confluence:2')).toEqual(both);
    expect(sharedReaders(state, 'confluence:3')).toEqual({ A: true, B: false });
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
            reason: 'private-citation',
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

const shuffledInThrees = (words: readonly string[], seeds: readonly number[]): string[] => {
  const out: string[] = [];
  for (let at = 0; at < words.length; at += 3) {
    const chunk = words.slice(at, at + 3);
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
          const text = shuffledInThrees(span, seeds)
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

  it('fails closed on text too long to check', () => {
    expect(paraphraseOverlap('x'.repeat(overlapLimits.textChars + 1), [])).toBe(1);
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
    expect(crosses(held, [holdRow('shared')], key)).toBe(true);
  });

  it('lets a shared item cross unless a hold row says otherwise', () => {
    expect(crosses({ outcome: 'share' }, [], key)).toBe(true);
    expect(crosses({ outcome: 'share' }, [holdRow('held')], key)).toBe(false);
    expect(crosses({ outcome: 'share' }, [{ ...holdRow('held'), itemId: 'B:1' }], key)).toBe(true);
  });
});
