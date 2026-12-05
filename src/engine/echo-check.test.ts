import { describe, expect, it } from 'vitest';
import type {
  LensObject,
  ModelCall,
  ModelOutcome,
  ModelPing,
  ObjectId,
  OpenLenses,
  SeatId,
} from '../domain';
import { createLogger } from '../log';
import { createModelRoutes } from '../model';
import {
  FaultyStore,
  FixedClock,
  InlineQueue,
  InMemoryStore,
  RecordingNotifier,
  RecordingPublisher,
} from '../testing';
import type { StatementInfo } from '../testing';
import { createTurnsWorker } from '../turns';
import type { Actor } from './api';
import { createEngine, createTurnWork } from './ports';
import type { ModelAdapter, Ports } from './ports';

const collabId = 'c1';
const asA: Actor = { accountId: 'acc-1', actAs: 'A' };
const turnIdOf = (kind: 'position' | 'review', seat: SeatId) => `${collabId}:${kind}:${seat}`;
const devilsAdvocate = "Devil's advocate:";

const outputOf = (output: unknown): ModelOutcome => ({
  status: 'output',
  route: 'cloudflare',
  output,
  tokensIn: 100,
  tokensOut: 30,
});

class CountingModel implements ModelAdapter {
  readonly calls: ModelCall[] = [];
  private readonly answer: (call: ModelCall) => Promise<ModelOutcome>;

  constructor(answer: (call: ModelCall) => Promise<ModelOutcome>) {
    this.answer = answer;
  }

  call(call: ModelCall): Promise<ModelOutcome> {
    this.calls.push(call);
    return this.answer(call);
  }

  ping(): Promise<ModelPing> {
    return Promise.resolve({ routes: [], activeCheckSet: null });
  }
}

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

const lenses: OpenLenses = {
  kind: 'demo',
  scenarioId: 'settings-sync',
  workItem: lensObject('jira:KAN-1', 'sync-1', 'Settings sync rollout'),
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

const positionOf = (stance: string) =>
  outputOf({
    stance,
    claims: [{ text: 'The plan keeps a flag on every step', citations: ['confluence:100'] }],
  });

const emptyReview = outputOf({ gaps: [], asks: [] });

const setup = (model: CountingModel) => {
  const clock = new FixedClock('2026-12-05T09:00:00.000Z');
  const memory = new InMemoryStore();
  const store = new FaultyStore(memory);
  const queue = new InlineQueue(clock);
  const ports: Ports = {
    store,
    queue,
    notifier: new RecordingNotifier(),
    clock,
    model,
    publisher: new RecordingPublisher(),
  };
  const logger = createLogger(() => undefined);
  const options = { logger, newId: () => collabId };
  const engine = createEngine(ports, {}, options);
  const work = createTurnWork(ports, options);
  let leases = 0;
  const worker = createTurnsWorker({
    work,
    model,
    publisher: ports.publisher,
    logger,
    newLeaseToken: () => {
      leases += 1;
      return `lease-${String(leases)}`;
    },
  });
  const seal = async () => {
    await engine.openCollab({
      workItemKey: 'KAN-1',
      actor: asA,
      other: { kind: 'persona', persona: 'sam' },
      readLenses: () => Promise.resolve(lenses),
    });
    const approved = await engine.approveBrief({
      collabId,
      actor: asA,
      removedObjectIds: [],
      readLenses: () => Promise.reject(new Error('lens-read-not-allowed')),
    });
    expect(approved).toMatchObject({ ok: true, phase: 'sealing' });
  };
  const stateOf = async () => {
    const state = await memory.load(collabId);
    if (state === null) throw new Error('no collab');
    return state;
  };
  return { store, queue, engine, worker, seal, stateOf };
};

const isReveal = ({ method, table, args }: StatementInfo): boolean =>
  method === 'update' &&
  table === 'collab' &&
  (args[1] as { phase?: string }).phase === 'reviewing';

const scripted = (stanceB: string) =>
  new CountingModel((call) =>
    Promise.resolve(
      call.turnId === turnIdOf('position', 'A')
        ? positionOf('Ship it behind a flag.')
        : call.turnId === turnIdOf('position', 'B')
          ? positionOf(stanceB)
          : emptyReview,
    ),
  );

describe('the echo check', () => {
  it('writes echo in the reveal statement, logs it once and runs both reviews in devil’s-advocate mode with no extra model call', async () => {
    const model = scripted('ship it, behind a FLAG');
    const h = setup(model);
    await h.seal();
    const reveals: { guard: unknown; patch: unknown; callsSoFar: number }[] = [];
    h.store.crashAt({
      match: (statement) => {
        if (isReveal(statement)) {
          const [guard, patch] = statement.args;
          reveals.push({ guard, patch, callsSoFar: model.calls.length });
        }
        return false;
      },
      when: 'after',
    });
    await h.queue.drain(h.worker);
    const state = await h.stateOf();
    expect(reveals.length).toBeGreaterThan(0);
    for (const reveal of reveals) {
      expect(reveal).toEqual({
        guard: { id: collabId, phase: 'sealing' },
        patch: expect.objectContaining({ phase: 'reviewing', echo: true }) as unknown,
        callsSoFar: 2,
      });
    }
    expect(model.calls).toHaveLength(4);
    expect(state.turns.map((turn) => turn.kind).toSorted()).toEqual([
      'position',
      'position',
      'publish',
      'review',
      'review',
    ]);
    const reviews = model.calls.filter((call) => call.turnId.includes(':review:'));
    expect(reviews.map((call) => call.replay?.key.mode)).toEqual([
      'devils-advocate',
      'devils-advocate',
    ]);
    for (const call of reviews) expect(call.prompt.system).toContain(devilsAdvocate);
    for (const call of model.calls.filter((row) => row.turnId.includes(':position:'))) {
      expect(call.replay?.key.mode).toBe('normal');
      expect(call.prompt.system).not.toContain(devilsAdvocate);
    }
    const echoes = state.log.filter((entry) => entry.effect === 'echo');
    expect(echoes).toEqual([
      expect.objectContaining({
        effectKey: 'echo',
        actor: 'app',
        at: state.collab.revealedAt,
        objectIds: [],
        refId: null,
      }),
    ]);
    const view = await h.engine.panel({ workItemKey: 'KAN-1', collabId, actor: asA });
    expect('echo' in view && view.echo).toEqual({ detected: true, mode: 'devils-advocate' });
  });

  it('leaves a breakout whose stances differ out of echo, with normal reviews and no echo entry', async () => {
    const model = scripted('Hold it until the load test has run.');
    const h = setup(model);
    await h.seal();
    await h.queue.drain(h.worker);
    const state = await h.stateOf();
    expect(state.collab.echo).toBe(false);
    expect(state.log.some((entry) => entry.effect === 'echo')).toBe(false);
    const reviews = model.calls.filter((call) => call.turnId.includes(':review:'));
    expect(reviews.map((call) => call.replay?.key.mode)).toEqual(['normal', 'normal']);
    for (const call of reviews) expect(call.prompt.system).not.toContain(devilsAdvocate);
  });

  it('runs the echo check set to the end only because its reviews ran in devil’s-advocate mode', async () => {
    const routes = createModelRoutes({
      io: {
        fetch: () => Promise.reject(new Error('no provider in this test')),
        clock: { now: () => new Date('2026-12-05T09:00:00.000Z') },
        env: { REPLAY_SET: 'echo' },
      },
      logger: createLogger(() => undefined),
      recordedRuns: [],
    });
    const outcomes: ModelOutcome[] = [];
    const model = new CountingModel(async (call) => {
      const outcome = await routes.call(call);
      outcomes.push(outcome);
      return outcome;
    });
    const h = setup(model);
    await h.seal();
    await h.queue.drain(h.worker);
    const state = await h.stateOf();
    expect(state.collab).toMatchObject({ echo: true, phase: 'closed' });
    expect(model.calls).toHaveLength(4);
    expect(outcomes.every((row) => row.status === 'output' && row.route === 'replay')).toBe(true);
    expect(state.turns.every((turn) => turn.status === 'done')).toBe(true);
    expect(state.log.filter((entry) => entry.effectKey === 'echo')).toHaveLength(1);
  });
});
