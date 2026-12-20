import type { Scenario } from './scenario';
import type { PersonaId, ScenarioId } from './types';

/** The key of the seeder's tag: an entity property on every seeded Jira work item and comment, and a content property on every seeded Confluence page, agent cards included. Letters, digits and underscores under the app's prefix, because Confluence needs a globally unique key. */
export const seedTagKey = 'breakoutbubble_seed';

/** The keys of the Confluence space that holds the demo's pages and decision pages, in order of preference: the space the seeder creates, then one an admin made by hand. Looked up by key, whatever the space's type, so the seeder and the publisher never fall back to a space the person may not be able to read while one of these exists. */
export const demoSpaceKeys = ['BBDEMO', 'BB'] as const;

/** The tag's JSON value: the seeder (PR-4) writes it and the persona lens source (PR-3) reads it. */
export interface SeedTag {
  readonly scenarioId: ScenarioId;
  /** The object's stable seed key; a recorded reply cites the object as `seed:<seedKey>`. */
  readonly seedKey: string;
  /** The persona whose lens holds the object; null on the scenario's work item, which every seat reads as the collab's work item. */
  readonly persona: PersonaId | null;
  /** The personas who can read it. Not indexed, since Confluence cannot index an array: the lens reads it from the property after the search. */
  readonly readers: readonly PersonaId[];
}

/** The fields of `SeedTag` that Jira and Confluence index, each with its JQL and CQL alias; manifest.yml declares the same in `jira:entityProperty` and `confluence:contentProperty`. Comment properties are not searchable, so the lens finds a seeded comment through its issue and reads its tag after. */
export const seedTagAliases = {
  scenarioId: 'breakoutbubble_scenario',
  seedKey: 'breakoutbubble_seedkey',
  persona: 'breakoutbubble_persona',
} as const satisfies Readonly<Record<Exclude<keyof SeedTag, 'readers'>, string>>;

/** The tag of every object the seeder writes for a scenario: the work item, read by every persona, each seeded object, and each persona's agent card, read by that persona alone. Seeded history has no tag: it is data the composition root hands to the engine. */
export const seedTags = (scenario: Scenario): readonly SeedTag[] => {
  const personas = Object.keys(scenario.personas) as PersonaId[];
  return [
    {
      scenarioId: scenario.id,
      seedKey: scenario.workItem.seedKey,
      persona: null,
      readers: personas,
    },
    ...scenario.objects.map(({ seedKey, persona, readers }) => ({
      scenarioId: scenario.id,
      seedKey,
      persona,
      readers,
    })),
    ...personas.map((persona) => ({
      scenarioId: scenario.id,
      seedKey: scenario.personas[persona].card.seedKey,
      persona,
      readers: [persona],
    })),
  ];
};
