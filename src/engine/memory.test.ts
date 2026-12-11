import { describe, expect, it } from 'vitest';
import { budgetPrompt, crossing, scenarioProblems, visibleSet } from '../domain';
import type {
  Collab,
  CollabState,
  Decision,
  EvidenceObject,
  ObjectId,
  OpenLenses,
  Position,
  Scenario,
  Seat,
  SeatId,
  SeededHistory,
} from '../domain';
import { createLogger } from '../log';
import {
  FixedClock,
  InMemoryStore,
  RecordingNotifier,
  RecordingPublisher,
  ScriptedModel,
  scenarioLenses,
} from '../testing';
import type { Actor } from './api';
import { cut } from './memory';
import { createEngine } from './ports';
import type { Ports } from './ports';

const earlier = '2026-12-01T10:00:00.000Z';
const ana: Actor = { accountId: 'ana-1', actAs: null };

const alexCard =
  'Alex owns the product roadmap. Priority: keep the enterprise renewal by shipping offline mode before February.';

const scenario: Scenario = {
  id: 'settings-sync',
  title: 'Settings sync',
  question: 'Ship settings sync now or after the load test?',
  personas: {
    alex: {
      displayName: 'Alex',
      role: 'Product manager',
      domain: 'product',
      card: { seedKey: 'alex-card', title: "Alex's agent card", body: alexCard },
      history: [
        {
          seedKey: 'alex-solo',
          title: 'Price sync in the paid tier',
          workItemSeedKey: 'sync-1',
          participants: ['alex', 'Jordan'],
          owner: 'alex',
          outcome: 'Sync ships in the paid tier only',
          reason: 'The revenue plan needs it',
          decidedAt: '2026-11-20T10:00:00.000Z',
        },
        {
          seedKey: 'alex-sam',
          title: 'Offline mode before sync',
          workItemSeedKey: 'sync-1',
          participants: ['alex', 'sam'],
          owner: 'alex',
          outcome: 'Offline mode ships first',
          reason: 'Support tickets doubled',
          decidedAt: '2026-11-10T10:00:00.000Z',
        },
      ],
    },
    sam: {
      displayName: 'Sam',
      role: 'Back-end lead',
      domain: 'backend',
      card: {
        seedKey: 'sam-card',
        title: "Sam's agent card",
        body: 'Sam keeps the storage quota inside the budget.',
      },
      history: [
        {
          seedKey: 'sam-1',
          title: 'Cap storage per tenant',
          workItemSeedKey: 'sync-1',
          participants: ['sam', 'alex'],
          owner: 'sam',
          outcome: 'Two gigabytes per tenant',
          reason: 'The quota is tight',
          decidedAt: '2026-11-15T10:00:00.000Z',
        },
      ],
    },
  },
  workItem: {
    seedKey: 'sync-1',
    summary: 'Ship settings sync',
    description: 'Roll out settings sync to every tenant.',
    issueType: 'Story',
  },
  objects: [
    {
      kind: 'page',
      seedKey: 'sync-prd',
      persona: 'alex',
      readers: ['alex', 'sam'],
      title: 'Settings sync PRD',
      body: 'Settings sync rolls out per tenant behind a flag.',
      linkedToWorkItem: true,
    },
    {
      kind: 'page',
      seedKey: 'sync-cost',
      persona: 'sam',
      readers: ['sam'],
      title: 'Storage cost sheet',
      body: 'Storage costs rise forty percent with sync.',
      linkedToWorkItem: true,
    },
  ],
  plantedGaps: [],
};

const seededHistory: SeededHistory = {
  'settings-sync': {
    alex: scenario.personas.alex.history,
    sam: scenario.personas.sam.history,
  },
};

const collabRow = (id: string, overrides: Partial<Collab> = {}): Collab => ({
  id,
  workItemKey: 'OLD-1',
  activeKey: null,
  kind: 'real',
  replayed: false,
  scenarioId: null,
  assignee: null,
  initiatorSeat: 'A',
  phase: 'closed',
  version: 6,
  echo: false,
  revealedAt: earlier,
  closedAt: earlier,
  pageId: null,
  pageVersion: null,
  reopenDecisionId: null,
  reopenReason: null,
  createdAt: earlier,
  ...overrides,
});

const seatRow = (collabId: string, seat: SeatId, overrides: Partial<Seat>): Seat => ({
  collabId,
  seat,
  kind: 'account',
  persona: null,
  accountId: null,
  displayName: seat,
  domain: null,
  cardStatus: 'missing',
  ...overrides,
});

const decisionRow = (
  collabId: string,
  key: string,
  decidedAt: string,
  overrides: Partial<Decision> = {},
): Decision => ({
  id: `${collabId}:decision:${key}`,
  collabId,
  title: `Decision ${key} of ${collabId}`,
  owner: { seat: 'A' },
  gapIds: [],
  positions: { A: `Ship ${collabId}`, B: `Wait ${collabId}` },
  status: 'decided',
  choice: 'A',
  ownText: null,
  reassignedFrom: null,
  decidedBy: 'ana-1',
  decidedAt,
  decidedVersion: 5,
  reopenReason: null,
  ...overrides,
});

const positionRow = (collabId: string, seat: SeatId, claim: string): Position => ({
  collabId,
  seat,
  stance: `Stance of ${seat}`,
  claims: [{ id: `${seat}1`, text: claim, citations: [] }],
  sealedAt: earlier,
  turnId: `${collabId}:position:${seat}`,
});

const realPair = (collabId: string, a: string, b: string): Seat[] => [
  seatRow(collabId, 'A', { accountId: a }),
  seatRow(collabId, 'B', { accountId: b }),
];

const demoPair = (collabId: string, player: string): Seat[] => [
  seatRow(collabId, 'A', { kind: 'persona', persona: 'alex', accountId: player }),
  seatRow(collabId, 'B', { kind: 'persona', persona: 'sam', accountId: player }),
];

const seed = async (
  store: InMemoryStore,
  collab: Collab,
  seats: readonly Seat[],
  decisions: readonly Decision[],
): Promise<void> => {
  await store.insert('collab', [collab]);
  await store.insert('seat', seats);
  await store.insert('decision', decisions);
};

const setup = () => {
  const store = new InMemoryStore();
  const ports: Ports = {
    store,
    queue: { push: () => Promise.resolve() },
    notifier: new RecordingNotifier(),
    clock: new FixedClock('2026-12-05T09:00:00.000Z'),
    model: new ScriptedModel([]),
    publisher: new RecordingPublisher(),
  };
  let next = 0;
  const engine = createEngine(ports, seededHistory, {
    newId: () => {
      next += 1;
      return `c${String(next)}`;
    },
    logger: createLogger(() => undefined),
  });
  return { store, engine };
};

const openDemo = async (h: ReturnType<typeof setup>, accountId = 'ana-1'): Promise<string> => {
  const result = await h.engine.openCollab({
    workItemKey: 'SYNC-1',
    actor: { accountId, actAs: null },
    other: { kind: 'persona', persona: 'sam' },
    readLenses: () => Promise.resolve(scenarioLenses(scenario, 'SYNC-1', 'sam')),
  });
  if (!result.ok) throw new Error(`open refused: ${result.error.code}`);
  return result.collabId;
};

const lensOf = (store: InMemoryStore, collabId: string, seat: SeatId): EvidenceObject[] =>
  store.rows('evidence', { collabId, seat });

const stateOf = async (store: InMemoryStore, collabId: string): Promise<CollabState> => {
  const state = await store.load(collabId);
  if (state === null) throw new Error('no state');
  return state;
};

const citing = (state: CollabState, author: SeatId, ...citations: ObjectId[]) =>
  crossing(state, { author, text: 'A neutral claim.', citations }).outcome;

describe('cut', () => {
  it('keeps a text that fits, including one of exactly the limit', () => {
    expect(cut('Rollout', 10)).toBe('Rollout');
    expect(cut('Rollout', 7)).toBe('Rollout');
    expect(cut('', 0)).toBe('');
  });

  it('ends a cut text in an ellipsis and stays within the limit', () => {
    expect(cut('the product manager', 15)).toBe('the product ma\u2026');
    const title = cut('T'.repeat(500), 100);
    expect(title).toHaveLength(100);
    expect(title.endsWith('\u2026')).toBe(true);
  });

  it('returns only the ellipsis at a limit of one and nothing at zero or below', () => {
    expect(cut('Rollout', 1)).toBe('\u2026');
    expect(cut('Rollout', 0)).toBe('');
    expect(cut('Rollout', -3)).toBe('');
  });
});

describe('the memory query', () => {
  it("returns a person's three newest decided decisions in closed, non-replayed real collabs, and none of an open, replayed or demo collab", async () => {
    const store = new InMemoryStore();
    const at = (day: number) => `2026-11-${String(day).padStart(2, '0')}T10:00:00.000Z`;
    await seed(store, collabRow('r1'), realPair('r1', 'ana-1', 'ben-2'), [
      decisionRow('r1', 'stance', at(1)),
    ]);
    await seed(store, collabRow('r2'), realPair('r2', 'ben-2', 'cy-3'), [
      decisionRow('r2', 'stance', at(2), { owner: { accountId: 'ana-1' } }),
      decisionRow('r2', 'gap', at(9)),
    ]);
    await seed(store, collabRow('r3'), realPair('r3', 'ana-1', 'ben-2'), [
      decisionRow('r3', 'stance', at(3)),
      decisionRow('r3', 'gap', at(4), { status: 'reopened', decidedAt: null }),
    ]);
    await seed(store, collabRow('open', { phase: 'escalated' }), realPair('open', 'ana-1', 'b'), [
      decisionRow('open', 'stance', at(20)),
    ]);
    await seed(store, collabRow('replay', { replayed: true }), realPair('replay', 'ana-1', 'b'), [
      decisionRow('replay', 'stance', at(21)),
    ]);
    await seed(
      store,
      collabRow('demo', { kind: 'demo', scenarioId: 'settings-sync' }),
      demoPair('demo', 'ana-1'),
      [decisionRow('demo', 'stance', at(22))],
    );

    const mine = await store.recentDecisions({ accountId: 'ana-1' });
    expect(mine.map((decision) => decision.id)).toEqual([
      'r3:decision:stance',
      'r2:decision:stance',
      'r1:decision:stance',
    ]);
    expect((await store.recentDecisions({ accountId: 'ben-2' })).map((d) => d.id)).toEqual([
      'r2:decision:gap',
    ]);
    const alex = await store.recentDecisions({
      persona: 'alex',
      scenarioId: 'settings-sync',
      player: 'ana-1',
    });
    expect(alex.map((decision) => decision.id)).toEqual(['demo:decision:stance']);
    for (const other of [
      { persona: 'sam', scenarioId: 'settings-sync', player: 'ana-1' },
      { persona: 'alex', scenarioId: 'api-v1-retirement', player: 'ana-1' },
      { persona: 'alex', scenarioId: 'settings-sync', player: 'ben-2' },
    ] as const) {
      expect(await store.recentDecisions(other)).toEqual([]);
    }
  });
});

describe('the agent card and decision memory of a demo breakout', () => {
  it('keeps the scenario fixture within the scenario format', () => {
    expect(scenarioProblems(scenario)).toEqual([]);
  });

  it("stores each persona's card first, then its seeded history newest first, with readers from the tags and the history's participants", async () => {
    const h = setup();
    const id = await openDemo(h);
    const alex = lensOf(h.store, id, 'A');
    expect(alex.map((row) => [row.objectId, row.kind])).toEqual([
      ['jira:SYNC-1', 'work_item'],
      ['confluence:alex-card', 'card'],
      ['history:alex-solo', 'memory'],
      ['history:alex-sam', 'memory'],
      ['confluence:sync-prd', 'page'],
    ]);
    expect(lensOf(h.store, id, 'B').map((row) => row.objectId)).toEqual([
      'jira:SYNC-1',
      'confluence:sam-card',
      'history:sam-1',
      'confluence:sync-cost',
    ]);
    const readers = new Map(alex.map((row) => [row.objectId, row.readers]));
    expect(readers.get('confluence:alex-card')).toEqual({ A: true, B: false });
    expect(readers.get('history:alex-solo')).toEqual({ A: true, B: false });
    expect(readers.get('history:alex-sam')).toEqual({ A: true, B: true });
    expect(alex.find((row) => row.objectId === 'history:alex-solo')).toMatchObject({
      seedKey: 'alex-solo',
      title: 'Price sync in the paid tier',
      excerpt: 'Outcome: Sync ships in the paid tier only | Reason: The revenue plan needs it',
      sourceUrl: '/browse/SYNC-1',
    });
    const seats = (await stateOf(h.store, id)).seats;
    expect(seats.map((seat) => seat.cardStatus)).toEqual(['present', 'present']);
  });

  it("holds a claim citing Alex's card, or his decision with someone not seated, or rewording his card, and lets one citing an earlier Alex and Sam decision cross", async () => {
    const h = setup();
    const state = await stateOf(h.store, await openDemo(h));
    expect(citing(state, 'A', 'confluence:alex-card')).toBe('hold');
    expect(citing(state, 'A', 'history:alex-solo')).toBe('hold');
    expect(citing(state, 'A', 'history:alex-sam')).toBe('share');
    expect(
      crossing(state, {
        author: 'A',
        text: 'We keep the enterprise renewal only by shipping offline mode before February.',
        citations: ['confluence:sync-prd'],
      }).outcome,
    ).toBe('hold');
    expect(state.briefItems.map((item) => item.objectId)).toEqual(['confluence:sync-prd']);
  });

  it('lists the decisions of a closed breakout in the next one for the same persona, both decisions on one page as one item, three decisions at most', async () => {
    const h = setup();
    const old = collabRow('old', {
      kind: 'demo',
      scenarioId: 'settings-sync',
      workItemKey: 'SYNC-1',
      pageId: '9001',
    });
    await seed(h.store, old, demoPair('old', 'ana-1'), [
      decisionRow('old', 'stance', '2026-12-01T10:00:00.000Z', {
        title: 'Ship now or after the load test',
        choice: 'own',
        ownText: 'Ship to ten tenants first',
      }),
      decisionRow('old', 'gap', '2026-12-01T10:05:00.000Z', {
        title: 'Storage quota',
        choice: 'B',
      }),
      decisionRow('old', 'cost', '2026-12-01T10:06:00.000Z', {
        title: 'Cost ceiling',
        owner: { seat: 'B' },
      }),
    ]);
    await h.store.insert('position', [
      positionRow('old', 'B', 'The quota runs out in March'),
      positionRow('old', 'A', 'Renewal depends on it'),
    ]);
    await seed(
      h.store,
      collabRow('elsewhere', { kind: 'demo', scenarioId: 'settings-sync', pageId: '9002' }),
      demoPair('elsewhere', 'ben-2'),
      [decisionRow('elsewhere', 'stance', '2026-12-02T10:00:00.000Z')],
    );
    await seed(
      h.store,
      collabRow('replayed', { kind: 'demo', scenarioId: 'settings-sync', replayed: true }),
      demoPair('replayed', 'ana-1'),
      [decisionRow('replayed', 'stance', '2026-12-03T10:00:00.000Z')],
    );

    const id = await openDemo(h);
    const alex = lensOf(h.store, id, 'A').filter((row) => row.kind === 'memory');
    expect(alex.map((row) => [row.objectId, row.readers])).toEqual([
      ['confluence:9001', { A: true, B: true }],
      ['history:alex-solo', { A: true, B: false }],
    ]);
    const [page] = alex;
    expect(page).toMatchObject({
      seedKey: null,
      title: 'Storage quota; Ship now or after the load test',
      sourceUrl: '/wiki/pages/viewpage.action?pageId=9001',
    });
    expect(page?.excerpt).toBe(
      'Storage quota: Outcome: Wait old | Reason: The quota runs out in March; Ship now or after the load test: Outcome: Ship to ten tenants first',
    );
    const sam = lensOf(h.store, id, 'B').filter((row) => row.kind === 'memory');
    expect(sam.map((row) => [row.objectId, row.title])).toEqual([
      ['confluence:9001', 'Cost ceiling'],
      ['history:sam-1', 'Cap storage per tenant'],
    ]);
    const state = await stateOf(h.store, id);
    expect(citing(state, 'A', 'confluence:9001')).toBe('share');
  });

  it('cuts each decision of a memory item to its third of the memory share', async () => {
    const h = setup();
    await seed(
      h.store,
      collabRow('long', { kind: 'demo', scenarioId: 'settings-sync' }),
      demoPair('long', 'ana-1'),
      [
        decisionRow('long', 'stance', '2026-12-01T10:00:00.000Z', {
          title: 'T'.repeat(500),
          choice: 'own',
          ownText: 'O'.repeat(1_500),
        }),
      ],
    );
    const id = await openDemo(h);
    for (const row of lensOf(h.store, id, 'A').filter((r) => r.kind === 'memory')) {
      expect(row.objectId.length + row.title.length + row.excerpt.length).toBeLessThanOrEqual(400);
    }
  });

  it("brings every decision of a page item into the seat's view and prompt, each with its title and outcome", async () => {
    const h = setup();
    const stance = (word: string) =>
      `${word}: ship settings sync to the ten pilot tenants behind the flag, keep the rest on the old path until the storage load test passes, and revisit the rollout once support tickets fall below the November baseline for two straight weeks END-${word}`;
    const words = ['FIRST', 'SECOND', 'THIRD'];
    await seed(
      h.store,
      collabRow('old', { kind: 'demo', scenarioId: 'settings-sync', pageId: '9001' }),
      demoPair('old', 'ana-1'),
      words.map((word, at) =>
        decisionRow('old', word, `2026-12-01T10:0${String(6 - at)}:00.000Z`, {
          title: `Decision ${word}`,
          positions: { A: stance(word), B: 'Wait' },
        }),
      ),
    );
    const id = await openDemo(h);
    const view = visibleSet(await stateOf(h.store, id), { kind: 'position', seat: 'A' });
    if (!view.ok) throw new Error(view.reason);
    const [page] = view.view.lens.filter((object) => object.kind === 'memory');
    expect(page?.objectId).toBe('confluence:9001');
    const budgeted = budgetPrompt(view.view, {
      rules: 'Answer through the tool.',
      tool: { name: 'submit_position', description: 'Submit.', parameters: {} },
    });
    expect(budgeted.dropped).toEqual([]);
    for (const word of words) {
      expect(page?.title).toContain(`Decision ${word}`);
      expect(page?.excerpt).toContain(`Decision ${word}: Outcome: ${stance(word)}`);
      expect(budgeted.prompt.user).toContain(`END-${word}`);
    }
  });

  it("keeps a long own answer of a page item to its decision's share, so the other decision's outcome and reason stay", async () => {
    const h = setup();
    await seed(
      h.store,
      collabRow('old', { kind: 'demo', scenarioId: 'settings-sync', pageId: '9001' }),
      demoPair('old', 'ana-1'),
      [
        decisionRow('old', 'own', '2026-12-01T10:06:00.000Z', {
          title: 'Rollout scope',
          choice: 'own',
          ownText: `OWN ${'Ship to ten pilot tenants first and watch the error budget. '.repeat(20)}`,
        }),
        decisionRow('old', 'quota', '2026-12-01T10:05:00.000Z', {
          title: 'Storage quota',
          positions: { A: 'SECOND: two gigabytes per tenant', B: 'Wait' },
        }),
      ],
    );
    await h.store.insert('position', [positionRow('old', 'A', 'The quota is tight')]);
    const id = await openDemo(h);
    const [page] = lensOf(h.store, id, 'A').filter((row) => row.kind === 'memory');
    expect(page?.objectId).toBe('confluence:9001');
    expect(page?.title).toBe('Rollout scope; Storage quota');
    expect(page?.excerpt).toMatch(/^Rollout scope: Outcome: OWN Ship/);
    expect(page?.excerpt).toContain(
      'Storage quota: Outcome: SECOND: two gigabytes per tenant | Reason: The quota is tight',
    );
    expect(
      (page?.objectId.length ?? 0) + (page?.title.length ?? 0) + (page?.excerpt.length ?? 0),
    ).toBeLessThanOrEqual(2 * 400);
  });
});

describe('the decision memory of a real breakout', () => {
  const realLenses: OpenLenses = {
    kind: 'real',
    workItem: {
      objectId: 'jira:KAN-1',
      seedKey: null,
      kind: 'work_item',
      title: 'Retire API v1',
      excerpt: 'Retire it.',
      sourceUrl: '/browse/KAN-1',
      linkedToWorkItem: false,
      restricted: false,
      parentWorkItemKey: null,
    },
    assignee: null,
    initiator: { displayName: 'Ana', lens: { objects: [], cardStatus: 'missing' } },
    other: { accountId: 'ben-2', displayName: 'Ben' },
  };

  it('keys a decision by its page, readable by the other seat once the reader check says so, and one without a page by decision id, readable when the other seat took part', async () => {
    const h = setup();
    await seed(
      h.store,
      collabRow('paged', { pageId: '7001' }),
      realPair('paged', 'ana-1', 'ben-2'),
      [decisionRow('paged', 'stance', '2026-12-03T10:00:00.000Z')],
    );
    await seed(h.store, collabRow('with-ben'), realPair('with-ben', 'ana-1', 'ben-2'), [
      decisionRow('with-ben', 'stance', '2026-12-02T10:00:00.000Z'),
      decisionRow('with-ben', 'gap', '2026-12-02T11:00:00.000Z', { owner: { seat: 'B' } }),
    ]);
    await seed(h.store, collabRow('with-cy'), realPair('with-cy', 'ana-1', 'cy-3'), [
      decisionRow('with-cy', 'stance', '2026-12-01T10:00:00.000Z'),
    ]);
    const opened = await h.engine.openCollab({
      workItemKey: 'KAN-1',
      actor: ana,
      other: { kind: 'account', accountId: 'ben-2' },
      readLenses: () => Promise.resolve(realLenses),
    });
    if (!opened.ok) throw new Error('open refused');
    const id = opened.collabId;
    const memoryOf = (seat: SeatId) =>
      lensOf(h.store, id, seat)
        .filter((row) => row.kind === 'memory')
        .map((row) => [row.objectId, row.readers]);
    expect(memoryOf('A')).toEqual([
      ['confluence:7001', { A: true, B: false }],
      ['decision:with-ben:decision:stance', { A: true, B: true }],
      ['decision:with-cy:decision:stance', { A: true, B: false }],
    ]);

    const accepted = await h.engine.acceptInvite({
      collabId: id,
      actor: { accountId: 'ben-2', actAs: null },
      readLenses: (request) => {
        expect(request.initiatorObjects.map((check) => check.objectId)).toContain(
          'confluence:7001',
        );
        return Promise.resolve({
          invitee: { objects: [], cardStatus: 'no_confluence' },
          initiatorReadable: ['confluence:7001'],
        });
      },
    });
    expect(accepted.ok).toBe(true);
    expect(memoryOf('A')[0]).toEqual(['confluence:7001', { A: true, B: true }]);
    expect(memoryOf('B')).toEqual([['decision:with-ben:decision:gap', { A: true, B: true }]]);
  });
});
