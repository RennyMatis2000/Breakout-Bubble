import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { claimChars, evidenceLimits, noOtherClaims, promptBudget } from './budget';
import type { PromptProtocol } from './prompt';
import { budgetPrompt } from './prompt';
import { modelTools } from './schemas';
import type {
  Ask,
  Claim,
  Collab,
  CollabState,
  EvidenceKind,
  EvidenceObject,
  ObjectId,
  Position,
  Readers,
  SeatId,
} from './types';
import { visibleSet } from './visible';
import type { VisibleObject, VisibleStep, VisibleView } from './visible';

const cap = (tokens: number): number => tokens * promptBudget.charsPerToken;
const charsOf = (object: VisibleObject): number =>
  object.objectId.length + object.title.length + object.excerpt.length;
const total = (objects: readonly VisibleObject[]): number =>
  objects.reduce((sum, object) => sum + charsOf(object), 0);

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

const both: Readers = { A: true, B: true };

const row = (
  seat: SeatId,
  objectId: ObjectId,
  kind: EvidenceKind,
  title: string,
  excerpt: string,
  readers: Readers = both,
): EvidenceObject => ({
  collabId: 'c1',
  seat,
  objectId,
  seedKey: null,
  kind,
  title,
  excerpt,
  sourceUrl: '',
  linkedToWorkItem: false,
  restricted: false,
  parentWorkItemKey: null,
  readers,
  fetchedAt: '2026-12-05T09:00:00.000Z',
});

const ownRow = (kind: EvidenceKind, at: number, excerptChars: number): EvidenceObject =>
  row(
    'A',
    `confluence:${kind}-${String(at)}`,
    kind,
    `${kind} ${String(at)}`,
    'x'.repeat(excerptChars),
    { A: true, B: kind === 'page' },
  );

const workItemRows = (excerpt: string): readonly EvidenceObject[] =>
  (['A', 'B'] as const).map((seat) =>
    row(seat, 'jira:KAN-1', 'work_item', 'Settings sync', excerpt),
  );

const positionOf = (seat: SeatId, stance: string, claims: readonly Claim[]): Position => ({
  collabId: 'c1',
  seat,
  stance,
  claims,
  sealedAt: '2026-12-05T09:30:00.000Z',
  turnId: `c1:position:${seat}`,
});

const askOf = (question: string): Ask => ({
  id: 'c1:ask:B:0',
  collabId: 'c1',
  fromSeat: 'B',
  toSeat: 'A',
  gapId: null,
  question,
  status: 'open',
  answer: null,
  citations: [],
});

const stateOf = (overrides: Partial<CollabState>): CollabState => ({
  collab,
  seats: (['A', 'B'] as const).map((seat) => ({
    collabId: 'c1',
    seat,
    kind: 'persona',
    persona: seat === 'A' ? 'alex' : 'sam',
    accountId: null,
    displayName: seat === 'A' ? 'Alex' : 'Sam',
    domain: seat === 'A' ? 'product' : 'backend',
    cardStatus: 'present',
  })),
  evidence: workItemRows(''),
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

const viewOf = (state: CollabState, step: VisibleStep): VisibleView => {
  const result = visibleSet(state, step);
  if (!result.ok) throw new Error(`expected a view, got ${result.reason}`);
  return result.view;
};

const claims = fc.array(
  fc.record({
    id: fc.constantFrom('A1', 'A2', 'B1'),
    text: fc.string({ maxLength: 400 }),
    citations: fc.constant<ObjectId[]>(['jira:KAN-1']),
  }),
  { maxLength: 3 },
);

const sizes = (maxLength: number, maxExcerpt: number) =>
  fc.array(fc.nat({ max: maxExcerpt }), { maxLength });

interface Case {
  readonly view: VisibleView;
  readonly protocol: PromptProtocol;
}

const cases: fc.Arbitrary<Case> = fc
  .record({
    rules: fc.nat({ max: 12_000 }),
    brief: sizes(evidenceLimits.briefItems, evidenceLimits.briefExcerptChars),
    card: sizes(1, evidenceLimits.cardChars + 300),
    memory: sizes(5, 700),
    ranked: sizes(12, evidenceLimits.lensExcerptChars),
    ownPosition: fc.option(fc.record({ stance: fc.string({ maxLength: 200 }), claims }), {
      nil: null,
    }),
    turn: fc.oneof(
      fc.record({ kind: fc.constant('position' as const) }),
      fc.record({ kind: fc.constant('review' as const), otherClaims: claims }),
      fc.record({ kind: fc.constant('answer' as const), question: fc.string({ maxLength: 300 }) }),
    ),
  })
  .map((input): Case => {
    const brief = input.brief.map((size, at) => ownRow('page', at, size));
    const state = stateOf({
      evidence: [
        ...workItemRows('x'.repeat(evidenceLimits.briefExcerptChars)),
        ...brief,
        ...input.card.map((size, at) => ownRow('card', at, size)),
        ...input.memory.map((size, at) => ownRow('memory', at, size)),
        ...input.ranked.map((size, at) => ownRow('comment', at, size)),
      ],
      briefItems: brief.map((object) => ({
        collabId: 'c1',
        objectId: object.objectId,
        status: 'approved',
      })),
      positions: [
        ...(input.ownPosition === null
          ? []
          : [positionOf('A', input.ownPosition.stance, input.ownPosition.claims)]),
        ...(input.turn.kind === 'review' ? [positionOf('B', 'no', input.turn.otherClaims)] : []),
      ],
      asks: input.turn.kind === 'answer' ? [askOf(input.turn.question)] : [],
    });
    const step: VisibleStep =
      input.turn.kind === 'answer'
        ? { kind: 'answer', seat: 'A', askId: 'c1:ask:B:0' }
        : { kind: input.turn.kind, seat: 'A' };
    return {
      view: viewOf(state, step),
      protocol: { rules: 'r'.repeat(input.rules), tool: modelTools.position },
    };
  });

const fixedChars = ({ view, protocol }: Case): number =>
  protocol.rules.length +
  protocol.tool.name.length +
  protocol.tool.description.length +
  JSON.stringify(protocol.tool.parameters).length +
  charsOf(view.workItem) +
  total(view.brief) +
  (view.ownPosition === null
    ? 0
    : view.ownPosition.stance.length +
      view.ownPosition.claims.reduce((sum, claim) => sum + claimChars(claim), 0)) +
  view.otherClaims.reduce((sum, claim) => sum + claimChars(claim), 0) +
  (view.kind === 'review' && view.otherClaims.length === 0 ? noOtherClaims.length : 0) +
  (view.question === null ? 0 : view.question.askId.length + view.question.text.length);

const ofKind = (lens: readonly VisibleObject[], ...kinds: EvidenceKind[]) =>
  lens.filter((object) => kinds.includes(object.kind));

const lineOf = (object: VisibleObject): string =>
  `${object.objectId} (${object.kind}) ${object.title}${object.excerpt === '' ? '' : `: ${object.excerpt}`}`;

describe('budgetPrompt', () => {
  it('fits the prompt whenever the parts it never trims fit by themselves', () => {
    fc.assert(
      fc.property(cases, (input) => {
        const result = budgetPrompt(input.view, input.protocol);
        const cards = ofKind(input.view.lens, 'card');
        const trimmable =
          total(cards) <= cap(promptBudget.ownLens) &&
          fixedChars(input) + total(cards) <= cap(promptBudget.prompt);
        expect(result.fits).toBe(trimmable);
        if (!result.fits) return;
        const memory = ofKind(result.lens, 'memory');
        expect(memory.length).toBeLessThanOrEqual(evidenceLimits.memoryItems);
        expect(total(memory)).toBeLessThanOrEqual(cap(promptBudget.memory));
        expect(total(result.lens)).toBeLessThanOrEqual(cap(promptBudget.ownLens));
        expect(fixedChars(input) + total(result.lens)).toBeLessThanOrEqual(
          cap(promptBudget.prompt),
        );
        expect(result.tokens.prompt).toBeLessThanOrEqual(promptBudget.prompt);
      }),
    );
  });

  it('keeps the card and every kept object whole, in the order of the lens', () => {
    fc.assert(
      fc.property(cases, ({ view, protocol }) => {
        const result = budgetPrompt(view, protocol);
        const keptIds = new Set(result.lens.map((object) => object.objectId));
        expect(result.lens).toEqual(view.lens.filter((object) => keptIds.has(object.objectId)));
        result.lens.forEach((object) => expect(view.lens).toContain(object));
        expect(ofKind(result.lens, 'card')).toEqual(ofKind(view.lens, 'card'));
        expect(result.dropped.map((drop) => drop.objectId).sort()).toEqual(
          view.lens
            .filter((object) => !keptIds.has(object.objectId))
            .map((object) => object.objectId)
            .sort(),
        );
      }),
    );
  });

  it('drops the lowest-ranked objects first, then the oldest memory, unless memory exceeds its own share', () => {
    fc.assert(
      fc.property(cases, ({ view, protocol }) => {
        const result = budgetPrompt(view, protocol);
        const ranked = ofKind(view.lens, 'work_item', 'comment', 'page');
        const memory = ofKind(view.lens, 'memory');
        const droppedOf = (part: 'ranked' | 'memory') =>
          result.dropped.filter((drop) => drop.part === part).map((drop) => drop.objectId);
        expect(droppedOf('ranked')).toEqual(
          ranked
            .slice(ranked.length - droppedOf('ranked').length)
            .map((object) => object.objectId)
            .reverse(),
        );
        expect(droppedOf('memory')).toEqual(
          memory
            .slice(memory.length - droppedOf('memory').length)
            .map((object) => object.objectId)
            .reverse(),
        );
        const keptMemory = ofKind(result.lens, 'memory');
        const keptRanked = ofKind(result.lens, 'work_item', 'comment', 'page');
        const next = memory[keptMemory.length];
        if (keptRanked.length > 0 && next !== undefined) {
          expect(
            keptMemory.length + 1 > evidenceLimits.memoryItems ||
              total([...keptMemory, next]) > cap(promptBudget.memory),
          ).toBe(true);
        }
      }),
    );
  });

  it('drops nothing from a prompt that already fits', () => {
    fc.assert(
      fc.property(cases, (input) => {
        const memory = ofKind(input.view.lens, 'memory');
        fc.pre(
          memory.length <= evidenceLimits.memoryItems &&
            total(memory) <= cap(promptBudget.memory) &&
            total(input.view.lens) <= cap(promptBudget.ownLens) &&
            fixedChars(input) + total(input.view.lens) <= cap(promptBudget.prompt),
        );
        expect(budgetPrompt(input.view, input.protocol)).toMatchObject({
          lens: input.view.lens,
          dropped: [],
          fits: true,
        });
      }),
    );
  });

  it('renders every kept object of the view and no dropped one, under the protocol rules', () => {
    fc.assert(
      fc.property(cases, ({ view, protocol }) => {
        const { prompt, lens, dropped } = budgetPrompt(view, protocol);
        expect(prompt.system).toBe(protocol.rules);
        for (const object of [view.workItem, ...view.brief, ...lens]) {
          expect(prompt.user).toContain(lineOf(object));
        }
        for (const drop of dropped) expect(prompt.user).not.toContain(`${drop.objectId} (`);
      }),
    );
  });

  it('reports each part in tokens and every object it dropped, in order', () => {
    const view = viewOf(
      stateOf({
        evidence: [
          ...workItemRows('x'.repeat(300)),
          ownRow('card', 0, 1_200),
          ...[0, 1, 2].map((at) => ownRow('memory', at, 380)),
          ...[0, 1, 2, 3, 4, 5, 6, 7].map((at) => ownRow('page', at, 600)),
        ],
      }),
      { kind: 'position', seat: 'A' },
    );
    const cards = ofKind(view.lens, 'card');
    const memory = ofKind(view.lens, 'memory');
    const ranked = ofKind(view.lens, 'page');
    expect([cards.length, memory.length, ranked.length]).toEqual([1, 3, 8]);
    const result = budgetPrompt(view, { rules: 'r'.repeat(1_000), tool: modelTools.position });
    expect(result.dropped).toEqual([
      { objectId: 'confluence:memory-2', part: 'memory' },
      ...ranked
        .slice(5)
        .reverse()
        .map((object) => ({ objectId: object.objectId, part: 'ranked' })),
    ]);
    expect(result.lens).toEqual([...cards, ...memory.slice(0, 2), ...ranked.slice(0, 5)]);
    expect(result.fits).toBe(true);
    expect(result.tokens.card).toBe(Math.ceil(total(cards) / promptBudget.charsPerToken));
    expect(result.tokens.ownLens).toBeLessThanOrEqual(promptBudget.ownLens);
  });

  it('renders the view in sections, each id as a reply cites it, and nothing the other seat holds alone', () => {
    const view = viewOf(
      stateOf({
        evidence: [
          ...workItemRows('Sync settings.'),
          row('A', 'confluence:21', 'page', 'Sync design', 'Use one store.'),
          row('A', 'confluence:card-a', 'card', 'Alex card', 'Product lead.', {
            A: true,
            B: false,
          }),
          row('A', 'jira-comment:11', 'comment', 'Load test', '', { A: true, B: false }),
          row('B', 'confluence:91', 'page', 'B-PRIVATE plan', 'B-PRIVATE text', {
            A: false,
            B: true,
          }),
        ],
        briefItems: [{ collabId: 'c1', objectId: 'confluence:21', status: 'approved' }],
        positions: [
          positionOf('A', 'Ship it.', [
            { id: 'A1', text: 'The design is ready.', citations: ['confluence:21'] },
          ]),
          positionOf('B', 'Wait.', [{ id: 'B1', text: 'Load is untested.', citations: [] }]),
        ],
      }),
      { kind: 'review', seat: 'A' },
    );
    const { prompt } = budgetPrompt(view, { rules: 'RULES', tool: modelTools.review });
    expect(prompt).toEqual({
      system: 'RULES',
      user: [
        'Work item:\njira:KAN-1 (work_item) Settings sync: Sync settings.',
        'Brief:\nconfluence:21 (page) Sync design: Use one store.',
        'Your lens:\nconfluence:card-a (card) Alex card: Product lead.\njira-comment:11 (comment) Load test',
        'Your sealed position: Ship it.\n- A1: The design is ready. [confluence:21]',
        "The other side's claims:\n- B1: Load is untested.",
      ].join('\n\n'),
    });
    expect(prompt.user).not.toContain('B-PRIVATE');
  });

  it('tells a review whose other side has no claim shown that there is nothing to target, and keeps the held claim out', () => {
    const state = stateOf({
      evidence: [
        ...workItemRows('Sync settings.'),
        row('B', 'confluence:91', 'page', 'B-PRIVATE plan', 'B-PRIVATE text', {
          A: false,
          B: true,
        }),
      ],
      positions: [
        positionOf('A', 'Ship it.', [
          { id: 'A:0', text: 'Users asked.', citations: ['jira:KAN-1'] },
        ]),
        positionOf('B', 'Wait.', [
          { id: 'B:0', text: 'The plan says wait.', citations: ['confluence:91'] },
        ]),
      ],
    });
    const review = viewOf(state, { kind: 'review', seat: 'A' });
    expect(review.otherClaims).toEqual([]);
    const { prompt, tokens } = budgetPrompt(review, { rules: 'RULES', tool: modelTools.review });
    expect(prompt.user.split('\n\n').at(-1)).toBe(`The other side's claims:\n${noOtherClaims}`);
    expect(prompt.user).not.toContain('B:0');
    expect(prompt.user).not.toContain('The plan says wait.');
    expect(tokens.revealed).toBe(
      Math.ceil(
        ('Ship it.'.length +
          claimChars({ id: 'A:0', text: 'Users asked.', citations: ['jira:KAN-1'] }) +
          noOtherClaims.length) /
          promptBudget.charsPerToken,
      ),
    );
    const position = viewOf(state, { kind: 'position', seat: 'A' });
    expect(
      budgetPrompt(position, { rules: 'RULES', tool: modelTools.position }).prompt.user,
    ).not.toContain("The other side's claims:");
  });

  it('renders the question of an answer turn', () => {
    const view = viewOf(stateOf({ asks: [askOf('Is it load tested?')] }), {
      kind: 'answer',
      seat: 'A',
      askId: 'c1:ask:B:0',
    });
    expect(budgetPrompt(view, { rules: 'RULES', tool: modelTools.answer }).prompt.user).toBe(
      'Work item:\njira:KAN-1 (work_item) Settings sync\n\nQuestion: Is it load tested?',
    );
  });
});
