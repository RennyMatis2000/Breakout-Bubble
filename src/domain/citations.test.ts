import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkCitations, checkTargets, noTargetsReason } from './citations';
import type { CollabState, EvidenceObject, ObjectId, Readers, SeatId } from './types';
import { visibleSet } from './visible';
import type { VisibleView } from './visible';

const at = '2026-12-05T09:00:00.000Z';

const row = (seat: SeatId, objectId: ObjectId, readers: Readers): EvidenceObject => ({
  collabId: 'c1',
  seat,
  objectId,
  seedKey: null,
  kind: objectId.startsWith('jira:') ? 'work_item' : 'page',
  title: objectId,
  excerpt: 'text',
  sourceUrl: '',
  linkedToWorkItem: false,
  restricted: false,
  parentWorkItemKey: null,
  readers,
  fetchedAt: at,
});

const stateOf = (
  ownA: readonly ObjectId[],
  ownB: readonly ObjectId[],
  shared: readonly ObjectId[],
): CollabState => ({
  collab: {
    id: 'c1',
    workItemKey: 'KAN-1',
    activeKey: 'k',
    kind: 'demo',
    replayed: false,
    scenarioId: null,
    assignee: null,
    initiatorSeat: 'A',
    phase: 'sealing',
    version: 2,
    echo: false,
    revealedAt: null,
    closedAt: null,
    pageId: null,
    pageVersion: null,
    reopenDecisionId: null,
    reopenReason: null,
    createdAt: at,
  },
  seats: (['A', 'B'] as const).map((seat) => ({
    collabId: 'c1',
    seat,
    kind: 'persona',
    persona: seat === 'A' ? 'alex' : 'sam',
    accountId: 'acc-1',
    displayName: seat,
    domain: null,
    cardStatus: 'present',
  })),
  evidence: [
    row('A', 'jira:KAN-1', { A: true, B: true }),
    row('B', 'jira:KAN-1', { A: true, B: true }),
    ...ownA.map((id) => row('A', id, { A: true, B: shared.includes(id) })),
    ...ownB.map((id) => row('B', id, { A: false, B: true })),
  ],
  briefItems: shared.map((objectId) => ({ collabId: 'c1', objectId, status: 'approved' })),
  turns: [],
  positions: [],
  reviews: [],
  gaps: [],
  asks: [],
  holds: [],
  decisions: [],
  log: [],
});

const viewOf = (state: CollabState): VisibleView => {
  const result = visibleSet(state, { kind: 'position', seat: 'A' });
  if (!result.ok) throw new Error(result.reason);
  return result.view;
};

const pageIds = (prefix: string) =>
  fc.uniqueArray(
    fc.integer({ min: 1, max: 9_999 }).map((n): ObjectId => `confluence:${prefix}${String(n)}`),
    { maxLength: 6 },
  );

const anyObjectId = fc
  .tuple(
    fc.constantFrom('jira', 'jira-comment', 'confluence', 'decision', 'history'),
    fc.string({ minLength: 1, maxLength: 8 }).filter((text) => !/\s/.test(text)),
  )
  .map(([kind, id]): ObjectId => `${kind}:${id}`);

const scenario = fc.record({ ownA: pageIds('1'), ownB: pageIds('2') }).chain(({ ownA, ownB }) =>
  fc.record({
    ownA: fc.constant(ownA),
    ownB: fc.constant(ownB),
    shared: fc.subarray(ownA),
  }),
);

describe('checkCitations', () => {
  it('accepts every citation drawn from the view', () => {
    fc.assert(
      fc.property(
        scenario.chain(({ ownA, ownB, shared }) => {
          const view = viewOf(stateOf(ownA, ownB, shared));
          const ids = [view.workItem, ...view.brief, ...view.lens].map((object) => object.objectId);
          return fc.tuple(fc.constant(view), fc.array(fc.array(fc.constantFrom(...ids))));
        }),
        ([view, parts]) => {
          const result = checkCitations(
            view,
            parts.map((citations, index) => ({ path: `claims[${String(index)}]`, citations })),
          );
          expect(result.ok).toBe(true);
        },
      ),
    );
  });

  it('rejects any citation outside the view, the other seat’s private objects included', () => {
    fc.assert(
      fc.property(
        scenario,
        anyObjectId,
        fc.nat(),
        fc.boolean(),
        ({ ownA, ownB, shared }, stranger, pick, fromOtherSeat) => {
          const view = viewOf(stateOf(ownA, ownB, shared));
          const shown = new Set(
            [view.workItem, ...view.brief, ...view.lens].map((object) => object.objectId),
          );
          const outsider = fromOtherSeat && ownB.length > 0 ? ownB[pick % ownB.length] : stranger;
          fc.pre(outsider !== undefined && !shown.has(outsider));
          const inside = [...shown];
          const citations = [...inside.slice(0, pick % (inside.length + 1)), outsider];
          const result = checkCitations(view, [{ path: 'claims[0].citations', citations }]);
          expect(result.ok).toBe(false);
          if (!result.ok) expect(result.outside).toEqual([outsider]);
        },
      ),
    );
  });
});

describe('checkTargets', () => {
  it('tells a review that its view shows no claim of the other side to return no gaps, naming no path, and accepts no gaps', () => {
    const view = viewOf(stateOf([], [], []));
    expect(view.otherClaims).toEqual([]);
    fc.assert(
      fc.property(fc.array(fc.string(), { minLength: 1, maxLength: 20 }), (targets) => {
        expect(checkTargets(view, targets)).toEqual({ ok: false, reason: noTargetsReason });
      }),
    );
    expect(checkTargets(view, [])).toEqual({ ok: true });
  });
});
