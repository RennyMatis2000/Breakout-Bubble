import { describe, expect, it } from 'vitest';
import { resolveSeedRefs, seedObjectsOf } from './replay';

const seedObjects = seedObjectsOf([
  { objectId: 'jira:KAN-1', seedKey: 'sync-1' },
  { objectId: 'jira-comment:10042', seedKey: 'sync-load-comment' },
  { objectId: 'confluence:2001', seedKey: 'alex-card' },
  { objectId: 'history:alex-offline-mode', seedKey: 'alex-offline-mode' },
  { objectId: 'confluence:2001', seedKey: 'alex-card' },
  { objectId: 'jira:KAN-9', seedKey: null },
]);

describe('seedObjectsOf', () => {
  it('maps each seed key to its object id and skips objects without one', () => {
    expect(seedObjects).toEqual({
      'sync-1': 'jira:KAN-1',
      'sync-load-comment': 'jira-comment:10042',
      'alex-card': 'confluence:2001',
      'alex-offline-mode': 'history:alex-offline-mode',
    });
  });
});

describe('resolveSeedRefs', () => {
  it("turns a recorded reply's seed citations into the collab's ids, card and memory included", () => {
    const output = {
      stance: 'Ship behind a flag',
      claims: [
        { text: 'My card puts reliability first.', cites: ['seed:alex-card'] },
        { text: 'We shipped offline mode this way.', cites: ['seed:alex-offline-mode'] },
        { text: 'Load is the risk.', cites: ['seed:sync-1', 'seed:sync-load-comment'] },
      ],
    };
    expect(resolveSeedRefs(output, seedObjects)).toEqual({
      stance: 'Ship behind a flag',
      claims: [
        { text: 'My card puts reliability first.', cites: ['confluence:2001'] },
        { text: 'We shipped offline mode this way.', cites: ['history:alex-offline-mode'] },
        { text: 'Load is the risk.', cites: ['jira:KAN-1', 'jira-comment:10042'] },
      ],
    });
  });

  it('leaves an unknown seed key and text that only mentions one as they are', () => {
    const output = { cites: ['seed:not-seeded', 'seed:constructor'], text: 'see seed:alex-card' };
    expect(resolveSeedRefs(output, seedObjects)).toEqual(output);
  });
});
