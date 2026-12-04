import { describe, expect, it } from 'vitest';
import { scenarioLimits, scenarioProblems } from './scenario';
import type { Scenario, ScenarioPersona, SeedHistoryItem } from './scenario';

const history = (seedKey: string, owner: 'alex' | 'sam'): SeedHistoryItem => ({
  seedKey,
  title: 'Ship offline mode behind a flag',
  workItemSeedKey: 'sync-2',
  participants: ['alex', 'sam'],
  owner,
  outcome: 'Ship behind a flag',
  reason: 'Most sessions start offline.',
  decidedAt: '2026-11-20T10:00:00.000Z',
});

const persona = (id: 'alex' | 'sam', changes: Partial<ScenarioPersona> = {}): ScenarioPersona => ({
  displayName: id === 'alex' ? 'Alex' : 'Sam',
  role: id === 'alex' ? 'Product manager' : 'Back-end lead',
  domain: id === 'alex' ? 'product' : 'backend',
  card: { seedKey: `${id}-card`, title: `${id}'s agent card`, body: 'Priorities: ship safely.' },
  history: [history(`${id}-history-1`, id)],
  ...changes,
});

const scenario = (alex: Partial<ScenarioPersona> = {}): Scenario => ({
  id: 'settings-sync',
  title: 'Settings sync',
  question: 'Ship settings sync this release?',
  personas: { alex: persona('alex', alex), sam: persona('sam') },
  workItem: { seedKey: 'sync-1', summary: 'Sync settings', description: '', issueType: 'Story' },
  objects: [],
  plantedGaps: [],
});

describe('scenarioProblems', () => {
  it('accepts a card of 1,500 characters and one or two history items', () => {
    const card = { seedKey: 'alex-card', title: 'Card', body: 'x'.repeat(1_500) };
    expect(scenarioLimits.cardBodyChars).toBe(1_500);
    expect(scenarioProblems(scenario({ card }))).toEqual([]);
    expect(
      scenarioProblems(
        scenario({
          history: [history('alex-history-1', 'alex'), history('alex-history-2', 'alex')],
        }),
      ),
    ).toEqual([]);
  });

  it('rejects a card body over 1,500 characters', () => {
    const card = { seedKey: 'alex-card', title: 'Card', body: 'x'.repeat(1_501) };
    expect(scenarioProblems(scenario({ card }))).toEqual([
      "settings-sync: alex's card body has 1501 characters, more than 1500.",
    ]);
  });

  it('rejects no history and three history items', () => {
    expect(scenarioProblems(scenario({ history: [] }))).toHaveLength(1);
    const three = ['h1', 'h2', 'h3'].map((key) => history(key, 'alex'));
    expect(scenarioProblems(scenario({ history: three }))).toHaveLength(1);
  });

  it('rejects history owned by another persona or without its owner among the participants', () => {
    expect(scenarioProblems(scenario({ history: [history('alex-history-1', 'sam')] }))).toEqual([
      "settings-sync: alex's history item alex-history-1 is owned by sam.",
    ]);
    const unlisted = { ...history('alex-history-1', 'alex'), participants: ['sam', 'Jordan'] };
    expect(scenarioProblems(scenario({ history: [unlisted] }))).toEqual([
      'settings-sync: history item alex-history-1 does not list its owner among its participants.',
    ]);
  });

  it('rejects a seed key shared by a card, a history item or the work item', () => {
    const card = { seedKey: 'sam-history-1', title: 'Card', body: 'Priorities.' };
    expect(scenarioProblems(scenario({ card }))).toEqual([
      'settings-sync: seed key sam-history-1 names more than one object, so a recorded reply citing it is ambiguous.',
    ]);
    expect(scenarioProblems(scenario({ history: [history('sync-1', 'alex')] }))).toEqual([
      'settings-sync: seed key sync-1 names more than one object, so a recorded reply citing it is ambiguous.',
    ]);
  });
});
