import type { ModelTurnKind, PersonaId, RecordedReply, ReviewMode, ScenarioId } from '../../domain';
import echo from './echo.json';
import heldAnswer from './held-answer.json';
import heldGap from './held-gap.json';
import invalidPosition from './invalid-position.json';
import twoDecisions from './two-decisions.json';

/**
 * The check sets `REPLAY_SET` may name, each keyed by its file name in this folder. A check set is
 * recorded replies for one scenario, in the format of a recorded run's replies, that make a live
 * check's case happen; `check-sets.test.ts` fails when a file here is missing from this list or
 * does not parse.
 */
export const checkSetFiles: Readonly<Record<string, unknown>> = {
  echo,
  'held-answer': heldAnswer,
  'held-gap': heldGap,
  'invalid-position': invalidPosition,
  'two-decisions': twoDecisions,
};

/** One check set: the scenario it answers and its replies. */
export interface CheckSet {
  readonly scenarioId: ScenarioId;
  readonly replies: readonly RecordedReply[];
}

const scenarioIds: readonly ScenarioId[] = [
  'settings-sync',
  'api-v1-retirement',
  'release-go-no-go',
];
const kinds: readonly ModelTurnKind[] = ['position', 'review', 'answer'];
const personas: readonly PersonaId[] = ['alex', 'sam'];
const modes: readonly ReviewMode[] = ['normal', 'devils-advocate'];

const oneOf = <T>(values: readonly T[], value: unknown): T | undefined =>
  values.find((candidate) => candidate === value);

const fieldsOf = (value: unknown): Readonly<Record<string, unknown>> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : null;

const replyOf = (value: unknown): RecordedReply | null => {
  const fields = fieldsOf(value);
  const kind = oneOf(kinds, fields?.['kind']);
  const persona = oneOf(personas, fields?.['persona']);
  const mode = oneOf(modes, fields?.['mode']);
  const index = fields?.['index'];
  if (fields === null || kind === undefined || persona === undefined || mode === undefined) {
    return null;
  }
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) return null;
  if (!('output' in fields)) return null;
  return { kind, persona, index, mode, output: fields['output'] };
};

/** The key a reply answers within its scenario: kind, persona, index and mode. */
export const replyKey = (reply: Pick<RecordedReply, 'kind' | 'persona' | 'index' | 'mode'>) =>
  `${reply.kind}/${reply.persona}/${String(reply.index)}/${reply.mode}`;

/** A check set file read as a check set, or null when it is not one or two replies share a key. */
export const parseCheckSet = (value: unknown): CheckSet | null => {
  const fields = fieldsOf(value);
  const scenarioId = oneOf(scenarioIds, fields?.['scenarioId']);
  const replies: unknown = fields?.['replies'];
  if (scenarioId === undefined || !Array.isArray(replies)) return null;
  const parsed = (replies as readonly unknown[]).map(replyOf);
  if (!parsed.every((reply) => reply !== null)) return null;
  return new Set(parsed.map(replyKey)).size === parsed.length
    ? { scenarioId, replies: parsed }
    : null;
};
