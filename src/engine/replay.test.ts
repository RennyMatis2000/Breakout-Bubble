import { describe, expect, it } from 'vitest';
import type {
  CollabState,
  CommandResult,
  LensObject,
  ObjectId,
  OpenLenses,
  PanelView,
  PersonaId,
  RecordedReply,
  RecordedRun,
} from '../domain';
import { createLogger } from '../log';
import { createModelRoutes } from '../model';
import type { HttpFetch } from '../model';
import {
  FaultyStore,
  FixedClock,
  InjectedCrash,
  InlineQueue,
  InMemoryStore,
  RecordingNotifier,
  RecordingPublisher,
} from '../testing';
import { createTurnsWorker } from '../turns';
import type { Actor } from './api';
import { createEngine, createTurnWork } from './ports';
import type { Ports } from './ports';

const waitingId = 'c1';
const replayId = 'c1:replay';
const asA: Actor = { accountId: 'acc-1', actAs: 'A' };
const asB: Actor = { accountId: 'acc-1', actAs: 'B' };

const lensObject = (objectId: ObjectId, seedKey: string, title: string): LensObject => ({
  objectId,
  seedKey,
  kind: objectId.startsWith('jira:') ? 'work_item' : 'page',
  title,
  excerpt: `${title}.`,
  sourceUrl: `https://example.invalid/${objectId}`,
  linkedToWorkItem: true,
  restricted: false,
  parentWorkItemKey: null,
});

const workItem = lensObject('jira:KAN-1', 'sync-1', 'Settings sync rollout');

const demoLenses: Extract<OpenLenses, { kind: 'demo' }> = {
  kind: 'demo',
  scenarioId: 'settings-sync',
  workItem,
  assignee: null,
  initiator: {
    persona: 'alex',
    displayName: 'Alex',
    domain: 'product',
    lens: {
      objects: [lensObject('confluence:100', 'sync-plan', 'Settings sync rollout plan')],
      cardStatus: 'missing',
    },
    readableByOther: ['confluence:100'],
  },
  other: {
    persona: 'sam',
    displayName: 'Sam',
    domain: 'backend',
    lens: {
      objects: [lensObject('confluence:200', 'sync-cost', 'Storage cost sheet')],
      cardStatus: 'missing',
    },
    readableByOther: [],
  },
};

const lensesWith = (invitee: PersonaId): OpenLenses =>
  invitee === 'sam'
    ? demoLenses
    : { ...demoLenses, initiator: demoLenses.other, other: demoLenses.initiator };

const realLenses: OpenLenses = {
  kind: 'real',
  workItem,
  assignee: null,
  initiator: { displayName: 'Ana', lens: { objects: [], cardStatus: 'missing' } },
  other: { accountId: 'acc-2', displayName: 'Ben' },
};

const reply = (
  kind: RecordedReply['kind'],
  persona: RecordedReply['persona'],
  output: unknown,
  mode: RecordedReply['mode'] = 'normal',
): RecordedReply => ({ kind, persona, index: 0, mode, output });

const positionReply = (persona: RecordedReply['persona'], stance: string, cite = 'seed:sync-1') =>
  reply('position', persona, {
    stance,
    claims: [{ text: 'The work item sets the release for sync.', citations: [cite] }],
  });

const runOf = (replies: readonly RecordedReply[]): RecordedRun => ({
  scenarioId: 'settings-sync',
  recordedAt: '2026-12-01T10:00:00.000Z',
  route: 'cloudflare',
  model: 'gpt-oss-120b',
  replies,
});

const decisionRun = runOf([
  positionReply('alex', 'Ship settings sync behind a flag this release.'),
  positionReply('sam', 'Hold settings sync until the next release.'),
  reply('review', 'alex', {
    gaps: [
      {
        targetClaim: 'B:0',
        text: 'Waiting a release leaves the customers who asked for sync without it.',
        citations: ['seed:sync-1'],
        severity: 'medium',
        needsJudgement: true,
        domain: 'product',
      },
    ],
    asks: [{ gapIndex: 0, question: 'What would running sync from this release on cost us?' }],
  }),
  reply('review', 'sam', { gaps: [], asks: [] }),
  reply('answer', 'sam', {
    answer: 'The storage cost sheet prices the extra storage above what we planned.',
    citations: ['seed:sync-cost'],
  }),
]);

const echoStance = 'Ship settings sync behind a flag this release.';
const echoRun = runOf([
  positionReply('alex', echoStance),
  positionReply('sam', echoStance),
  reply('review', 'alex', { gaps: [], asks: [] }, 'devils-advocate'),
  reply('review', 'sam', { gaps: [], asks: [] }, 'devils-advocate'),
]);

const unknownCitationRun = runOf([
  positionReply('alex', 'Ship settings sync behind a flag this release.', 'seed:not-in-lens'),
  positionReply('sam', 'Hold settings sync until the next release.'),
]);

const quotaSpent: HttpFetch = (url) =>
  Promise.resolve(
    url.startsWith('https://api.cloudflare.com/')
      ? {
          status: 429,
          headers: { get: () => null },
          text: () =>
            Promise.resolve(
              JSON.stringify({ success: false, errors: [{ code: 3036, message: 'spent' }] }),
            ),
        }
      : {
          status: 429,
          headers: {
            get: (name: string) => (name === 'x-ratelimit-remaining-requests' ? '0' : null),
          },
          text: () => Promise.resolve('{}'),
        },
  );

const setup = (run: RecordedRun) => {
  const clock = new FixedClock('2026-12-05T09:00:00.000Z');
  const memory = new InMemoryStore();
  const store = new FaultyStore(memory);
  const queue = new InlineQueue(clock);
  const logger = createLogger(() => undefined);
  const sent: string[] = [];
  const model = createModelRoutes({
    io: {
      fetch: (url, request) => {
        sent.push(url);
        return quotaSpent(url, request);
      },
      clock,
      env: {
        CLOUDFLARE_ACCOUNT_ID: 'acct-1',
        CLOUDFLARE_API_TOKEN: 'cf-token-value',
        GROQ_API_KEY: 'groq-key-value',
      },
    },
    logger,
    recordedRuns: [run],
  });
  const publisher = new RecordingPublisher();
  const ports: Ports = {
    store,
    queue,
    notifier: new RecordingNotifier(),
    clock,
    model,
    publisher,
  };
  let ids = 0;
  const options = {
    logger,
    startsPerDay: 1,
    newId: () => {
      ids += 1;
      return `c${String(ids)}`;
    },
  };
  const engine = createEngine(ports, {}, options);
  let leases = 0;
  const worker = createTurnsWorker({
    work: createTurnWork(ports, options),
    model,
    publisher,
    logger,
    newLeaseToken: () => {
      leases += 1;
      return `lease-${String(leases)}`;
    },
  });
  const stateOf = async (id: string): Promise<CollabState> => {
    const state = await memory.load(id);
    if (state === null) throw new Error(`no collab ${id}`);
    return state;
  };
  const panelOf = (collabId: string, actor: Actor = asA): Promise<PanelView> =>
    engine.panel({ workItemKey: 'KAN-1', collabId, actor });
  const openDemo = (invitee: PersonaId = 'sam') =>
    engine.openCollab({
      workItemKey: 'KAN-1',
      actor: asA,
      other: { kind: 'persona', persona: invitee },
      readLenses: () => Promise.resolve(lensesWith(invitee)),
    });
  const waitForQuota = async (invitee: PersonaId = 'sam') => {
    expect(await openDemo(invitee)).toMatchObject({ ok: true, collabId: waitingId });
    const approved = await engine.approveBrief({
      collabId: waitingId,
      actor: asA,
      removedObjectIds: [],
      readLenses: () => Promise.reject(new Error('lens-read-not-allowed')),
    });
    expect(approved).toMatchObject({ ok: true, phase: 'sealing' });
    await queue.drain(worker);
    const waiting = await stateOf(waitingId);
    expect(waiting.turns.map((turn) => turn.status)).toEqual(['waiting_quota', 'waiting_quota']);
    expect(sent.length).toBeGreaterThan(0);
  };
  const press = (actor: Actor = asA, collabId = waitingId) =>
    engine.openReplay({ collabId, actor });
  const decideAll = async (collabId: string) => {
    for (const row of (await stateOf(collabId)).decisions) {
      if (!('seat' in row.owner)) throw new Error('a demo decision is owned by a seat');
      const decided = await engine.decide({
        collabId,
        actor: { accountId: 'acc-1', actAs: row.owner.seat },
        decisionId: row.id,
        choice: 'A',
        ownText: null,
      });
      expect(decided).toMatchObject({ ok: true });
    }
  };
  return {
    memory,
    store,
    queue,
    worker,
    engine,
    publisher,
    sent,
    stateOf,
    panelOf,
    openDemo,
    waitForQuota,
    press,
    decideAll,
  };
};

const codeOf = (result: CommandResult): string => (result.ok ? 'ok' : result.error.code);

const canWatch = (view: PanelView): boolean => view.phase !== 'none' && view.canWatchReplay;

describe('watching a recorded run', () => {
  it('completes a replay of a demo breakout waiting for quota with no provider call, beside the waiting breakout, every check run', async () => {
    const h = setup(decisionRun);
    await h.waitForQuota();
    expect(canWatch(await h.panelOf(waitingId))).toBe(true);
    expect(canWatch(await h.panelOf(waitingId, { accountId: 'acc-1', actAs: null }))).toBe(false);
    const calls = h.sent.length;
    expect(
      (await h.engine.panel({ workItemKey: 'KAN-1', collabId: null, actor: asA })).budget,
    ).toMatchObject({ startsLeft: 0 });

    expect(await h.press()).toMatchObject({ ok: true, collabId: replayId, phase: 'sealing' });
    await h.queue.drain(h.worker);
    const escalated = await h.stateOf(replayId);
    expect(escalated.collab.phase).toBe('escalated');
    await h.decideAll(replayId);
    await h.queue.drain(h.worker);

    const replay = await h.stateOf(replayId);
    const waiting = await h.stateOf(waitingId);
    expect(h.sent).toHaveLength(calls);
    expect(replay.collab).toMatchObject({
      kind: 'demo',
      replayed: true,
      activeKey: null,
      scenarioId: 'settings-sync',
      workItemKey: 'KAN-1',
      phase: 'closed',
    });
    expect(replay.turns.filter((turn) => turn.kind !== 'publish')).not.toHaveLength(0);
    for (const turn of replay.turns) {
      expect(turn.status).toBe('done');
      expect(turn.route).toBe(turn.kind === 'publish' ? null : 'replay');
    }
    expect(
      replay.positions.flatMap((row) => row.claims.flatMap((claim) => claim.citations)),
    ).toEqual(['jira:KAN-1', 'jira:KAN-1']);
    expect(replay.asks.map((ask) => ask.citations)).toEqual([['confluence:200']]);
    expect(replay.holds).toEqual([
      expect.objectContaining({ itemKind: 'answer', seat: 'B', status: 'expired' }),
    ]);
    const asAlex = await h.panelOf(replayId);
    expect(asAlex).toMatchObject({ replayed: true, canWatchReplay: false });
    const answer = 'gaps' in asAlex ? asAlex.gaps.flatMap((gap) => gap.answers) : [];
    expect(answer).toEqual([expect.objectContaining({ visibility: 'withheld' })]);
    expect(h.publisher.pages.map((page) => [page.collabId, page.replayed])).toEqual([
      [replayId, true],
    ]);

    expect(waiting.collab).toMatchObject({ phase: 'sealing', replayed: false });
    expect(waiting.collab.activeKey).not.toBeNull();
    expect(waiting.turns.map((turn) => turn.status)).toEqual(['waiting_quota', 'waiting_quota']);
    const listed = await h.engine.panel({ workItemKey: 'KAN-1', collabId: null, actor: asA });
    expect(listed.breakouts.map((row) => [row.collabId, row.replayed])).toEqual([
      [waitingId, false],
      [replayId, true],
    ]);
    const usage = await h.memory.readUsage('2026-12-05');
    expect(usage).toMatchObject({ collabsStarted: 1, tokensIn: 0, tokensOut: 0 });
    expect(Object.keys(usage?.byRoute ?? {})).toEqual(['replay']);
    expect(
      await h.memory.recentDecisions({
        persona: 'alex',
        scenarioId: 'settings-sync',
        player: 'acc-1',
      }),
    ).toEqual([]);
  });

  it('opens the replay of a demo started with Alex as the invitee in the recorded seats, so it reaches its decisions with no provider call', async () => {
    const h = setup(decisionRun);
    await h.waitForQuota('alex');
    const waiting = await h.stateOf(waitingId);
    const personaOf = (seat: string) => waiting.seats.find((row) => row.seat === seat)?.persona;
    expect([personaOf('A'), personaOf('B'), waiting.collab.initiatorSeat]).toEqual([
      'sam',
      'alex',
      'A',
    ]);
    const calls = h.sent.length;

    expect(await h.press(asB)).toMatchObject({ ok: true, collabId: replayId, phase: 'sealing' });
    const opened = await h.stateOf(replayId);
    expect(opened.collab.initiatorSeat).toBe('B');
    expect(opened.seats.map((row) => [row.seat, row.persona]).toSorted()).toEqual([
      ['A', 'alex'],
      ['B', 'sam'],
    ]);
    const swapped = { A: 'B', B: 'A' } as const;
    expect(
      opened.evidence.map((row) => [row.objectId, row.seat, row.readers.A, row.readers.B]),
    ).toEqual(
      waiting.evidence.map((row) => [
        row.objectId,
        swapped[row.seat],
        row.readers.B,
        row.readers.A,
      ]),
    );
    expect(opened.briefItems.map((item) => [item.objectId, item.status])).toEqual(
      waiting.briefItems.map((item) => [item.objectId, item.status]),
    );
    const asSam = await h.panelOf(replayId, asB);
    expect(asSam).toMatchObject({
      phase: 'sealing',
      initiatorSeat: 'B',
      viewer: { actingAs: 'B' },
      seats: { A: { persona: 'alex' }, B: { persona: 'sam' } },
    });

    await h.queue.drain(h.worker);
    const escalated = await h.stateOf(replayId);
    expect(escalated.turns.filter((turn) => turn.status !== 'done')).toEqual([]);
    expect(escalated.collab.phase).toBe('escalated');
    expect(escalated.holds).toEqual([
      expect.objectContaining({ itemKind: 'answer', seat: 'B', status: 'held' }),
    ]);
    await h.decideAll(replayId);
    await h.queue.drain(h.worker);
    expect((await h.stateOf(replayId)).collab.phase).toBe('closed');
    expect(h.sent).toHaveLength(calls);
  });

  it('returns the one replay to a second press, to two presses at once and to a press after a crash', async () => {
    const h = setup(decisionRun);
    await h.waitForQuota();
    h.store.crashAt({
      match: ({ method, table }) => method === 'insert' && table === 'brief_item',
      when: 'after',
    });
    await expect(h.press()).rejects.toThrow(InjectedCrash);
    expect(await h.memory.load(replayId)).toBeNull();

    const both = await Promise.all([h.press(), h.press(asB)]);
    expect(both.map((result) => (result.ok ? result.collabId : result.error.code))).toEqual([
      replayId,
      replayId,
    ]);
    await h.queue.drain(h.worker);
    expect(await h.press()).toMatchObject({ ok: true, collabId: replayId, phase: 'escalated' });
    const collabs = await h.memory.findCollabs({ workItemKey: 'KAN-1' });
    expect(collabs.map((collab) => collab.id).toSorted()).toEqual([waitingId, replayId]);
    const replay = await h.stateOf(replayId);
    const waiting = await h.stateOf(waitingId);
    expect(replay.seats).toHaveLength(2);
    expect(replay.evidence).toHaveLength(waiting.evidence.length);
    expect(replay.briefItems.map((item) => [item.objectId, item.status])).toEqual(
      waiting.briefItems.map((item) => [item.objectId, item.status]),
    );
  });

  it('runs the echo check on a replay, so its reviews take the devil’s-advocate replies', async () => {
    const h = setup(echoRun);
    await h.waitForQuota();
    const calls = h.sent.length;
    expect(await h.press()).toMatchObject({ ok: true, collabId: replayId });
    await h.queue.drain(h.worker);
    const replay = await h.stateOf(replayId);
    expect(h.sent).toHaveLength(calls);
    expect(replay.collab).toMatchObject({ echo: true, phase: 'closed' });
    expect(replay.reviews).toHaveLength(2);
    expect(replay.log.filter((entry) => entry.effect === 'echo')).toHaveLength(1);
  });

  it('fails a recorded reply citing an object the breakout does not hold, after its one retry', async () => {
    const h = setup(unknownCitationRun);
    await h.waitForQuota();
    const calls = h.sent.length;
    expect(await h.press()).toMatchObject({ ok: true, collabId: replayId });
    await h.queue.drain(h.worker);
    const replay = await h.stateOf(replayId);
    expect(h.sent).toHaveLength(calls);
    expect(replay.collab.phase).toBe('sealing');
    expect(replay.positions.map((row) => row.seat)).toEqual(['B']);
    const failed = replay.turns.find((turn) => turn.id === `${replayId}:position:A`);
    expect(failed).toMatchObject({ status: 'failed', attempts: 2, route: 'replay' });
    expect(failed?.errorCode?.startsWith('reply:')).toBe(true);
  });

  it('refuses a replay to anyone but a participant, off a demo breakout and while no turn waits for quota', async () => {
    const h = setup(decisionRun);
    expect(codeOf(await h.press(asA, 'c404'))).toBe('not-found');
    expect(await h.openDemo()).toMatchObject({ ok: true, collabId: waitingId });
    expect(canWatch(await h.panelOf(waitingId))).toBe(false);
    expect(codeOf(await h.press())).toBe('wrong-phase');
    expect(codeOf(await h.press({ accountId: 'acc-9', actAs: 'A' }))).toBe('not-allowed');
    expect(codeOf(await h.press({ accountId: 'acc-1', actAs: null }))).toBe('not-allowed');

    const real = setup(decisionRun);
    const opened = await real.engine.openCollab({
      workItemKey: 'KAN-1',
      actor: asA,
      other: { kind: 'account', accountId: 'acc-2' },
      readLenses: () => Promise.resolve(realLenses),
    });
    expect(opened).toMatchObject({ ok: true, collabId: waitingId });
    expect(codeOf(await real.press())).toBe('not-allowed');

    const replayed = setup(decisionRun);
    await replayed.waitForQuota();
    expect(await replayed.press()).toMatchObject({ ok: true, collabId: replayId });
    expect(codeOf(await replayed.press(asA, replayId))).toBe('not-allowed');
    expect(await replayed.memory.load(`${replayId}:replay`)).toBeNull();
  });
});
