import {
  budgetPrompt,
  modelTools,
  parsePosition,
  promptBudget,
  seedObjectsOf,
  visibleSet,
} from '../src/domain';
import type {
  CollabState,
  EvidenceObject,
  LiveRoute,
  ModelCall,
  ModelOutcome,
  ObjectId,
  PersonaId,
  RecordedReply,
  Scenario,
  SeededHistory,
} from '../src/domain';
import type { ModelAdapter } from '../src/engine';
import { createEngine, createTurnWork } from '../src/engine/ports';
import { liveRouteConfigs } from '../src/model';
import {
  FixedClock,
  fixtureLensReads,
  InMemoryStore,
  InlineQueue,
  RecordingNotifier,
  RecordingPublisher,
  scenarioLenses,
} from '../src/testing';
import { createTurnsWorker } from '../src/turns';
import { scorePlantedGaps, toSeedRefs } from './score';
import type { BaselineRunRecord } from './score';

const silentLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

/** Outcome of running one baseline trial. */
export type TrialOutcome =
  | { readonly status: 'completed'; readonly record: BaselineRunRecord }
  | { readonly status: 'quota_spent'; readonly reason: string }
  | { readonly status: 'failed'; readonly reason: string };

const modelNameOf = (route: LiveRoute): string =>
  liveRouteConfigs.find((config) => config.route === route)?.model ?? '@cf/openai/gpt-oss-120b';

const workItemKeyOf = (scenario: Scenario): string =>
  `BASE-${scenario.id.slice(0, 3).toUpperCase()}`;

const singleAgentProtocol = (scenario: Scenario): string =>
  [
    'You are a single shared-context reviewer analysing a Jira decision with full access to both stakeholders\u2019 evidence, agent cards and decision history.',
    `Question: ${scenario.question}`,
    'Identify every weakness, risk, trade-off and open gap supported by the evidence.',
    'Answer strictly by calling submit_position. Give one clear stance and thorough claims covering each risk.',
    'Cite every supporting object using its exact id as shown before its title (for example confluence:sync-cost or jira-comment:api-pentest-private), never a bare number.',
  ].join(' ');

/** Builds the combined shared-context `CollabState` (both personas' evidence, cards and seeded history) for seat A. */
export const buildSingleAgentState = (scenario: Scenario, at: string): CollabState => {
  const workItemKey = workItemKeyOf(scenario);
  const lenses = scenarioLenses(scenario, workItemKey, 'sam');
  if (lenses.kind !== 'demo') throw new Error('Expected demo scenario lenses.');

  const rows: EvidenceObject[] = [];
  const seen = new Set<ObjectId>();
  const push = (row: EvidenceObject) => {
    if (seen.has(row.objectId)) return;
    seen.add(row.objectId);
    rows.push(row);
  };

  push({
    collabId: 'single-agent',
    seat: 'A',
    objectId: lenses.workItem.objectId,
    seedKey: lenses.workItem.seedKey,
    kind: lenses.workItem.kind,
    title: lenses.workItem.title,
    excerpt: lenses.workItem.excerpt,
    sourceUrl: lenses.workItem.sourceUrl,
    linkedToWorkItem: true,
    restricted: false,
    parentWorkItemKey: null,
    readers: { A: true, B: true },
    fetchedAt: at,
  });

  for (const side of [lenses.initiator, lenses.other]) {
    for (const object of side.lens.objects) {
      push({
        collabId: 'single-agent',
        seat: 'A',
        objectId: object.objectId,
        seedKey: object.seedKey,
        kind: object.kind,
        title: object.title,
        excerpt: object.excerpt,
        sourceUrl: object.sourceUrl,
        linkedToWorkItem: object.linkedToWorkItem,
        restricted: false,
        parentWorkItemKey: object.parentWorkItemKey,
        readers: { A: true, B: true },
        fetchedAt: at,
      });
    }
    for (const history of scenario.personas[side.persona].history) {
      push({
        collabId: 'single-agent',
        seat: 'A',
        objectId: `history:${history.seedKey}`,
        seedKey: history.seedKey,
        kind: 'memory',
        title: history.title,
        excerpt: `${history.outcome} — ${history.reason}`,
        sourceUrl: `/fixture/${scenario.id}/${history.seedKey}`,
        linkedToWorkItem: false,
        restricted: false,
        parentWorkItemKey: null,
        readers: { A: true, B: true },
        fetchedAt: at,
      });
    }
  }

  return {
    collab: {
      id: 'single-agent',
      workItemKey,
      activeKey: `${workItemKey}:A:B`,
      kind: 'demo',
      replayed: false,
      scenarioId: scenario.id,
      assignee: null,
      initiatorSeat: 'A',
      phase: 'sealing',
      version: 1,
      echo: false,
      revealedAt: null,
      closedAt: null,
      pageId: null,
      pageVersion: null,
      reopenDecisionId: null,
      reopenReason: null,
      createdAt: at,
    },
    seats: [
      {
        collabId: 'single-agent',
        seat: 'A',
        kind: 'persona',
        persona: 'alex',
        accountId: 'baseline-runner',
        displayName: 'Shared agent',
        domain: null,
        cardStatus: 'present',
      },
      {
        collabId: 'single-agent',
        seat: 'B',
        kind: 'persona',
        persona: 'sam',
        accountId: 'baseline-runner',
        displayName: 'Peer',
        domain: null,
        cardStatus: 'present',
      },
    ],
    evidence: rows,
    briefItems: [],
    turns: [],
    positions: [],
    reviews: [],
    gaps: [],
    asks: [],
    holds: [],
    decisions: [],
    log: [],
  };
};

/** Executes one single shared-context agent trial through `ModelAdapter` using a branded `VisibleView` prompt. */
export const runSingleAgentTrial = async (
  scenario: Scenario,
  runIndex: number,
  model: ModelAdapter,
  now: () => string,
): Promise<TrialOutcome> => {
  const recordedAt = now();
  const state = buildSingleAgentState(scenario, recordedAt);
  const viewResult = visibleSet(state, { kind: 'position', seat: 'A' });
  if (!viewResult.ok) {
    return { status: 'failed', reason: `visibleSet failed: ${viewResult.reason}` };
  }

  const budgeted = budgetPrompt(viewResult.view, {
    rules: singleAgentProtocol(scenario),
    tool: modelTools.position,
  });
  const call: ModelCall = {
    turnId: `baseline:${scenario.id}:single:${String(runIndex)}`,
    replay: null,
    prompt: budgeted.prompt,
    tool: modelTools.position,
    maxCompletionTokens: promptBudget.output,
  };

  let totalIn = 0;
  let totalOut = 0;
  let lastRoute: LiveRoute = 'cloudflare';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const outcome = await model.call(call);
    if (outcome.status === 'quota-spent') {
      return { status: 'quota_spent', reason: 'Model quota spent during single-agent trial.' };
    }
    if (outcome.status !== 'output') {
      return { status: 'failed', reason: `single-agent ${outcome.status}` };
    }
    totalIn += outcome.tokensIn;
    totalOut += outcome.tokensOut;
    if (outcome.route === 'cloudflare' || outcome.route === 'groq') {
      lastRoute = outcome.route;
    }
    const parsed = parsePosition(outcome.output);
    if (!parsed.ok) continue;

    const idToSeedKey = new Map<string, string>();
    for (const row of state.evidence) {
      if (row.seedKey !== null) idToSeedKey.set(row.objectId, row.seedKey);
    }
    const citedIds = parsed.value.claims.flatMap((claim) => claim.citations);
    const scored = scorePlantedGaps(scenario, citedIds, idToSeedKey);
    return {
      status: 'completed',
      record: {
        scenarioId: scenario.id,
        arm: 'single-agent',
        runIndex,
        recordedAt,
        route: lastRoute,
        model: modelNameOf(lastRoute),
        tokensIn: totalIn,
        tokensOut: totalOut,
        plantedGapIds: scored.plantedGapIds,
        caughtGapIds: scored.caughtGapIds,
        citedSeedKeys: scored.citedSeedKeys,
        echoDetected: false,
      },
    };
  }
  return { status: 'failed', reason: 'Single-agent reply failed schema validation twice.' };
};

/** Executes one full Breakout Bubble trial on the real engine + turns worker + fakes, recording portable `seed:` replies. */
export const runBreakoutBubbleTrial = async (
  scenario: Scenario,
  runIndex: number,
  model: ModelAdapter,
  now: () => string,
  realSleep?: (milliseconds: number) => Promise<void>,
): Promise<TrialOutcome> => {
  const startedAt = now();
  const clock = new FixedClock(startedAt);
  const store = new InMemoryStore();
  const queue = new InlineQueue({
    now: () => clock.now(),
    sleep: async (milliseconds: number): Promise<void> => {
      await clock.sleep(milliseconds);
      if (realSleep !== undefined && milliseconds > 0) {
        await realSleep(milliseconds);
      }
    },
  });
  const notifier = new RecordingNotifier();
  const publisher = new RecordingPublisher();
  const workItemKey = workItemKeyOf(scenario);

  const capturedReplies: {
    readonly key: {
      readonly kind: 'position' | 'review' | 'answer';
      readonly persona: PersonaId;
      readonly index: number;
      readonly mode: 'normal' | 'devils-advocate';
    };
    readonly output: unknown;
    readonly seedObjects: Readonly<Record<string, ObjectId>>;
  }[] = [];

  let quotaSpent = false;
  let lastRoute: LiveRoute = 'cloudflare';
  const modelErrors: string[] = [];
  const recordingModel: ModelAdapter = {
    ping: () => model.ping(),
    call: async (call: ModelCall): Promise<ModelOutcome> => {
      const outcome = await model.call(call);
      if (outcome.status === 'quota-spent') {
        quotaSpent = true;
      } else if (outcome.status === 'output') {
        if (outcome.route === 'cloudflare' || outcome.route === 'groq') {
          lastRoute = outcome.route;
        }
        if (call.replay !== null) {
          capturedReplies.push({
            key: {
              kind: call.replay.key.kind,
              persona: call.replay.key.persona,
              index: call.replay.key.index,
              mode: call.replay.key.mode,
            },
            output: outcome.output,
            seedObjects: call.replay.seedObjects,
          });
        }
      } else if (outcome.status === 'rate-limited') {
        modelErrors.push(`${outcome.route}:rate-limited(${String(outcome.retryAfterSeconds)}s)`);
      } else {
        modelErrors.push(`${outcome.route}:${outcome.code}`);
      }
      return outcome;
    },
  };

  const ports = { store, queue, notifier, clock, model: recordingModel, publisher };
  const seededHistory: SeededHistory = {
    [scenario.id]: {
      alex: scenario.personas.alex.history,
      sam: scenario.personas.sam.history,
    },
  };
  const engine = createEngine(ports, seededHistory, { logger: silentLogger, startsPerDay: 100 });
  const work = createTurnWork(ports, { logger: silentLogger, startsPerDay: 100 });
  let leaseCounter = 0;
  const worker = createTurnsWorker({
    work,
    model: recordingModel,
    publisher,
    logger: silentLogger,
    newLeaseToken: () => `baseline-lease-${String(++leaseCounter)}`,
  });

  const reads = fixtureLensReads({ [workItemKey]: scenario });
  const opened = await engine.openCollab({
    workItemKey,
    actor: { accountId: 'baseline-runner', actAs: null },
    other: { kind: 'persona', persona: 'sam' },
    readLenses: reads.readForOpen,
  });
  if (!opened.ok) {
    return { status: 'failed', reason: `openCollab refused: ${opened.error.code}` };
  }

  const approved = await engine.approveBrief({
    collabId: opened.collabId,
    actor: { accountId: 'baseline-runner', actAs: 'A' },
    removedObjectIds: [],
    readLenses: reads.readForApprove,
  });
  if (!approved.ok) {
    return { status: 'failed', reason: `approveBrief refused: ${approved.error.code}` };
  }

  try {
    await queue.drain(worker, { maxDeliveries: 60 });
  } catch (cause: unknown) {
    const message = cause instanceof Error ? cause.message : String(cause);
    const errorSuffix =
      modelErrors.length > 0 ? ` errors=[${modelErrors.slice(-5).join(', ')}]` : '';
    return { status: 'failed', reason: `${message}${errorSuffix}` };
  }

  const state = await store.load(opened.collabId);
  if (state === null) {
    return { status: 'failed', reason: 'Collab state missing after drain.' };
  }
  if (quotaSpent || state.turns.some((turn) => turn.status === 'waiting_quota')) {
    return { status: 'quota_spent', reason: 'Model quota spent during breakout trial.' };
  }

  const reviewReady =
    state.collab.phase === 'escalated' ||
    state.collab.phase === 'recording' ||
    state.collab.phase === 'closed';
  if (!reviewReady) {
    const turnSummary = state.turns
      .map(
        (turn) =>
          `${turn.kind}(${turn.seat ?? '-'}:${turn.status}${turn.errorCode === null ? '' : `:${turn.errorCode}`},att=${String(turn.attempts)})`,
      )
      .join(', ');
    const heldCount = state.holds.filter((hold) => hold.status === 'held').length;
    const errorSuffix = modelErrors.length > 0 ? ` errors=[${modelErrors.join(', ')}]` : '';
    return {
      status: 'failed',
      reason: `Breakout stopped in phase ${state.collab.phase} (holds=${String(heldCount)}; turns=[${turnSummary}]${errorSuffix}).`,
    };
  }

  const tokensIn = state.turns.reduce((sum, turn) => sum + turn.tokensIn, 0);
  const tokensOut = state.turns.reduce((sum, turn) => sum + turn.tokensOut, 0);
  const idToSeedKey = new Map<string, string>();
  for (const row of state.evidence) {
    if (row.seedKey !== null) idToSeedKey.set(row.objectId, row.seedKey);
  }
  const citedIds: string[] = [
    ...state.positions.flatMap((pos) => pos.claims.flatMap((claim) => claim.citations)),
    ...state.gaps.flatMap((gap) => gap.citations),
    ...state.asks.flatMap((ask) => ask.citations),
  ];
  const scored = scorePlantedGaps(scenario, citedIds, idToSeedKey);
  const fallbackSeedObjects = seedObjectsOf(state.evidence);
  const dedupedReplies = new Map<string, RecordedReply>();
  for (const entry of capturedReplies) {
    const id = `${entry.key.kind}:${entry.key.persona}:${String(entry.key.index)}:${entry.key.mode}`;
    dedupedReplies.set(id, {
      ...entry.key,
      output: toSeedRefs(entry.output, { ...fallbackSeedObjects, ...entry.seedObjects }),
    });
  }

  return {
    status: 'completed',
    record: {
      scenarioId: scenario.id,
      arm: 'breakout-bubble',
      runIndex,
      recordedAt: startedAt,
      route: lastRoute,
      model: modelNameOf(lastRoute),
      tokensIn,
      tokensOut,
      plantedGapIds: scored.plantedGapIds,
      caughtGapIds: scored.caughtGapIds,
      citedSeedKeys: scored.citedSeedKeys,
      echoDetected: state.collab.echo,
      replies: [...dedupedReplies.values()],
    },
  };
};
