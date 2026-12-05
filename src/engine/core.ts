import { randomUUID } from 'node:crypto';
import { addSeconds, nextUtcMidnight, plan, pushLapseSeconds, utcDayOf } from '../domain';
import type {
  Collab,
  CollabId,
  CollabState,
  CommandResult,
  IsoTime,
  Plan,
  ReopenStep,
  SiteUsage,
} from '../domain';
import { createLogger } from '../log';
import type { Logger } from '../log';
import type { CollabStore, EngineOptions, Notifier, Ports, TurnQueue } from './contract';

/**
 * How long a claim holds a turn: longer than the turns consumer's `timeoutSeconds` (900 in
 * manifest.yml), so Forge stops a consumer before its lease can expire and no two live consumers
 * ever hold one turn.
 */
export const leaseSeconds = 960;

const followUpRounds = 16;

/** The breakouts a site may start per UTC day when the composition root sets no other number. */
export const defaultStartsPerDay = 3;

/** The day's budget as the panel shows it. */
export interface DayBudget {
  readonly startsPerDay: number;
  readonly startsLeft: number;
  readonly resetsAt: IsoTime;
}

/** What every command, query and turn step shares: the ports, the time and the follow-ups. */
export interface Core {
  readonly store: CollabStore;
  readonly queue: TurnQueue;
  readonly logger: Logger;
  readonly startsPerDay: number;
  readonly newId: () => string;
  now(): IsoTime;
  /** Brings a collab to what `plan(state)` says should exist next, a failed turn whose result is stored repaired to done after its log entry, and returns the state it left. */
  ensureFollowUps(collabId: CollabId): Promise<CollabState | null>;
  /** Appends the log entry with this effect key that `plan(state)` implies and the log lacks, as fix A requires before a result's turn is marked done. */
  appendResultLog(collabId: CollabId, resultKey: string): Promise<void>;
  /** Publishes a content-free notice; a failed notice is logged, since the panel re-reads anyway. */
  notify(collab: Collab): Promise<void>;
  /** Takes one of the day's starts, or returns false when they are spent. */
  takeStart(): Promise<boolean>;
  /** Gives a start back, as when a concurrent open won the active key. */
  refundStart(): Promise<void>;
  budget(): Promise<DayBudget>;
}

const emptyUsage = (day: string): SiteUsage => ({
  day,
  collabsStarted: 0,
  tokensIn: 0,
  tokensOut: 0,
  byRoute: {},
});

/**
 * The second statement of a reopen (Flow 7, fix C), run only after the collab is back in
 * `escalated` naming the decision: that decision to `reopened` with the reason, its decider
 * cleared, guarded on its still being `decided` before the reopen's version, so a stale repeat
 * never undoes the owner's new decision at that version.
 */
export const reopenDecision = (
  store: CollabStore,
  collabId: CollabId,
  step: ReopenStep,
): Promise<number> =>
  store.update(
    'decision',
    {
      id: step.decisionId,
      collabId,
      status: 'decided',
      decidedVersion: { lt: step.version },
    },
    { status: 'reopened', reopenReason: step.reason, decidedBy: null, decidedAt: null },
  );

const notifyWith = (notifier: Notifier, logger: Logger) => async (collab: Collab) => {
  try {
    await notifier.notify({ collabId: collab.id, phase: collab.phase, version: collab.version });
  } catch {
    logger.warn('notice.failed', { collabId: collab.id, phase: collab.phase });
  }
};

/** The shared core over the ports. */
export const makeCore = (ports: Ports, options: EngineOptions = {}): Core => {
  const { store, queue, clock } = ports;
  const logger = options.logger ?? createLogger();
  const startsPerDay = options.startsPerDay ?? defaultStartsPerDay;
  const now = (): IsoTime => clock.now().toISOString();
  const notify = notifyWith(ports.notifier, logger);

  const pushDue = async (state: CollabState, at: IsoTime): Promise<void> => {
    const due = plan(state, at).push;
    const events = [];
    for (const turn of due) {
      if (turn.status === 'queued') {
        const marked = await store.update(
          'turn',
          { id: turn.id, status: 'queued', leaseUntil: turn.leaseUntil },
          { leaseUntil: addSeconds(at, pushLapseSeconds) },
        );
        if (marked === 0) continue;
      }
      events.push({ collabId: turn.collabId, turnId: turn.id });
    }
    if (events.length > 0) await queue.push(events);
  };

  const movePhase = async (state: CollabState, step: Plan): Promise<boolean | null> => {
    const { id } = state.collab;
    if (step.reescalate) {
      const back = await store.update(
        'collab',
        { id, phase: { in: ['recording', 'closed'] } },
        { phase: 'escalated', version: { add: 1 }, closedAt: null },
      );
      return back > 0;
    }
    if (step.advance === 'escalated') {
      const escalated = await store.update(
        'collab',
        { id, phase: 'reviewing' },
        { phase: 'escalated', version: { add: 1 } },
      );
      return escalated > 0;
    }
    if (step.advance === 'recording') {
      const recording = await store.update(
        'collab',
        { id, phase: state.collab.phase, version: state.collab.version, noOpenDecision: true },
        { phase: 'recording', version: { add: 1 } },
      );
      return recording > 0;
    }
    return null;
  };

  const ensureFollowUps = async (collabId: CollabId): Promise<CollabState | null> => {
    let state: CollabState | null = null;
    for (let round = 0; round < followUpRounds; round += 1) {
      state = await store.load(collabId);
      if (state === null) return null;
      const at = now();
      const step = plan(state, at);
      if (step.insertTurns.length > 0) await store.insert('turn', step.insertTurns);
      for (const turn of step.resumeTurns) {
        await store.update(
          'turn',
          { id: turn.id, status: 'waiting_quota', waitingSince: turn.waitingSince },
          { status: 'queued', waitingSince: null, leaseUntil: null },
        );
      }
      if (step.reveal !== null) {
        const revealed = await store.update(
          'collab',
          { id: collabId, phase: 'sealing' },
          {
            phase: 'reviewing',
            revealedAt: step.reveal.revealedAt,
            echo: step.reveal.echo,
            version: { add: 1 },
          },
        );
        if (revealed > 0) {
          const after = await store.load(collabId);
          if (after !== null) await notify(after.collab);
        }
        continue;
      }
      if (step.gaps.length > 0) await store.insert('gap', step.gaps);
      if (step.asks.length > 0) await store.insert('ask', step.asks);
      if (step.holds.length > 0) await store.insert('hold', step.holds);
      for (const entry of step.log) await store.appendLog(entry);
      let repaired = 0;
      for (const turn of step.repairTurns) {
        repaired += await store.update(
          'turn',
          { id: turn.id, status: 'failed', hasStoredResult: true },
          { status: 'done', leaseUntil: null, leaseToken: null, errorCode: null },
        );
      }
      if (repaired > 0) await notify(state.collab);
      if (
        step.insertTurns.length > 0 ||
        step.resumeTurns.length > 0 ||
        step.gaps.length > 0 ||
        step.asks.length > 0 ||
        step.holds.length > 0 ||
        step.repairTurns.length > 0
      ) {
        continue;
      }
      if (step.decisions.length > 0 || step.agreed.length > 0) {
        if (step.decisions.length > 0) {
          await store.insertDecisionsWhileReviewing(collabId, step.decisions);
        }
        if (step.agreed.length > 0) {
          await store.update(
            'gap',
            { collabId, id: { in: step.agreed }, status: 'open' },
            { status: 'agreed' },
          );
        }
        continue;
      }
      const moved = await movePhase(state, step);
      if (moved !== null) {
        if (moved) {
          const after = await store.load(collabId);
          if (after !== null) await notify(after.collab);
        }
        continue;
      }
      if (step.reopen !== null) {
        await reopenDecision(store, collabId, step.reopen);
        continue;
      }
      if (step.expire.length > 0) {
        await store.update(
          'hold',
          { collabId, status: 'held' },
          { status: 'expired', changedAt: at },
        );
        continue;
      }
      await pushDue(state, at);
      return state;
    }
    return state;
  };

  const appendResultLog = async (collabId: CollabId, resultKey: string): Promise<void> => {
    const state = await store.load(collabId);
    if (state === null) return;
    for (const entry of plan(state, now()).log) {
      if (entry.effectKey === resultKey) await store.appendLog(entry);
    }
  };

  const today = (): string => utcDayOf(now());

  const takeStart = async (): Promise<boolean> => {
    const day = today();
    await store.insert('site_usage', [emptyUsage(day)]);
    const taken = await store.update(
      'site_usage',
      { day, collabsStarted: { lt: startsPerDay } },
      { collabsStarted: { add: 1 } },
    );
    return taken > 0;
  };

  const refundStart = async (): Promise<void> => {
    await store.update(
      'site_usage',
      { day: today(), collabsStarted: { gte: 1 } },
      { collabsStarted: { add: -1 } },
    );
  };

  const budget = async (): Promise<DayBudget> => {
    const at = now();
    const usage = await store.readUsage(utcDayOf(at));
    return {
      startsPerDay,
      startsLeft: Math.max(0, startsPerDay - (usage?.collabsStarted ?? 0)),
      resetsAt: nextUtcMidnight(at),
    };
  };

  return {
    store,
    queue,
    logger,
    startsPerDay,
    newId: options.newId ?? randomUUID,
    now,
    ensureFollowUps,
    appendResultLog,
    notify,
    takeStart,
    refundStart,
    budget,
  };
};

/** A command's success: the collab's phase and version after it. */
export const succeeded = (collab: Collab): CommandResult => ({
  ok: true,
  collabId: collab.id,
  phase: collab.phase,
  version: collab.version,
});

/** A command's refusal, as a value. */
export const refused = (
  code: Extract<CommandResult, { ok: false }>['error']['code'],
  message: string,
  retryAt: string | null = null,
): CommandResult => ({ ok: false, error: { code, message, retryAt } });
