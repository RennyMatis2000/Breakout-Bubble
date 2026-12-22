import {
  addSeconds,
  answerAskOf,
  answerTokenCeiling,
  checkCitations,
  checkTargets,
  collabTokens,
  isMcpSeat,
  parseAnswer,
  parseReview,
  plan,
  planIsEmpty,
  publishTurnIdOf,
  resultKeyOf,
  seedObjectsOf,
  storedResult,
  utcDayOf,
  visibleSet,
} from '../domain';
import type {
  AnswerReply,
  Collab,
  CollabState,
  ModelOutcome,
  ObjectId,
  Phase,
  PositionReply,
  PublishOutcome,
  ReviewBody,
  Turn,
  VisibleResult,
} from '../domain';
import type {
  ClaimedPublish,
  ClaimedTurn,
  CreateTurnWork,
  DeliveryOutcome,
  Patch,
  Tables,
  TurnCall,
  TurnEvent,
  TurnStart,
  TurnWork,
} from './contract';
import { leaseSeconds, makeCore } from './core';
import type { Core } from './core';
import { decisionPage } from './decision';
import { checkPosition, positionRowOf } from './position';

/** The prefix of an error code that a rejected reply left, which the second attempt carries back to the model. */
export const replyErrorPrefix = 'reply:';

/** How many claims a publish turn gets before a Confluence error other than a rate limit fails it; a model turn gets 2. */
export const publishAttempts = 5;

const maxAttemptsOf = (kind: Turn['kind']): number => (kind === 'publish' ? publishAttempts : 2);

const rateLimited = (code: string): boolean => code.endsWith('-http-429');

const settled: TurnStart = { kind: 'settled' };
const done: DeliveryOutcome = { status: 'done' };

const secondsUntil = (from: string, to: string): number =>
  Math.max(1, Math.ceil((Date.parse(to) - Date.parse(from)) / 1000));

const turnOf = (state: CollabState, turnId: string): Turn | undefined =>
  state.turns.find((row) => row.collabId === state.collab.id && row.id === turnId);

const publishLive = (state: CollabState, turn: Turn): boolean =>
  state.collab.phase === 'recording' &&
  turn.id === publishTurnIdOf(state.collab.id, state.collab.version) &&
  !state.decisions.some((row) => row.collabId === state.collab.id && row.status !== 'decided');

const settledResult = (state: CollabState, turn: Turn): boolean =>
  storedResult(state, turn) || (turn.kind === 'publish' && !publishLive(state, turn));

const sweptPhases: readonly Phase[] = ['sealing', 'reviewing', 'escalated', 'recording'];

const sweepBatchSize = 10;
const hourMs = 3_600_000;

const sweepBatch = (collabs: readonly Collab[], now: string): readonly Collab[] => {
  if (collabs.length <= sweepBatchSize) return collabs;
  const groups = Math.ceil(collabs.length / sweepBatchSize);
  const current = Math.floor(Date.parse(now) / hourMs) % groups;
  return collabs
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    .filter((_, index) => index % groups === current);
};

const codePattern = /^[a-z0-9:-]{1,64}$/;

const claimedKey = (turn: ClaimedTurn): string =>
  resultKeyOf({ id: turn.event.turnId, kind: turn.kind, seat: turn.view.seat });

type TurnPatch = Patch<Tables['turn']>;

/** The turn steps of Flow 9 over the shared core. */
export const turnWorkOf = (core: Core): TurnWork => {
  const { store, logger } = core;

  const fenced = (turn: ClaimedTurn, patch: TurnPatch): Promise<number> =>
    store.update(
      'turn',
      { id: turn.event.turnId, status: 'running', leaseToken: turn.leaseToken },
      patch,
    );

  const revive = (turn: ClaimedTurn): Promise<number> =>
    store.update(
      'turn',
      { id: turn.event.turnId, status: 'failed', leaseToken: turn.leaseToken },
      { status: 'running', leaseUntil: addSeconds(core.now(), leaseSeconds), errorCode: null },
    );

  const markDone = async (
    event: TurnEvent,
    leaseToken: string,
    resultKey: string,
    patch: TurnPatch,
  ): Promise<void> => {
    await core.appendResultLog(event.collabId, resultKey);
    const marked = await store.update(
      'turn',
      { id: event.turnId, status: 'running', leaseToken },
      { ...patch, status: 'done', leaseUntil: null, leaseToken: null, errorCode: null },
    );
    if (marked === 0) {
      logger.warn('turn.lease-lost', { collabId: event.collabId, turnId: event.turnId });
    }
    const state = await core.ensureFollowUps(event.collabId);
    if (marked > 0 && state !== null) await core.notify(state.collab);
  };

  const storedNow = async (event: TurnEvent): Promise<Turn | null> => {
    const state = await store.load(event.collabId);
    const turn = state === null ? undefined : turnOf(state, event.turnId);
    return state !== null && turn !== undefined && settledResult(state, turn) ? turn : null;
  };

  const settleOrTakeOver = async (
    event: TurnEvent,
    leaseToken: string,
    resultKey: string,
    patch: TurnPatch,
    kept: TurnPatch,
  ): Promise<'changed' | 'taken-over' | 'lease-lost'> => {
    const changed = await store.update(
      'turn',
      { id: event.turnId, status: 'running', leaseToken, noStoredResult: true },
      patch,
    );
    if (changed > 0) return 'changed';
    if ((await storedNow(event)) === null) return 'lease-lost';
    await markDone(event, leaseToken, resultKey, kept);
    return 'taken-over';
  };

  const takeOver = async (
    event: TurnEvent,
    turn: Turn,
    now: string,
    leaseToken: string,
  ): Promise<void> => {
    const taken = await store.update(
      'turn',
      { id: turn.id, status: 'running', leaseUntil: { lt: now } },
      { leaseUntil: addSeconds(now, leaseSeconds), leaseToken },
    );
    if (taken > 0) await markDone(event, leaseToken, resultKeyOf(turn), {});
  };

  const takeOverOrExhaust = async (event: TurnEvent, leaseToken: string): Promise<TurnStart> => {
    const state = await store.load(event.collabId);
    const turn = state === null ? undefined : turnOf(state, event.turnId);
    if (state === null || turn === undefined) return settled;
    const now = core.now();
    if (turn.status !== 'running') {
      await core.ensureFollowUps(event.collabId);
      return settled;
    }
    if (turn.leaseUntil !== null && turn.leaseUntil >= now) {
      return { kind: 'busy', retryAfterSeconds: secondsUntil(now, turn.leaseUntil) };
    }
    if (settledResult(state, turn)) {
      await takeOver(event, turn, now, leaseToken);
      return settled;
    }
    const failed = await store.update(
      'turn',
      {
        id: turn.id,
        status: 'running',
        leaseUntil: { lt: now },
        attempts: { gte: maxAttemptsOf(turn.kind) },
        noStoredResult: true,
      },
      {
        status: 'failed',
        leaseUntil: null,
        errorCode: turn.errorCode ?? 'lease-expired',
      },
    );
    if (failed === 0) {
      const stored = await storedNow(event);
      if (stored !== null) {
        await takeOver(event, stored, now, leaseToken);
        return settled;
      }
    }
    const after = await core.ensureFollowUps(event.collabId);
    if (failed > 0 && after !== null) await core.notify(after.collab);
    return settled;
  };

  const begin = async (event: TurnEvent, leaseToken: string): Promise<TurnStart> => {
    const state = await store.load(event.collabId);
    const turn = state === null ? undefined : turnOf(state, event.turnId);
    if (state === null || turn === undefined) {
      logger.warn('turn.unknown', { collabId: event.collabId, turnId: event.turnId });
      return settled;
    }
    const { kind, seat } = turn;
    if (kind !== 'publish' && seat === null) {
      logger.warn('turn.unsupported', { turnId: turn.id, kind });
      return settled;
    }
    if (kind === 'position' && seat !== null && isMcpSeat(state, seat)) {
      logger.warn('turn.mcp-seat', { collabId: event.collabId, turnId: turn.id, seat });
      return settled;
    }
    const resultKey = resultKeyOf(turn);
    if (turn.status === 'done' || turn.status === 'failed' || turn.status === 'waiting_quota') {
      await core.ensureFollowUps(event.collabId);
      return settled;
    }
    const now = core.now();
    if (turn.status === 'running' && turn.leaseUntil !== null && turn.leaseUntil >= now) {
      return { kind: 'busy', retryAfterSeconds: secondsUntil(now, turn.leaseUntil) };
    }
    const claimed = await store.update(
      'turn',
      {
        id: turn.id,
        attempts: { lt: maxAttemptsOf(kind) },
        or: [{ status: 'queued' }, { status: 'running', leaseUntil: { lt: now } }],
      },
      {
        status: 'running',
        leaseUntil: addSeconds(now, leaseSeconds),
        leaseToken,
        attempts: { add: 1 },
      },
    );
    if (claimed === 0) return takeOverOrExhaust(event, leaseToken);

    const current = await store.load(event.collabId);
    const mine = current === null ? undefined : turnOf(current, event.turnId);
    if (current === null || mine === undefined) return settled;
    if (settledResult(current, mine)) {
      await markDone(event, leaseToken, resultKey, {});
      return settled;
    }
    if (kind === 'publish' || seat === null) {
      return {
        kind: 'publish',
        turn: { event, leaseToken, attempt: mine.attempts, page: decisionPage(current) },
      };
    }
    if (kind === 'answer' && collabTokens(current) >= answerTokenCeiling) {
      await store.update(
        'ask',
        { collabId: event.collabId, status: 'open' },
        { status: 'expired' },
      );
      logger.warn('turn.token-ceiling', {
        collabId: event.collabId,
        turnId: event.turnId,
        count: collabTokens(current),
      });
      await markDone(event, leaseToken, resultKey, {});
      return settled;
    }
    const asked = kind === 'answer' ? answerAskOf(current, event.turnId) : null;
    const visible: VisibleResult =
      kind !== 'answer'
        ? visibleSet(current, { kind, seat })
        : asked === null
          ? { ok: false, reason: 'question-withheld' }
          : visibleSet(current, { kind, seat, askId: asked.ask.id });
    const previousError =
      mine.attempts >= 2 && mine.errorCode?.startsWith(replyErrorPrefix) === true
        ? mine.errorCode.slice(replyErrorPrefix.length)
        : null;
    if (!visible.ok) {
      await settleOrTakeOver(
        event,
        leaseToken,
        resultKey,
        {
          status: 'failed',
          attempts: { add: -1 },
          leaseUntil: null,
          leaseToken: null,
          errorCode: `view:${visible.reason}`,
        },
        {},
      );
      return settled;
    }
    const { collab } = current;
    const persona = current.seats.find((row) => row.seat === seat)?.persona ?? null;
    const replay =
      collab.kind === 'demo' && collab.scenarioId !== null && persona !== null
        ? {
            key: {
              scenarioId: collab.scenarioId,
              kind,
              persona,
              index: asked?.index ?? 0,
              mode: visible.view.mode,
            },
            seedObjects: seedObjectsOf(current.evidence),
            replayed: collab.replayed,
          }
        : null;
    return {
      kind: 'claimed',
      turn: {
        event,
        leaseToken,
        kind,
        attempt: mine.attempts,
        view: visible.view,
        replay,
        previousError,
      },
    };
  };

  const failAttempt = async (
    turn: ClaimedTurn,
    reason: string,
    patch: TurnPatch,
  ): Promise<DeliveryOutcome> => {
    const exhausted = turn.attempt >= 2;
    const settledAs = await settleOrTakeOver(
      turn.event,
      turn.leaseToken,
      claimedKey(turn),
      {
        ...patch,
        status: exhausted ? 'failed' : 'queued',
        leaseUntil: null,
        leaseToken: null,
        errorCode: `${replyErrorPrefix}${reason}`,
      },
      patch,
    );
    logger.warn('turn.reply-rejected', {
      turnId: turn.event.turnId,
      attempts: turn.attempt,
      status: settledAs !== 'changed' ? settledAs : exhausted ? 'failed' : 'queued',
    });
    if (settledAs === 'changed') {
      const state = await core.ensureFollowUps(turn.event.collabId);
      if (exhausted && state !== null) await core.notify(state.collab);
    }
    return done;
  };

  const submitPosition = async (
    turn: ClaimedTurn,
    reply: PositionReply,
    patch: TurnPatch,
  ): Promise<DeliveryOutcome> => {
    const row = positionRowOf(
      turn.event.collabId,
      turn.view.seat,
      reply,
      core.now(),
      turn.event.turnId,
    );
    const stored = await store.insertPositionWhileLeased(row, turn.leaseToken);
    if (stored === 0 && (await revive(turn)) > 0) {
      await store.insertPositionWhileLeased(row, turn.leaseToken);
    }
    await markDone(turn.event, turn.leaseToken, claimedKey(turn), patch);
    return done;
  };

  const submitReview = async (
    turn: ClaimedTurn,
    body: ReviewBody,
    patch: TurnPatch,
  ): Promise<DeliveryOutcome> => {
    const row = {
      collabId: turn.event.collabId,
      seat: turn.view.seat,
      body,
      submittedAt: core.now(),
      turnId: turn.event.turnId,
    };
    const stored = await store.insertReviewWhileLeased(row, turn.leaseToken);
    if (stored === 0 && (await revive(turn)) > 0) {
      await store.insertReviewWhileLeased(row, turn.leaseToken);
    }
    await core.ensureFollowUps(turn.event.collabId);
    await markDone(turn.event, turn.leaseToken, claimedKey(turn), patch);
    return done;
  };

  const submitAnswer = async (
    turn: ClaimedTurn,
    askId: string,
    reply: AnswerReply,
    patch: TurnPatch,
  ): Promise<DeliveryOutcome> => {
    await store.update(
      'ask',
      { id: askId, collabId: turn.event.collabId, status: 'open' },
      { status: 'answered', answer: reply.answer, citations: reply.citations },
    );
    await core.ensureFollowUps(turn.event.collabId);
    await markDone(turn.event, turn.leaseToken, claimedKey(turn), patch);
    return done;
  };

  const submitOutput = (
    turn: ClaimedTurn,
    output: unknown,
    patch: TurnPatch,
  ): Promise<DeliveryOutcome> => {
    if (turn.kind === 'answer') {
      const parsed = parseAnswer(output);
      if (!parsed.ok) return failAttempt(turn, parsed.reason, patch);
      const cited = checkCitations(turn.view, [
        { path: 'citations', citations: parsed.value.citations },
      ]);
      if (!cited.ok) return failAttempt(turn, cited.reason, patch);
      const askId = turn.view.question?.askId;
      if (askId === undefined) return failAttempt(turn, 'question is missing', patch);
      return submitAnswer(turn, askId, parsed.value, patch);
    }
    if (turn.kind === 'review') {
      const parsed = parseReview(output);
      if (!parsed.ok) return failAttempt(turn, parsed.reason, patch);
      const targeted = checkTargets(
        turn.view,
        parsed.value.gaps.map((gap) => gap.targetClaim),
      );
      if (!targeted.ok) return failAttempt(turn, targeted.reason, patch);
      const cited = checkCitations(
        turn.view,
        parsed.value.gaps.map((gap, at) => ({
          path: `gaps[${String(at)}].citations`,
          citations: gap.citations,
        })),
      );
      if (!cited.ok) return failAttempt(turn, cited.reason, patch);
      return submitReview(turn, parsed.value, patch);
    }
    const checked = checkPosition(turn.view, output);
    if (!checked.ok) return failAttempt(turn, checked.reason, patch);
    return submitPosition(turn, checked.value, patch);
  };

  const recordUsage = async (outcome: Extract<ModelOutcome, { status: 'output' }>) => {
    const day = utcDayOf(core.now());
    await store.insert('site_usage', [
      { day, collabsStarted: 0, tokensIn: 0, tokensOut: 0, byRoute: {} },
    ]);
    await store.addUsage(day, outcome.route, {
      tokensIn: outcome.tokensIn,
      tokensOut: outcome.tokensOut,
    });
  };

  const finish = async (turn: ClaimedTurn, call: TurnCall): Promise<DeliveryOutcome> => {
    const { outcome } = call;
    const objectIds: readonly ObjectId[] = call.objectIds;
    if (outcome.status === 'output') {
      await recordUsage(outcome);
      const patch: TurnPatch = {
        route: outcome.route,
        tokensIn: { add: outcome.tokensIn },
        tokensOut: { add: outcome.tokensOut },
        objectIds,
      };
      return submitOutput(turn, outcome.output, patch);
    }
    if (outcome.status === 'quota-spent') {
      await fenced(turn, {
        status: 'waiting_quota',
        attempts: { add: -1 },
        waitingSince: core.now(),
        leaseUntil: null,
        leaseToken: null,
        errorCode: 'quota-spent',
        objectIds,
      });
      const state = await store.load(turn.event.collabId);
      if (state !== null) await core.notify(state.collab);
      return done;
    }
    const code =
      outcome.status === 'rate-limited'
        ? `rate-limited:${outcome.route}`
        : `provider-error:${outcome.code}`;
    const given = await fenced(turn, {
      status: 'queued',
      attempts: { add: -1 },
      leaseUntil: addSeconds(core.now(), outcome.retryAfterSeconds),
      leaseToken: null,
      errorCode: code,
      objectIds,
    });
    return given === 0 ? done : { status: 'retry', afterSeconds: outcome.retryAfterSeconds };
  };

  const abandon = async (turn: ClaimedTurn, code: string): Promise<void> => {
    const settledAs = await settleOrTakeOver(
      turn.event,
      turn.leaseToken,
      claimedKey(turn),
      {
        status: 'failed',
        attempts: { add: -1 },
        leaseUntil: null,
        leaseToken: null,
        errorCode: code,
      },
      {},
    );
    if (settledAs === 'changed') {
      const state = await core.ensureFollowUps(turn.event.collabId);
      if (state !== null) await core.notify(state.collab);
    }
  };

  const recordPublished = async (
    turn: ClaimedPublish,
    outcome: PublishOutcome,
  ): Promise<DeliveryOutcome> => {
    const { event, leaseToken, page } = turn;
    if (outcome.status === 'error') {
      const errorCode = `publish:${codePattern.test(outcome.code) ? outcome.code : 'error'}`;
      const fence = { id: event.turnId, status: 'running', leaseToken } as const;
      if (rateLimited(outcome.code)) {
        const given = await store.update('turn', fence, {
          status: 'queued',
          attempts: { add: -1 },
          leaseUntil: addSeconds(core.now(), outcome.retryAfterSeconds),
          leaseToken: null,
          errorCode,
        });
        return given === 0 ? done : { status: 'retry', afterSeconds: outcome.retryAfterSeconds };
      }
      if (turn.attempt >= publishAttempts) {
        const failed = await store.update('turn', fence, {
          status: 'failed',
          leaseUntil: null,
          leaseToken: null,
          errorCode,
        });
        logger.warn('publish.failed', { collabId: event.collabId, turnId: event.turnId });
        if (failed > 0) {
          const state = await core.ensureFollowUps(event.collabId);
          if (state !== null) await core.notify(state.collab);
        }
        return done;
      }
      const queued = await store.update('turn', fence, {
        status: 'queued',
        leaseUntil: addSeconds(core.now(), outcome.retryAfterSeconds),
        leaseToken: null,
        errorCode,
      });
      return queued === 0 ? done : { status: 'retry', afterSeconds: outcome.retryAfterSeconds };
    }
    const closed = await store.update(
      'collab',
      { id: event.collabId, phase: 'recording', version: page.collabVersion, noOpenDecision: true },
      {
        phase: 'closed',
        version: { add: 1 },
        closedAt: core.now(),
        activeKey: null,
        ...(outcome.status === 'published'
          ? { pageId: outcome.pageId, pageVersion: outcome.pageVersion }
          : {}),
      },
    );
    if (closed === 0) {
      logger.warn('publish.not-closed', { collabId: event.collabId, turnId: event.turnId });
    }
    await markDone(
      event,
      leaseToken,
      resultKeyOf({ id: event.turnId, kind: 'publish', seat: null }),
      {},
    );
    return done;
  };

  const sweep = async (): Promise<number> => {
    const collabs = await store.findCollabs({ phases: sweptPhases });
    let swept = 0;
    for (const collab of sweepBatch(collabs, core.now())) {
      const state = await store.load(collab.id);
      if (state === null || planIsEmpty(plan(state, core.now()))) continue;
      await core.ensureFollowUps(collab.id);
      swept += 1;
    }
    return swept;
  };

  return {
    begin,
    finish,
    abandon,
    recordPublished,
    ensureFollowUps: async (collabId) => {
      await core.ensureFollowUps(collabId);
    },
    sweep,
  };
};

/** Builds the turn steps for the turns worker. */
export const createTurnWork: CreateTurnWork = (ports, options) =>
  turnWorkOf(makeCore(ports, options));
