import type { PersonaId, ScenarioId, SeedTag } from '../domain';
import { field, list, text } from './rest';

const personaIds = { alex: true, sam: true } as const satisfies Record<PersonaId, true>;
const scenarioIds = {
  'settings-sync': true,
  'api-v1-retirement': true,
  'release-go-no-go': true,
} as const satisfies Record<ScenarioId, true>;

/** Whether a value names a persona. */
export const isPersona = (value: unknown): value is PersonaId =>
  typeof value === 'string' && Object.hasOwn(personaIds, value);

const isScenario = (value: unknown): value is ScenarioId =>
  typeof value === 'string' && Object.hasOwn(scenarioIds, value);

/**
 * The seed tag in a property value, or null when it is not one: a known scenario, a non-blank seed
 * key, a known persona or null, and readers that are all known personas. An object whose tag does
 * not parse is in no lens and readable by no one.
 */
export const parseSeedTag = (value: unknown): SeedTag | null => {
  const scenarioId = field(value, 'scenarioId');
  const seedKey = text(field(value, 'seedKey'));
  const persona = field(value, 'persona');
  const readers = field(value, 'readers');
  if (!isScenario(scenarioId) || seedKey === null || seedKey.trim() === '') return null;
  if (persona !== null && !isPersona(persona)) return null;
  if (!Array.isArray(readers) || !list(readers).every(isPersona)) return null;
  return {
    scenarioId,
    seedKey,
    persona,
    readers: [...new Set(readers as readonly PersonaId[])],
  };
};
