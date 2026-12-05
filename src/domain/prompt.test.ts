import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { evidenceLimits, promptBudget } from './budget';
import type { PromptParts } from './prompt';
import { budgetParts } from './prompt';
import { modelTools } from './schemas';
import type { Claim, EvidenceKind, ObjectId } from './types';
import type { VisibleObject } from './visible';

const cap = (tokens: number): number => tokens * promptBudget.charsPerToken;
const charsOf = (object: VisibleObject): number =>
  object.objectId.length + object.title.length + object.excerpt.length;
const total = (objects: readonly VisibleObject[]): number =>
  objects.reduce((sum, object) => sum + charsOf(object), 0);

const objectOf = (kind: EvidenceKind, at: number, excerptChars: number): VisibleObject => ({
  objectId: `confluence:${kind}-${String(at)}` as ObjectId,
  kind,
  title: `${kind} ${String(at)}`,
  excerpt: 'x'.repeat(excerptChars),
});

const objects = (kind: EvidenceKind, maxLength: number, maxExcerpt: number) =>
  fc
    .array(fc.nat({ max: maxExcerpt }), { maxLength })
    .map((sizes) => sizes.map((size, at) => objectOf(kind, at, size)));

const claims = fc.array(
  fc.record({
    id: fc.constantFrom('A1', 'A2', 'B1'),
    text: fc.string({ maxLength: 400 }),
    citations: fc.constant<ObjectId[]>(['jira:KAN-1']),
  }),
  { maxLength: 3 },
);

const parts = fc
  .record({
    rules: fc.nat({ max: 12_000 }),
    brief: objects('page', evidenceLimits.briefItems, evidenceLimits.briefExcerptChars),
    card: objects('card', 1, evidenceLimits.cardChars + 300),
    memory: objects('memory', 5, 700),
    ranked: objects('comment', 12, evidenceLimits.lensExcerptChars),
    ownPosition: fc.option(fc.record({ stance: fc.string({ maxLength: 200 }), claims }), {
      nil: null,
    }),
    otherClaims: claims,
    question: fc.option(
      fc.record({ askId: fc.constant('c1:ask:A:0'), text: fc.string({ maxLength: 300 }) }),
      { nil: null },
    ),
  })
  .map((input): PromptParts => ({
    protocol: { rules: 'r'.repeat(input.rules), tool: modelTools.position },
    workItem: objectOf('work_item', 0, 300),
    brief: input.brief,
    lens: [...input.card, ...input.memory, ...input.ranked],
    ownPosition: input.ownPosition,
    otherClaims: input.otherClaims,
    question: input.question,
  }));

const claimChars = (claim: Claim): number =>
  claim.id.length + claim.text.length + claim.citations.join('').length;

const fixedChars = (input: PromptParts): number =>
  input.protocol.rules.length +
  input.protocol.tool.name.length +
  input.protocol.tool.description.length +
  JSON.stringify(input.protocol.tool.parameters).length +
  charsOf(input.workItem) +
  total(input.brief) +
  (input.ownPosition === null
    ? 0
    : input.ownPosition.stance.length +
      input.ownPosition.claims.reduce((sum, claim) => sum + claimChars(claim), 0)) +
  input.otherClaims.reduce((sum, claim) => sum + claimChars(claim), 0) +
  (input.question === null ? 0 : input.question.askId.length + input.question.text.length);

const ofKind = (lens: readonly VisibleObject[], ...kinds: EvidenceKind[]) =>
  lens.filter((object) => kinds.includes(object.kind));

describe('budgetPrompt', () => {
  it('fits the prompt whenever the parts it never trims fit by themselves', () => {
    fc.assert(
      fc.property(parts, (input) => {
        const result = budgetParts(input);
        const cards = ofKind(input.lens, 'card');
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
      fc.property(parts, (input) => {
        const result = budgetParts(input);
        const keptIds = new Set(result.lens.map((object) => object.objectId));
        expect(result.lens).toEqual(input.lens.filter((object) => keptIds.has(object.objectId)));
        result.lens.forEach((object) => expect(input.lens).toContain(object));
        expect(ofKind(result.lens, 'card')).toEqual(ofKind(input.lens, 'card'));
        expect(result.dropped.map((drop) => drop.objectId).sort()).toEqual(
          input.lens
            .filter((object) => !keptIds.has(object.objectId))
            .map((object) => object.objectId)
            .sort(),
        );
      }),
    );
  });

  it('drops the lowest-ranked objects first, then the oldest memory, unless memory exceeds its own share', () => {
    fc.assert(
      fc.property(parts, (input) => {
        const result = budgetParts(input);
        const ranked = ofKind(input.lens, 'work_item', 'comment', 'page');
        const memory = ofKind(input.lens, 'memory');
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
      fc.property(parts, (input) => {
        const memory = ofKind(input.lens, 'memory');
        fc.pre(
          memory.length <= evidenceLimits.memoryItems &&
            total(memory) <= cap(promptBudget.memory) &&
            total(input.lens) <= cap(promptBudget.ownLens) &&
            fixedChars(input) + total(input.lens) <= cap(promptBudget.prompt),
        );
        expect(budgetParts(input)).toMatchObject({ lens: input.lens, dropped: [], fits: true });
      }),
    );
  });

  it('reports each part in tokens and every object it dropped, in order', () => {
    const card = objectOf('card', 0, 1_200);
    const memory = [0, 1, 2].map((at) => objectOf('memory', at, 380));
    const ranked = [0, 1, 2, 3, 4, 5, 6, 7].map((at) => objectOf('page', at, 600));
    const result = budgetParts({
      protocol: { rules: 'r'.repeat(1_000), tool: modelTools.position },
      workItem: objectOf('work_item', 0, 300),
      brief: [],
      lens: [card, ...memory, ...ranked],
      ownPosition: null,
      otherClaims: [],
      question: null,
    });
    expect(result.dropped).toEqual([
      { objectId: 'confluence:memory-2', part: 'memory' },
      { objectId: 'confluence:page-7', part: 'ranked' },
      { objectId: 'confluence:page-6', part: 'ranked' },
      { objectId: 'confluence:page-5', part: 'ranked' },
    ]);
    expect(result.lens).toEqual([card, ...memory.slice(0, 2), ...ranked.slice(0, 5)]);
    expect(result.fits).toBe(true);
    expect(result.tokens.card).toBe(Math.ceil(charsOf(card) / promptBudget.charsPerToken));
    expect(result.tokens.ownLens).toBeLessThanOrEqual(promptBudget.ownLens);
  });
});
