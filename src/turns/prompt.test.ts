import { describe, expect, it } from 'vitest';
import type { ModelTurnKind, ReviewMode } from '../domain';
import { modelTools, parsePosition, parseReview, promptBudget } from '../domain';
import { previousErrorChars, turnProtocol } from './prompt';

const modes: readonly ReviewMode[] = ['normal', 'devils-advocate'];

const record = (value: unknown): Readonly<Record<string, unknown>> => {
  if (typeof value !== 'object' || value === null) throw new Error('expected an object');
  return Object.fromEntries(Object.entries(value));
};

const citationsMinItems = (kind: 'position' | 'review', list: string): unknown => {
  const listSchema = record(record(modelTools[kind].parameters)['properties'])[list];
  const itemProperties = record(record(record(listSchema)['items'])['properties']);
  return record(itemProperties['citations'])['minItems'];
};

const rulesOf = (kind: 'position' | 'review', mode: ReviewMode, previousError: string | null) =>
  turnProtocol({ kind, seat: 'A', mode, tool: modelTools[kind], previousError }).rules;

const gap = {
  targetClaim: 'B:claim-1',
  text: 'The quota figure is from last year.',
  severity: 'high',
  needsJudgement: false,
  domain: null,
};

const kinds: readonly ModelTurnKind[] = ['position', 'review', 'answer'];

describe('every protocol', () => {
  it.each(kinds.flatMap((kind) => modes.map((mode) => [kind, mode] as const)))(
    'fits the protocol cap for a %s turn in %s mode with the longest rejection a retry carries, so the worker never drops a second attempt as over budget',
    (kind, mode) => {
      const { rules, tool } = turnProtocol({
        kind,
        seat: 'A',
        mode,
        tool: modelTools[kind],
        previousError: 'x'.repeat(previousErrorChars + 50),
      });
      const chars =
        rules.length +
        tool.name.length +
        tool.description.length +
        JSON.stringify(tool.parameters).length;
      expect(Math.ceil(chars / promptBudget.charsPerToken)).toBeLessThanOrEqual(
        promptBudget.protocol,
      );
    },
  );
});

describe('the review protocol', () => {
  it.each(modes)(
    'states in %s mode that a gap targets a listed claim id and that no listed claim means no gaps',
    (mode) => {
      const rules = rulesOf('review', mode, null);
      expect(rules).toContain(
        'Each gap\'s targetClaim is one claim id listed under "The other side\'s claims", exactly as shown',
      );
      expect(rules).toContain('their stance and your own claims included, is rejected');
      expect(rules).toContain('When none is listed, return no gaps.');
    },
  );

  it.each(modes)('states in %s mode that every gap cites at least one object id', (mode) => {
    const rules = rulesOf('review', mode, null);
    expect(rules).toContain(
      "Each gap's citations hold at least one object id shown in this prompt",
    );
    expect(rules).toContain('a gap with no citation is rejected');
    expect(rules).toContain('leave out any gap you cannot tie to one');
  });

  it('asks for the minimum the schema and the parser hold a gap to', () => {
    expect(citationsMinItems('review', 'gaps')).toBe(1);
    expect(parseReview({ gaps: [{ ...gap, citations: [] }], asks: [] })).toEqual({
      ok: false,
      reason: 'gaps[0].citations has fewer than 1 items',
    });
    expect(parseReview({ gaps: [{ ...gap, citations: ['jira:DEMO-2'] }], asks: [] }).ok).toBe(true);
  });

  it.each(modes)(
    'carries in %s mode the parser reason of an uncited gap to the second attempt',
    (mode) => {
      const rejected = parseReview({ gaps: [{ ...gap, citations: [] }], asks: [] });
      if (rejected.ok) throw new Error('expected the uncited gap to be rejected');
      const rules = rulesOf('review', mode, rejected.reason);
      expect(rules).toContain(
        'Your previous reply was rejected: gaps[0].citations has fewer than 1 items',
      );
      expect(rules).toContain('a gap with no citation is rejected');
    },
  );
});

describe('the position protocol', () => {
  it.each(modes)('states in %s mode that every claim cites at least one object id', (mode) => {
    const rules = rulesOf('position', mode, null);
    expect(rules).toContain(
      "Each claim's citations hold at least one object id shown in this prompt",
    );
    expect(rules).toContain('a claim with no citation is rejected');
  });

  it('asks for the minimum the schema and the parser hold a claim to', () => {
    expect(citationsMinItems('position', 'claims')).toBe(1);
    expect(
      parsePosition({ stance: 'Ship it.', claims: [{ text: 'Users asked.', citations: [] }] }),
    ).toEqual({ ok: false, reason: 'claims[0].citations has fewer than 1 items' });
  });
});
