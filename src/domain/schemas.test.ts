import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ObjectId } from './types';
import {
  isObjectId,
  modelTools,
  parseAnswer,
  parsePosition,
  parseReview,
  replyLimits,
  replyParsers,
} from './schemas';

const objectId = fc
  .tuple(
    fc.constantFrom('jira', 'jira-comment', 'confluence', 'decision', 'history'),
    fc.stringMatching(/^[A-Za-z0-9-]{1,12}$/),
  )
  .map(([prefix, rest]) => `${prefix}:${rest}` as ObjectId);
const text = fc.string({ minLength: 1, maxLength: 40 }).filter((value) => value.trim() !== '');
const citations = (minLength: number) => fc.array(objectId, { minLength, maxLength: 3 });

const position = fc.record({
  stance: text,
  claims: fc.array(fc.record({ text, citations: citations(1) }), { minLength: 1, maxLength: 4 }),
});

const review = fc
  .array(
    fc.record({
      targetClaim: text,
      text,
      citations: citations(1),
      severity: fc.constantFrom('low' as const, 'medium' as const, 'high' as const),
      needsJudgement: fc.boolean(),
      domain: fc.option(text, { nil: null }),
    }),
    { maxLength: 4 },
  )
  .chain((gaps) =>
    fc.record({
      gaps: fc.constant(gaps),
      asks: fc.array(
        fc.record({
          gapIndex:
            gaps.length === 0
              ? fc.constant(null)
              : fc.option(fc.nat({ max: gaps.length - 1 }), { nil: null }),
          question: text,
        }),
        { maxLength: replyLimits.asks },
      ),
    }),
  );

const answer = fc.record({ answer: text, citations: citations(0) });

describe('the reply parsers', () => {
  it('return every well-formed reply as it was given', () => {
    fc.assert(
      fc.property(position, review, answer, (p, r, a) => {
        expect(parsePosition(p)).toEqual({ ok: true, value: p });
        expect(parseReview(r)).toEqual({ ok: true, value: r });
        expect(parseAnswer(a)).toEqual({ ok: true, value: a });
      }),
    );
  });

  it('read a missing domain or gap index as none', () => {
    const reply = {
      gaps: [
        {
          targetClaim: 'A1',
          text: 'Load was never measured.',
          citations: ['jira:KAN-2'],
          severity: 'high',
          needsJudgement: true,
        },
      ],
      asks: [{ question: 'Who measured the load?' }],
    };
    expect(parseReview(reply)).toEqual({
      ok: true,
      value: {
        gaps: [{ ...reply.gaps[0], domain: null }],
        asks: [{ gapIndex: null, question: 'Who measured the load?' }],
      },
    });
  });

  it.each([
    ['a reply that is not an object', 'position', 'not json', 'the reply is not an object'],
    ['a position without a stance', 'position', { claims: [] }, 'stance is not a non-empty string'],
    [
      'a position without claims',
      'position',
      { stance: 'Ship', claims: [] },
      'claims has fewer than 1 items',
    ],
    [
      'a claim that cites nothing',
      'position',
      { stance: 'Ship', claims: [{ text: 'Load is fine.', citations: [] }] },
      'claims[0].citations has fewer than 1 items',
    ],
    [
      'a citation that is not an object id, such as an unresolved seed key',
      'position',
      { stance: 'Ship', claims: [{ text: 'Load is fine.', citations: ['seed:sync-load'] }] },
      'claims[0].citations[0] is not an object id such as jira:KEY-1',
    ],
    [
      'a review with three asks',
      'review',
      { gaps: [], asks: [{ question: 'a' }, { question: 'b' }, { question: 'c' }] },
      'asks has more than 2 items',
    ],
    [
      'an ask about a gap the review does not have',
      'review',
      { gaps: [], asks: [{ gapIndex: 0, question: 'Why?' }] },
      'asks[0].gapIndex is not the index of a gap in this review or null',
    ],
    [
      'a gap of an unknown severity',
      'review',
      {
        gaps: [
          {
            targetClaim: 'A1',
            text: 'Missing load test.',
            citations: ['jira:KAN-2'],
            severity: 'urgent',
            needsJudgement: false,
          },
        ],
        asks: [],
      },
      'gaps[0].severity is not one of low, medium, high',
    ],
    ['an answer without its citations', 'answer', { answer: 'Yes.' }, 'citations is not an array'],
  ] as const)('reject %s with a reason that names where', (_name, kind, output, reason) => {
    expect(replyParsers[kind](output)).toEqual({ ok: false, reason });
  });

  it('never quote the reply in a reason', () => {
    const secret = 'The private roadmap slips to March';
    const replies = [
      { stance: 'Ship', claims: [{ text: 'x', citations: [secret] }] },
      {
        gaps: [{ targetClaim: 'A1', text: 'x', citations: ['jira:K-1'], severity: secret }],
        asks: [],
      },
      secret,
    ];
    for (const kind of ['position', 'review', 'answer'] as const) {
      for (const reply of replies) {
        const result = replyParsers[kind](reply);
        expect(result.ok).toBe(false);
        expect(JSON.stringify(result)).not.toContain(secret);
      }
    }
  });

  it('accept only the object id forms of the records', () => {
    expect(
      ['jira:KAN-1', 'jira-comment:10042', 'confluence:2001', 'decision:d1', 'history:h1'].every(
        isObjectId,
      ),
    ).toBe(true);
    expect(['seed:sync-1', 'jira:', 'KAN-1', 'jira:KAN 1', 7].some(isObjectId)).toBe(false);
  });
});

describe('the model tools', () => {
  it('require exactly the fields their parsers require', () => {
    expect(modelTools.position.parameters['required']).toEqual(['stance', 'claims']);
    expect(modelTools.review.parameters['required']).toEqual(['gaps', 'asks']);
    expect(modelTools.answer.parameters['required']).toEqual(['answer', 'citations']);
  });

  it('give each top-level parameter a type and a description, as Workers AI requires of a tool (https://developers.cloudflare.com/workers-ai/models/gpt-oss-120b/sync-input.json)', () => {
    for (const tool of Object.values(modelTools)) {
      const properties = tool.parameters['properties'] as Record<string, Record<string, unknown>>;
      for (const property of Object.values(properties)) {
        expect(typeof property['type']).toBe('string');
        expect(typeof property['description']).toBe('string');
      }
    }
  });
});
