import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { seedTagAliases, seedTagKey, seedTags } from './seed-tag';
import type { Scenario, ScenarioPersona } from './scenario';

interface IndexModule {
  readonly entityType?: string;
  readonly propertyKey: string;
  readonly values: readonly { readonly path: string; readonly type: string }[];
}

const { modules } = parse(readFileSync(new URL('../../manifest.yml', import.meta.url), 'utf8')) as {
  modules: Record<string, readonly IndexModule[] | undefined>;
};

const searchedFields = Object.entries(seedTagAliases).map(([path, searchAlias]) => ({
  path,
  type: 'string',
  searchAlias,
}));

const cast = (id: 'alex' | 'sam'): ScenarioPersona => ({
  displayName: id,
  role: id,
  domain: id,
  card: { seedKey: `${id}-card`, title: `${id}'s agent card`, body: 'Priorities.' },
  history: [],
});

const scenario: Scenario = {
  id: 'settings-sync',
  title: 'Settings sync',
  question: 'Ship settings sync this release?',
  personas: { alex: cast('alex'), sam: cast('sam') },
  workItem: { seedKey: 'sync-1', summary: 'Sync settings', description: '', issueType: 'Story' },
  objects: [
    {
      kind: 'page',
      seedKey: 'sync-prd',
      persona: 'alex',
      readers: ['alex', 'sam'],
      title: 'PRD',
      body: '',
      linkedToWorkItem: true,
    },
  ],
  plantedGaps: [],
};

describe('the seed tag', () => {
  it('is indexed for JQL on issues, each searched field a string under its alias', () => {
    expect(modules['jira:entityProperty']).toContainEqual(
      expect.objectContaining({
        entityType: 'issue',
        propertyKey: seedTagKey,
        values: searchedFields,
      }),
    );
  });

  it('is indexed for CQL on pages the same way, without readers', () => {
    expect(modules['confluence:contentProperty']).toContainEqual(
      expect.objectContaining({ propertyKey: seedTagKey, values: searchedFields }),
    );
  });

  it('keeps its key and aliases to letters, digits and underscores under the app prefix', () => {
    for (const name of [seedTagKey, ...Object.values(seedTagAliases)]) {
      expect(name).toMatch(/^breakoutbubble_[a-z0-9_]+$/);
    }
  });

  it('tags the work item for every persona and each agent card for its persona alone', () => {
    expect(seedTags(scenario)).toEqual([
      { scenarioId: 'settings-sync', seedKey: 'sync-1', persona: null, readers: ['alex', 'sam'] },
      {
        scenarioId: 'settings-sync',
        seedKey: 'sync-prd',
        persona: 'alex',
        readers: ['alex', 'sam'],
      },
      { scenarioId: 'settings-sync', seedKey: 'alex-card', persona: 'alex', readers: ['alex'] },
      { scenarioId: 'settings-sync', seedKey: 'sam-card', persona: 'sam', readers: ['sam'] },
    ]);
  });
});
