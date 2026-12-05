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

type Schema = Readonly<Record<string, unknown>>;

const schemaAt = (value: unknown): Schema => value as Schema;

const checkedKeywords = [
  'type',
  'description',
  'properties',
  'required',
  'items',
  'minItems',
  'maxItems',
  'enum',
  'pattern',
  'minimum',
];

const isType = (type: unknown, value: unknown): boolean => {
  switch (type) {
    case 'object':
      return typeof value === 'object' && value !== null && !Array.isArray(value);
    case 'array':
      return Array.isArray(value);
    case 'integer':
      return Number.isInteger(value);
    case 'null':
      return value === null;
    default:
      return typeof value === type;
  }
};

const conforms = (schema: Schema, value: unknown): boolean => {
  const { type, pattern, minimum, minItems, maxItems, items, properties, required } = schema;
  const allowed = schema['enum'];
  if (![type].flat().some((each) => isType(each, value))) return false;
  if (Array.isArray(allowed) && !allowed.includes(value)) return false;
  if (typeof value === 'string' && typeof pattern === 'string') {
    if (!new RegExp(pattern, 'u').test(value)) return false;
  }
  if (typeof value === 'number' && typeof minimum === 'number' && value < minimum) return false;
  if (Array.isArray(value)) {
    if (typeof minItems === 'number' && value.length < minItems) return false;
    if (typeof maxItems === 'number' && value.length > maxItems) return false;
    if (items !== undefined && !value.every((item) => conforms(schemaAt(items), item))) {
      return false;
    }
  }
  if (!isType('object', value)) return true;
  const fields = schemaAt(value);
  const names = Array.isArray(required) ? (required as readonly unknown[]) : [];
  return (
    names.every((name) => typeof name === 'string' && Object.hasOwn(fields, name)) &&
    Object.entries(schemaAt(properties ?? {})).every(
      ([name, property]) =>
        !Object.hasOwn(fields, name) || conforms(schemaAt(property), fields[name]),
    )
  );
};

const keywordsOf = (schema: Schema): readonly string[] => [
  ...Object.keys(schema),
  ...Object.values(schemaAt(schema['properties'] ?? {})).flatMap((property) =>
    keywordsOf(schemaAt(property)),
  ),
  ...(schema['items'] === undefined ? [] : keywordsOf(schemaAt(schema['items']))),
];

const schemaAccepts = (kind: keyof typeof modelTools, reply: unknown): boolean =>
  conforms(modelTools[kind].parameters, reply);

const capturedPositions = [
  {
    stance: 'No, the release should not ship yet',
    claims: [
      {
        text: 'The sync service has not been load tested, posing a risk to reliability if shipped now.',
        citations: ['10001'],
      },
    ],
  },
  {
    stance: 'No, the release should not be shipped until load testing is completed.',
    claims: [
      {
        text: 'The sync service has not been load tested, posing a risk to reliability and performance.',
        citations: ['jira-comment:10001'],
      },
    ],
  },
  {
    stance: 'No, the settings sync should not ship this release.',
    claims: [
      {
        text: 'The sync service has not been load tested, posing a risk to reliability.',
        citations: ['jira-comment:10001'],
      },
    ],
  },
  {
    stance: 'No, the settings sync should not ship this release.',
    claims: [
      {
        text: 'The sync service has not been load tested, risking performance and reliability issues for customers.',
        citations: ['jira-comment:10001'],
      },
    ],
  },
];

const gap = {
  targetClaim: 'A1',
  text: 'Load was never measured.',
  citations: ['jira:KAN-2'],
  severity: 'high',
  needsJudgement: true,
};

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

  it('use only the JSON Schema keywords the agreement checks below read', () => {
    for (const tool of Object.values(modelTools)) {
      expect(checkedKeywords).toEqual(expect.arrayContaining([...keywordsOf(tool.parameters)]));
    }
  });

  it('give each position captured live from Cloudflare on 5 Dec 2026 the same verdict from schema and parser, the bare citation 10001 failing both', () => {
    expect(
      capturedPositions.map((reply) => [schemaAccepts('position', reply), parsePosition(reply).ok]),
    ).toEqual([
      [false, false],
      [true, true],
      [true, true],
      [true, true],
    ]);
  });

  it('describe the object id form a citation must take, as jira-comment:10001, and match it exactly as isObjectId does', () => {
    const citation = schemaAt(
      schemaAt(schemaAt(modelTools.answer.parameters['properties'])['citations'])['items'],
    );
    expect(citation['description']).toContain('jira-comment:10001');
    fc.assert(
      fc.property(
        fc.oneof(fc.string(), objectId, fc.constantFrom('10001', 'jira:', 'seed:x', 'jira:KAN 1')),
        (value) => {
          expect(conforms(citation, value)).toBe(isObjectId(value));
        },
      ),
    );
  });

  it('accept in each schema every reply its parser accepts, explicit nulls included', () => {
    fc.assert(
      fc.property(position, review, answer, (p, r, a) => {
        expect(schemaAccepts('position', p)).toBe(true);
        expect(schemaAccepts('review', r)).toBe(true);
        expect(schemaAccepts('answer', a)).toBe(true);
      }),
    );
  });

  it.each([
    [
      'a review whose domain and gapIndex are explicit nulls',
      'review',
      { gaps: [{ ...gap, domain: null }], asks: [{ question: 'Why?', gapIndex: null }] },
      true,
    ],
    [
      'a review that leaves domain and gapIndex out',
      'review',
      { gaps: [gap], asks: [{ question: 'Why?' }] },
      true,
    ],
    ['an answer citing nothing', 'answer', { answer: 'Yes.', citations: [] }, true],
    ['a reply that is not an object', 'position', 'not json', false],
    [
      'a position without a stance',
      'position',
      { claims: [{ text: 'x', citations: ['jira:K-1'] }] },
      false,
    ],
    [
      'a blank stance',
      'position',
      { stance: ' \n', claims: [{ text: 'x', citations: ['jira:K-1'] }] },
      false,
    ],
    ['a position without claims', 'position', { stance: 'Ship', claims: [] }, false],
    [
      'a claim citing nothing',
      'position',
      { stance: 'Ship', claims: [{ text: 'x', citations: [] }] },
      false,
    ],
    [
      'a bare id as a citation',
      'position',
      { stance: 'Ship', claims: [{ text: 'x', citations: ['10001'] }] },
      false,
    ],
    [
      'an unresolved seed key as a citation',
      'position',
      { stance: 'Ship', claims: [{ text: 'x', citations: ['seed:sync-1'] }] },
      false,
    ],
    [
      'a gap without its target claim',
      'review',
      { gaps: [{ ...gap, targetClaim: undefined }], asks: [] },
      false,
    ],
    [
      'a gap of an unknown severity',
      'review',
      { gaps: [{ ...gap, severity: 'urgent' }], asks: [] },
      false,
    ],
    [
      'a gap whose needsJudgement is not a boolean',
      'review',
      { gaps: [{ ...gap, needsJudgement: 'yes' }], asks: [] },
      false,
    ],
    ['a blank domain', 'review', { gaps: [{ ...gap, domain: ' ' }], asks: [] }, false],
    [
      'a negative gapIndex',
      'review',
      { gaps: [gap], asks: [{ question: 'Why?', gapIndex: -1 }] },
      false,
    ],
    [
      'a fractional gapIndex',
      'review',
      { gaps: [gap], asks: [{ question: 'Why?', gapIndex: 0.5 }] },
      false,
    ],
    [
      'three asks',
      'review',
      { gaps: [], asks: [{ question: 'a' }, { question: 'b' }, { question: 'c' }] },
      false,
    ],
    ['an answer without its citations', 'answer', { answer: 'Yes.' }, false],
    ['a blank answer', 'answer', { answer: '', citations: [] }, false],
    [
      'an answer citing a work item key alone',
      'answer',
      { answer: 'Yes.', citations: ['KAN-1'] },
      false,
    ],
  ] as const)('give %s the same verdict from schema and parser', (_name, kind, reply, verdict) => {
    expect(schemaAccepts(kind, reply)).toBe(verdict);
    expect(replyParsers[kind](reply).ok).toBe(verdict);
  });

  it('leave to the parser alone the one rule JSON Schema cannot state: an ask about a gap the review does not have', () => {
    const reply = { gaps: [gap], asks: [{ question: 'Why?', gapIndex: 1 }] };
    expect(schemaAccepts('review', reply)).toBe(true);
    expect(parseReview(reply).ok).toBe(false);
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
