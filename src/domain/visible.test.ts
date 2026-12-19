import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { claimChars, evidenceLimits, promptBudget } from './budget';
import { budgetPrompt } from './prompt';
import { crosses, crossing } from './sharing';
import type {
  Ask,
  BriefItem,
  BriefItemStatus,
  Claim,
  Collab,
  CollabState,
  EvidenceKind,
  EvidenceObject,
  Gap,
  Hold,
  ObjectId,
  Position,
  SeatId,
} from './types';
import { fitRevealed, visibleLimits, visibleSet } from './visible';
import type { VisibleStep, VisibleView } from './visible';

const collab: Collab = {
  id: 'c1',
  workItemKey: 'KAN-1',
  activeKey: 'KAN-1:A:B',
  kind: 'demo',
  replayed: false,
  scenarioId: null,
  assignee: null,
  initiatorSeat: 'A',
  phase: 'reviewing',
  version: 4,
  echo: false,
  revealedAt: '2026-12-05T10:00:00.000Z',
  closedAt: null,
  pageId: null,
  pageVersion: null,
  reopenDecisionId: null,
  reopenReason: null,
  createdAt: '2026-12-05T09:00:00.000Z',
};

const both = { A: true, B: true } as const;
const at = '2026-12-05T10:00:00.000Z';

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
  title: objectId,
  excerpt: '',
  sourceUrl: '',
  linkedToWorkItem: false,
  restricted: false,
  parentWorkItemKey: null,
  readers: both,
  fetchedAt: '2026-12-05T09:00:00.000Z',
  ...overrides,
});

const workItemRows = [
  row('A', 'jira:KAN-1', { kind: 'work_item', title: 'Settings sync', excerpt: 'Sync settings.' }),
  row('B', 'jira:KAN-1', { kind: 'work_item', title: 'Settings sync', excerpt: 'Sync settings.' }),
];

const seats: CollabState['seats'] = (['A', 'B'] as const).map((seat) => ({
  collabId: 'c1',
  seat,
  kind: 'persona',
  persona: seat === 'A' ? 'alex' : 'sam',
  accountId: null,
  displayName: seat === 'A' ? 'Alex' : 'Sam',
  domain: seat === 'A' ? 'product' : 'backend',
  cardStatus: 'present',
}));

const stateOf = (overrides: Partial<CollabState>): CollabState => ({
  collab,
  seats,
  evidence: workItemRows,
  briefItems: [],
  turns: [],
  positions: [],
  reviews: [],
  gaps: [],
  asks: [],
  holds: [],
  decisions: [],
  log: [],
  ...overrides,
});

const brief = (objectId: ObjectId, status: BriefItemStatus): BriefItem => ({
  collabId: 'c1',
  objectId,
  status,
});

const viewOf = (state: CollabState, step: VisibleStep): VisibleView => {
  const result = visibleSet(state, step);
  if (!result.ok) throw new Error(`expected a view, got ${result.reason}`);
  return result.view;
};

const idsOf = (view: VisibleView): readonly ObjectId[] => [
  view.workItem.objectId,
  ...view.brief.map((object) => object.objectId),
  ...view.lens.map((object) => object.objectId),
];

const objectIds: readonly ObjectId[] = [
  'jira:KAN-1',
  'jira:KAN-2',
  'jira-comment:11',
  'jira-comment:12',
  'confluence:21',
  'confluence:22',
  'confluence:23',
  'decision:31',
  'history:alex-1',
];

const evidenceRow = fc
  .record({
    seat: fc.constantFrom<SeatId>('A', 'B'),
    objectId: fc.constantFrom(...objectIds.slice(1)),
    kind: fc.constantFrom<EvidenceKind>('work_item', 'comment', 'page', 'card', 'memory'),
    linkedToWorkItem: fc.boolean(),
    restricted: fc.boolean(),
    readers: fc.record({ A: fc.boolean(), B: fc.boolean() }),
  })
  .map(({ seat, objectId, ...rest }) => row(seat, objectId, rest));

const briefRow = fc
  .record({
    objectId: fc.constantFrom(...objectIds),
    status: fc.constantFrom<BriefItemStatus>('proposed', 'removed', 'approved', 'withheld'),
  })
  .map(({ objectId, status }) => brief(objectId, status));

const claimOf = (seat: SeatId, index: number, citations: readonly ObjectId[]) => ({
  id: `${seat}:${String(index)}`,
  text: `claim ${String(index)}`,
  citations,
});

const positionRow = (seat: SeatId) =>
  fc.array(fc.subarray([...objectIds]), { maxLength: 3 }).map((citations): Position => ({
    collabId: 'c1',
    seat,
    stance: `stance ${seat}`,
    claims: citations.map((cited, index) => claimOf(seat, index, cited)),
    sealedAt: at,
    turnId: `c1:position:${seat}`,
  }));

const holdRow = fc
  .record({
    itemId: fc.constantFrom('A:0', 'A:1', 'A:2', 'B:0', 'B:1', 'B:2'),
    seat: fc.constantFrom<SeatId>('A', 'B'),
    status: fc.constantFrom<Hold['status']>('held', 'shared', 'declined', 'expired'),
  })
  .map(({ itemId, seat, status }): Hold => ({
    collabId: 'c1',
    itemKind: 'claim',
    itemId,
    seat,
    status,
    changedAt: at,
  }));

const steps = fc.constantFrom<VisibleStep>(
  { kind: 'position', seat: 'A' },
  { kind: 'position', seat: 'B' },
  { kind: 'review', seat: 'A' },
  { kind: 'review', seat: 'B' },
);

const anyState = fc
  .record({
    evidence: fc.array(evidenceRow, { maxLength: 24 }),
    briefItems: fc.array(briefRow, { maxLength: 12 }),
    positionA: positionRow('A'),
    positionB: positionRow('B'),
    holds: fc.array(holdRow, { maxLength: 4 }),
    initiatorSeat: fc.constantFrom<SeatId>('A', 'B'),
  })
  .map(({ evidence, briefItems, positionA, positionB, holds, initiatorSeat }) =>
    stateOf({
      collab: { ...collab, initiatorSeat },
      evidence: [...workItemRows, ...evidence],
      briefItems,
      positions: [positionA, positionB],
      holds,
    }),
  );

describe('visibleSet', () => {
  it("never lets a removed brief item into either seat's view, beyond the seat's own card and memory", () => {
    fc.assert(
      fc.property(anyState, steps, (state, step) => {
        const removed = state.briefItems
          .filter((item) => item.status === 'removed')
          .map((item) => item.objectId);
        const result = visibleSet(state, step);
        if (removed.includes('jira:KAN-1')) {
          expect(result).toEqual({ ok: false, reason: 'missing-work-item' });
          return;
        }
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const { view } = result;
        const personal = view.lens
          .filter((object) => object.kind === 'card' || object.kind === 'memory')
          .map((object) => object.objectId);
        for (const objectId of idsOf(view)) {
          if (!personal.includes(objectId)) expect(removed).not.toContain(objectId);
        }
      }),
    );
  });

  it("keeps each seat's own card and memory in its lens and every card or memory out of the brief, whatever the brief rows say", () => {
    fc.assert(
      fc.property(anyState, steps, (state, step) => {
        const result = visibleSet(state, step);
        if (!result.ok) return;
        const personal = (seat: SeatId | null) =>
          state.evidence
            .filter(
              (row) =>
                (seat === null || row.seat === seat) &&
                (row.kind === 'card' || row.kind === 'memory'),
            )
            .map((row) => row.objectId);
        const lensIds = result.view.lens.map((object) => object.objectId);
        for (const objectId of personal(step.seat)) expect(lensIds).toContain(objectId);
        for (const object of result.view.brief) {
          expect(personal(null)).not.toContain(object.objectId);
        }
      }),
    );
  });

  it("keeps the invitee's card and memory in the invitee's lens when the initiator holds the same objects as pages", () => {
    const evidence = [
      ...workItemRows,
      row('A', 'confluence:77', { linkedToWorkItem: true, title: 'Decision: settings sync' }),
      row('B', 'confluence:77', { kind: 'memory', title: 'Decision: settings sync' }),
      row('A', 'confluence:88', { title: 'Sam breakout card', excerpt: 'Mentions KAN-1.' }),
      row('B', 'confluence:88', { kind: 'card', title: 'Sam breakout card' }),
    ];
    for (const status of ['approved', 'removed'] as const) {
      const state = stateOf({
        evidence,
        briefItems: [brief('confluence:77', status), brief('confluence:88', status)],
      });
      const view = viewOf(state, { kind: 'position', seat: 'B' });
      expect(view.brief).toEqual([]);
      expect(view.lens.map((object) => [object.objectId, object.kind])).toEqual([
        ['confluence:88', 'card'],
        ['confluence:77', 'memory'],
      ]);
      expect(viewOf(state, { kind: 'position', seat: 'A' }).brief).toEqual([]);
    }
  });

  it('never shows the other side a claim, gap or question tied to a restricted comment, even with shared hold rows', () => {
    const position: Position = {
      collabId: 'c1',
      seat: 'A',
      stance: 'Hold the release',
      claims: [claimOf('A', 0, ['jira-comment:501']), claimOf('A', 1, ['jira:KAN-1'])],
      sealedAt: at,
      turnId: 'c1:position:A',
    };
    const gap: Gap = {
      id: 'c1:gap:A:0',
      collabId: 'c1',
      raisedBy: 'A',
      targetClaim: 'B:0',
      text: 'Ignores the logging risk.',
      citations: ['jira-comment:501'],
      severity: 'high',
      needsJudgement: true,
      status: 'open',
      dismissedReason: null,
    };
    const ask: Ask = {
      id: 'c1:ask:A:0',
      collabId: 'c1',
      fromSeat: 'A',
      toSeat: 'B',
      gapId: gap.id,
      question: 'Who owns the logging pipeline?',
      status: 'open',
      answer: null,
      citations: [],
    };
    const shared = (itemKind: Hold['itemKind'], itemId: string): Hold => ({
      collabId: 'c1',
      itemKind,
      itemId,
      seat: 'A',
      status: 'shared',
      changedAt: at,
    });
    const restricted = row('A', 'jira-comment:501', {
      kind: 'comment',
      restricted: true,
      parentWorkItemKey: 'KAN-1',
    });
    const state = stateOf({
      evidence: [...workItemRows, restricted],
      positions: [position],
      gaps: [gap],
      asks: [ask],
      holds: [shared('claim', 'A:0'), shared('gap', gap.id)],
    });
    expect(
      viewOf(state, { kind: 'review', seat: 'B' }).otherClaims.map((claim) => claim.id),
    ).toEqual(['A:1']);
    expect(visibleSet(state, { kind: 'answer', seat: 'B', askId: ask.id })).toEqual({
      ok: false,
      reason: 'question-withheld',
    });
  });

  it('carries only brief items both can read, from the initiator, approved, at most eight, and only the crossing claims of the other side', () => {
    fc.assert(
      fc.property(anyState, steps, (state, step) => {
        const result = visibleSet(state, step);
        if (!result.ok) return;
        const { view } = result;
        expect(view.brief.length).toBeLessThanOrEqual(evidenceLimits.briefItems);
        for (const object of view.brief) {
          expect(
            state.briefItems.some(
              (item) => item.objectId === object.objectId && item.status === 'approved',
            ),
          ).toBe(true);
          expect(object.kind).toMatch(/^(work_item|comment|page)$/);
          expect(
            crossing(state, { author: 'A', text: '', citations: [object.objectId] }).outcome,
          ).toBe('share');
        }
        for (const object of view.lens) {
          expect(
            state.evidence.some(
              (candidate) => candidate.seat === step.seat && candidate.objectId === object.objectId,
            ),
          ).toBe(true);
        }
        const other: SeatId = step.seat === 'A' ? 'B' : 'A';
        if (step.kind === 'position') expect(view.otherClaims).toEqual([]);
        for (const claim of view.otherClaims) {
          const decision = crossing(state, { author: other, ...claim });
          const key = {
            collabId: 'c1',
            itemKind: 'claim',
            itemId: claim.id,
            owner: other,
          } as const;
          expect(crosses(decision, state.holds, key)).toBe(true);
        }
      }),
    );
  });

  it('orders the lens card first, then memory as stored, then the rest best first, without the work item or brief', () => {
    const state = stateOf({
      evidence: [
        ...workItemRows,
        row('A', 'confluence:30', { title: 'Unrelated page with sync' }),
        row('A', 'history:alex-2', { kind: 'memory', title: 'Newest decision' }),
        row('A', 'jira-comment:40', { kind: 'comment', excerpt: 'Waiting on KAN-1.' }),
        row('A', 'confluence:2001', { kind: 'card', excerpt: 'c'.repeat(2_000) }),
        row('A', 'history:alex-1', { kind: 'memory', title: 'Older decision' }),
        row('A', 'jira:KAN-7', { kind: 'work_item', linkedToWorkItem: true }),
        row('A', 'confluence:50', { linkedToWorkItem: true, excerpt: 'p'.repeat(700) }),
        row('B', 'confluence:60', { kind: 'card' }),
      ],
      briefItems: [brief('confluence:50', 'approved'), brief('jira:KAN-7', 'withheld')],
    });
    const view = viewOf(state, { kind: 'position', seat: 'A' });
    expect(view.lens.map((object) => object.objectId)).toEqual([
      'confluence:2001',
      'history:alex-2',
      'history:alex-1',
      'jira:KAN-7',
      'jira-comment:40',
      'confluence:30',
    ]);
    expect(view.lens[0]?.excerpt).toHaveLength(
      promptBudget.card * promptBudget.charsPerToken - 2 * 'confluence:2001'.length,
    );
    expect(view.brief.map((object) => object.objectId)).toEqual(['confluence:50']);
    expect(view.brief[0]?.excerpt).toHaveLength(evidenceLimits.briefExcerptChars);
    expect(viewOf(state, { kind: 'position', seat: 'B' }).lens.map((o) => o.objectId)).toEqual([
      'confluence:60',
    ]);
  });

  it('cuts a card stored at its full length so that budgetPrompt counts it within the card cap', () => {
    for (const title of ['Card', 't'.repeat(visibleLimits.titleChars + 50)]) {
      const state = stateOf({
        evidence: [
          ...workItemRows,
          row('A', 'confluence:2001', {
            kind: 'card',
            title,
            excerpt: 'c'.repeat(evidenceLimits.cardChars),
          }),
        ],
      });
      const view = viewOf(state, { kind: 'position', seat: 'A' });
      const budgeted = budgetPrompt(view, {
        rules: 'Answer.',
        tool: { name: 'answer', description: '', parameters: {} },
      });
      expect(budgeted.lens.map((object) => object.kind)).toEqual(['card']);
      expect(budgeted.tokens.card).toBe(promptBudget.card);
    }
  });

  it('drops a removed item from the lens of the seat that did not propose it', () => {
    const state = stateOf({
      evidence: [...workItemRows, row('A', 'confluence:9'), row('B', 'confluence:9')],
      briefItems: [brief('confluence:9', 'approved'), brief('confluence:9', 'removed')],
    });
    for (const seat of ['A', 'B'] as const) {
      expect(idsOf(viewOf(state, { kind: 'position', seat }))).toEqual(['jira:KAN-1']);
    }
  });

  it('carries at most eight brief items, however many are approved', () => {
    const ids = Array.from({ length: 10 }, (_, at): ObjectId => `confluence:${String(at + 100)}`);
    const state = stateOf({
      evidence: [...workItemRows, ...ids.map((id) => row('A', id, { linkedToWorkItem: true }))],
      briefItems: ids.map((id) => brief(id, 'approved')),
    });
    expect(viewOf(state, { kind: 'position', seat: 'B' }).brief).toHaveLength(
      evidenceLimits.briefItems,
    );
  });

  it('cuts a full brief of long objects so that budgetPrompt counts it within the brief cap', () => {
    const long = { title: 't'.repeat(visibleLimits.titleChars + 50), excerpt: 'e'.repeat(1_000) };
    const ids = Array.from(
      { length: evidenceLimits.briefItems },
      (_, at): ObjectId => `jira-comment:${String(100_000 + at)}`,
    );
    const state = stateOf({
      evidence: [
        row('A', 'jira:KAN-1', { kind: 'work_item', ...long }),
        row('B', 'jira:KAN-1', { kind: 'work_item', ...long }),
        ...ids.map((id) => row('A', id, { kind: 'comment', linkedToWorkItem: true, ...long })),
      ],
      briefItems: ids.map((id) => brief(id, 'approved')),
    });
    for (const seat of ['A', 'B'] as const) {
      const view = viewOf(state, { kind: 'position', seat });
      expect(view.brief).toHaveLength(evidenceLimits.briefItems);
      const budgeted = budgetPrompt(view, {
        rules: 'Answer.',
        tool: { name: 'answer', description: '', parameters: {} },
      });
      expect(budgeted.tokens.brief).toBeLessThanOrEqual(promptBudget.brief);
      expect(view.brief[0]?.excerpt.length).toBeGreaterThan(100);
    }
  });

  it('refuses an unknown seat, an unreadable or removed work item, and a review before the reveal', () => {
    const state = stateOf({});
    expect(visibleSet(state, { kind: 'position', seat: 'C' as SeatId })).toEqual({
      ok: false,
      reason: 'unknown-seat',
    });
    expect(
      visibleSet(stateOf({ evidence: [workItemRows[0] as EvidenceObject] }), {
        kind: 'position',
        seat: 'B',
      }),
    ).toEqual({ ok: true, view: expect.anything() as unknown });
    expect(
      visibleSet(
        stateOf({
          evidence: [{ ...(workItemRows[0] as EvidenceObject), readers: { A: true, B: false } }],
        }),
        { kind: 'position', seat: 'B' },
      ),
    ).toEqual({ ok: false, reason: 'missing-work-item' });
    expect(
      visibleSet(stateOf({ briefItems: [brief('jira:KAN-1', 'removed')] }), {
        kind: 'position',
        seat: 'A',
      }),
    ).toEqual({ ok: false, reason: 'missing-work-item' });
    expect(
      visibleSet(stateOf({ collab: { ...collab, revealedAt: null } }), {
        kind: 'review',
        seat: 'A',
      }),
    ).toEqual({ ok: false, reason: 'not-revealed' });
  });

  it('shows the other side a held claim only once its hold row is shared, and never in a position turn', () => {
    const position: Position = {
      collabId: 'c1',
      seat: 'A',
      stance: 'Ship behind a flag',
      claims: [claimOf('A', 0, ['jira:KAN-1']), claimOf('A', 1, ['confluence:5'])],
      sealedAt: at,
      turnId: 'c1:position:A',
    };
    const evidence = [
      ...workItemRows,
      row('A', 'confluence:5', { readers: { A: true, B: false } }),
    ];
    const hold = (status: Hold['status']): Hold => ({
      collabId: 'c1',
      itemKind: 'claim',
      itemId: 'A:1',
      seat: 'A',
      status,
      changedAt: at,
    });
    const claimsFor = (holds: readonly Hold[]) =>
      viewOf(stateOf({ evidence, positions: [position], holds }), {
        kind: 'review',
        seat: 'B',
      }).otherClaims.map((claim) => claim.id);
    expect(claimsFor([])).toEqual(['A:0']);
    expect(claimsFor([hold('held')])).toEqual(['A:0']);
    expect(claimsFor([hold('shared')])).toEqual(['A:0', 'A:1']);
    const repeated: Position = {
      ...position,
      claims: [
        claimOf('A', 1, ['jira:KAN-1']),
        claimOf('A', 1, ['confluence:5']),
        claimOf('A', 2, ['confluence:5']),
      ],
    };
    const repeatedFor = (holds: readonly Hold[]) =>
      viewOf(stateOf({ evidence, positions: [repeated], holds }), {
        kind: 'review',
        seat: 'B',
      }).otherClaims.map((claim) => claim.citations);
    expect(repeatedFor([hold('shared')])).toEqual([['jira:KAN-1']]);
    expect(
      viewOf(stateOf({ evidence, positions: [repeated], holds: [] }), { kind: 'review', seat: 'B' })
        .otherClaims,
    ).toHaveLength(1);
    expect(
      viewOf(stateOf({ evidence, positions: [position], holds: [hold('shared')] }), {
        kind: 'position',
        seat: 'B',
      }).otherClaims,
    ).toEqual([]);
  });

  it("gives an answer turn the question only when the ask is the seat's and it and its gap cross", () => {
    const card = row('A', 'confluence:2001', {
      kind: 'card',
      readers: { A: true, B: false },
      excerpt: 'Priority: retention over new features this quarter.',
    });
    const gap: Gap = {
      id: 'c1:gap:A:0',
      collabId: 'c1',
      raisedBy: 'A',
      targetClaim: 'B:0',
      text: 'No rollback plan.',
      citations: ['jira:KAN-1'],
      severity: 'high',
      needsJudgement: true,
      status: 'open',
      dismissedReason: null,
    };
    const ask = (question: string, overrides: Partial<Ask> = {}): Ask => ({
      id: 'c1:ask:A:0',
      collabId: 'c1',
      fromSeat: 'A',
      toSeat: 'B',
      gapId: gap.id,
      question,
      status: 'open',
      answer: null,
      citations: [],
      ...overrides,
    });
    const step = { kind: 'answer', seat: 'B', askId: 'c1:ask:A:0' } as const;
    const answerView = (asked: Ask, gaps: readonly Gap[] = [gap]) =>
      visibleSet(stateOf({ evidence: [...workItemRows, card], asks: [asked], gaps }), step);

    expect(answerView(ask('How do we roll back?'))).toMatchObject({
      ok: true,
      view: { question: { askId: 'c1:ask:A:0', text: 'How do we roll back?' }, otherClaims: [] },
    });
    const withheld = { ok: false, reason: 'question-withheld' };
    expect(answerView(ask('Is retention over new features the priority?'))).toEqual(withheld);
    expect(answerView(ask('How do we roll back?', { toSeat: 'A' }))).toEqual(withheld);
    expect(answerView(ask('How do we roll back?', { fromSeat: 'B' }))).toEqual(withheld);
    expect(answerView(ask('How do we roll back?', { status: 'withheld' }))).toEqual(withheld);
    expect(answerView(ask('How do we roll back?'), [])).toEqual(withheld);
    expect(
      answerView(ask('How do we roll back?'), [{ ...gap, citations: ['confluence:2001'] }]),
    ).toEqual(withheld);
  });

  it('runs the review in devil’s-advocate mode on an echo, and every other turn in normal mode', () => {
    const state = stateOf({ collab: { ...collab, echo: true } });
    expect(viewOf(state, { kind: 'review', seat: 'A' }).mode).toBe('devils-advocate');
    expect(viewOf(state, { kind: 'position', seat: 'A' }).mode).toBe('normal');
    expect(Object.isFrozen(viewOf(state, { kind: 'position', seat: 'A' }).lens)).toBe(true);
  });
});

describe('fitRevealed', () => {
  const claimArb = () =>
    fc
      .tuple(
        fc.string({ maxLength: 900 }),
        fc.array(fc.integer({ min: 1, max: 99_999 }), { maxLength: 6 }),
      )
      .map(([text, ids]) => ({
        text,
        citations: ids.map((n): ObjectId => `confluence:${String(n)}`),
      }));
  const claimsArb = (seat: SeatId) =>
    fc
      .array(claimArb(), { maxLength: 30 })
      .map((claims) =>
        claims.map((claim, index) => ({ ...claim, id: `${seat}:${String(index)}` })),
      );

  const isCutOf = (kept: Claim, whole: Claim | undefined): boolean =>
    whole !== undefined &&
    kept.id === whole.id &&
    whole.text.startsWith(kept.text) &&
    kept.citations.every((objectId, at) => whole.citations[at] === objectId);

  it('keeps the revealed material within its cap, whole claims in order and only the last one cut', () => {
    fc.assert(
      fc.property(
        fc.option(fc.record({ stance: fc.string({ maxLength: 4_000 }), claims: claimsArb('A') })),
        claimsArb('B'),
        fc.option(
          fc.record({ askId: fc.constant('c1:ask:B:0'), text: fc.string({ maxLength: 4_000 }) }),
        ),
        (own, other, question) => {
          const fitted = fitRevealed(own, other, question);
          const chars =
            (fitted.question === null
              ? 0
              : fitted.question.askId.length + fitted.question.text.length) +
            (fitted.ownPosition === null
              ? 0
              : fitted.ownPosition.stance.length +
                fitted.ownPosition.claims.reduce((sum, claim) => sum + claimChars(claim), 0)) +
            fitted.otherClaims.reduce((sum, claim) => sum + claimChars(claim), 0);
          expect(chars).toBeLessThanOrEqual(promptBudget.revealed * promptBudget.charsPerToken);
          const pairs: [readonly Claim[], readonly Claim[]][] = [
            [fitted.otherClaims, other],
            [fitted.ownPosition?.claims ?? [], own?.claims ?? []],
          ];
          for (const [kept, whole] of pairs) {
            kept.forEach((claim, at) => {
              expect(isCutOf(claim, whole[at])).toBe(true);
              if (at < kept.length - 1) expect(claim).toEqual(whole[at]);
            });
          }
          if (own !== null)
            expect(own.stance.startsWith(fitted.ownPosition?.stance ?? '')).toBe(true);
          if (question !== null)
            expect(question.text.startsWith(fitted.question?.text ?? '')).toBe(true);
        },
      ),
    );
  });

  it('leaves revealed material that fits whole', () => {
    const own: { stance: string; claims: readonly Claim[] } = {
      stance: 'Ship it behind a flag',
      claims: [{ id: 'A:0', text: 'Each step has a flag', citations: ['confluence:100'] }],
    };
    const other: readonly Claim[] = [
      { id: 'B:0', text: 'Nobody ran the load test', citations: ['confluence:200'] },
    ];
    expect(fitRevealed(own, other, null)).toEqual({
      ownPosition: own,
      otherClaims: other,
      question: null,
    });
  });
});
