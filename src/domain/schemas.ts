import type { ModelTool } from './model';
import type { ModelTurnKind, ObjectId, ReviewAsk, ReviewBody, ReviewGap, Severity } from './types';

/** A parsed model reply, or why it is not one; the reason names a path and what was expected, never the reply's text. */
export type ParseResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string };

/** One claim of a position as the model returns it; the engine gives it its id. */
export interface PositionClaim {
  readonly text: string;
  readonly citations: readonly ObjectId[];
}

/** The parsed reply of a position turn. */
export interface PositionReply {
  readonly stance: string;
  readonly claims: readonly PositionClaim[];
}

/** The parsed reply of an answer turn. */
export interface AnswerReply {
  readonly answer: string;
  readonly citations: readonly ObjectId[];
}

/** The parsed reply of each model turn kind. */
export interface ModelReplies {
  readonly position: PositionReply;
  readonly review: ReviewBody;
  readonly answer: AnswerReply;
}

/** The limits a reply's shape enforces: asks are capped at two per side (architecture.md, Flow 5). */
export const replyLimits = { asks: 2 } as const;

const severities: readonly Severity[] = ['low', 'medium', 'high'];

const objectIdPattern = /^(jira|jira-comment|confluence|decision|history):\S+$/;

/** Whether a string has the form of an object id, as in `jira:KAN-1`; `checkCitations` decides whether the seat may cite it. */
export const isObjectId = (value: unknown): value is ObjectId =>
  typeof value === 'string' && objectIdPattern.test(value);

const nonBlank = '\\S';

const textSchema = (description: string) => ({ type: 'string', pattern: nonBlank, description });

const citationsSchema = (description: string, minItems: number) => ({
  type: 'array',
  description,
  minItems,
  items: {
    type: 'string',
    pattern: objectIdPattern.source,
    description:
      'An object id exactly as the prompt gives it, prefix included: jira-comment:10001, not 10001.',
  },
});

/**
 * The tool each model turn kind answers through, with the JSON schema of its arguments. Each schema
 * states every rule its parser checks, so a reply passes both or neither: object ids match
 * `isObjectId`, text has a non-space character, and a review gap's `domain` and an ask's
 * `gapIndex` may be null or left out, both read as none. The one rule JSON Schema cannot state,
 * that `gapIndex` names a gap of the same review, is in its description.
 */
export const modelTools: { readonly [K in ModelTurnKind]: ModelTool } = {
  position: {
    name: 'submit_position',
    description: 'Submit your sealed position: one stance and the claims that support it.',
    parameters: {
      type: 'object',
      properties: {
        stance: textSchema('Your answer to the question, in one sentence.'),
        claims: {
          type: 'array',
          description: 'The claims behind the stance.',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              text: textSchema('One claim, in your own words.'),
              citations: citationsSchema('The objects that support the claim.', 1),
            },
            required: ['text', 'citations'],
          },
        },
      },
      required: ['stance', 'claims'],
    },
  },
  review: {
    name: 'submit_review',
    description: "Submit your review of the other side's position: its gaps and your questions.",
    parameters: {
      type: 'object',
      properties: {
        gaps: {
          type: 'array',
          description: "Weaknesses in the other side's position.",
          items: {
            type: 'object',
            properties: {
              targetClaim: textSchema('The id of the claim the gap is in.'),
              text: textSchema('What the claim misses.'),
              citations: citationsSchema('The objects that show the gap.', 1),
              severity: { type: 'string', enum: severities, description: 'How much it matters.' },
              needsJudgement: {
                type: 'boolean',
                description:
                  'True when a person must decide it; false when the evidence settles it.',
              },
              domain: {
                type: ['string', 'null'],
                pattern: nonBlank,
                description:
                  'The area the judgement belongs to, as in product or backend; null or left out when none fits.',
              },
            },
            required: ['targetClaim', 'text', 'citations', 'severity', 'needsJudgement'],
          },
        },
        asks: {
          type: 'array',
          description: 'Questions for the other side.',
          maxItems: replyLimits.asks,
          items: {
            type: 'object',
            properties: {
              gapIndex: {
                type: ['integer', 'null'],
                minimum: 0,
                description:
                  'The index in gaps of the gap the question is about; null or left out for a general question.',
              },
              question: textSchema('The question.'),
            },
            required: ['question'],
          },
        },
      },
      required: ['gaps', 'asks'],
    },
  },
  answer: {
    name: 'submit_answer',
    description: 'Submit your answer to the question you were asked.',
    parameters: {
      type: 'object',
      properties: {
        answer: textSchema('Your answer.'),
        citations: citationsSchema('The objects the answer relies on.', 0),
      },
      required: ['answer', 'citations'],
    },
  },
};

type Fields = Readonly<Record<string, unknown>>;

class ReplyError extends Error {}

const fail = (path: string, expected: string): never => {
  throw new ReplyError(`${path} ${expected}`);
};

const objectAt = (value: unknown, path: string): Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Fields)
    : fail(path, 'is not an object');

const textAt = (value: unknown, path: string): string =>
  typeof value === 'string' && value.trim() !== ''
    ? value
    : fail(path, 'is not a non-empty string');

const arrayAt = (value: unknown, path: string, min: number, max: number): readonly unknown[] => {
  if (!Array.isArray(value)) return fail(path, 'is not an array');
  const items: readonly unknown[] = value;
  if (items.length < min) return fail(path, `has fewer than ${String(min)} items`);
  if (items.length > max) return fail(path, `has more than ${String(max)} items`);
  return items;
};

const citationsAt = (value: unknown, path: string, min: number): readonly ObjectId[] =>
  arrayAt(value, path, min, Infinity).map((item, at) =>
    isObjectId(item)
      ? item
      : fail(`${path}[${String(at)}]`, 'is not an object id such as jira:KEY-1'),
  );

const severityAt = (value: unknown, path: string): Severity =>
  severities.find((severity) => severity === value) ??
  fail(path, `is not one of ${severities.join(', ')}`);

const parseWith =
  <T>(read: (output: unknown) => T) =>
  (output: unknown): ParseResult<T> => {
    try {
      return { ok: true, value: read(output) };
    } catch (error) {
      if (error instanceof ReplyError) return { ok: false, reason: error.message };
      throw error;
    }
  };

/** Parses a position turn's tool arguments: a stance and at least one claim, each citing at least one object. */
export const parsePosition = parseWith((output): PositionReply => {
  const fields = objectAt(output, 'the reply');
  return {
    stance: textAt(fields['stance'], 'stance'),
    claims: arrayAt(fields['claims'], 'claims', 1, Infinity).map((item, at) => {
      const path = `claims[${String(at)}]`;
      const claim = objectAt(item, path);
      return {
        text: textAt(claim['text'], `${path}.text`),
        citations: citationsAt(claim['citations'], `${path}.citations`, 1),
      };
    }),
  };
});

/** Parses a review turn's tool arguments: gaps, each citing at least one object, and at most two asks, each about a gap of the same review or none. */
export const parseReview = parseWith((output): ReviewBody => {
  const fields = objectAt(output, 'the reply');
  const gaps = arrayAt(fields['gaps'], 'gaps', 0, Infinity).map((item, at): ReviewGap => {
    const path = `gaps[${String(at)}]`;
    const gap = objectAt(item, path);
    const domain = gap['domain'];
    const needsJudgement = gap['needsJudgement'];
    return {
      targetClaim: textAt(gap['targetClaim'], `${path}.targetClaim`),
      text: textAt(gap['text'], `${path}.text`),
      citations: citationsAt(gap['citations'], `${path}.citations`, 1),
      severity: severityAt(gap['severity'], `${path}.severity`),
      needsJudgement:
        typeof needsJudgement === 'boolean'
          ? needsJudgement
          : fail(`${path}.needsJudgement`, 'is not true or false'),
      domain: domain === undefined || domain === null ? null : textAt(domain, `${path}.domain`),
    };
  });
  const asks = arrayAt(fields['asks'], 'asks', 0, replyLimits.asks).map((item, at): ReviewAsk => {
    const path = `asks[${String(at)}]`;
    const ask = objectAt(item, path);
    const gapIndex = ask['gapIndex'];
    return {
      gapIndex:
        gapIndex === undefined || gapIndex === null
          ? null
          : Number.isInteger(gapIndex) && Number(gapIndex) >= 0 && Number(gapIndex) < gaps.length
            ? Number(gapIndex)
            : fail(`${path}.gapIndex`, 'is not the index of a gap in this review or null'),
      question: textAt(ask['question'], `${path}.question`),
    };
  });
  return { gaps, asks };
});

/** Parses an answer turn's tool arguments: the answer and the objects it cites, possibly none. */
export const parseAnswer = parseWith((output): AnswerReply => {
  const fields = objectAt(output, 'the reply');
  return {
    answer: textAt(fields['answer'], 'answer'),
    citations: citationsAt(fields['citations'], 'citations', 0),
  };
});

/** The parser of each model turn kind's reply. */
export const replyParsers: {
  readonly [K in ModelTurnKind]: (output: unknown) => ParseResult<ModelReplies[K]>;
} = { position: parsePosition, review: parseReview, answer: parseAnswer };
