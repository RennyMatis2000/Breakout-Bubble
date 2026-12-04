import type {
  ModelCall,
  ModelOutcome,
  ModelPing,
  RecordedReply,
  RecordedRun,
  RoutePing,
} from '../domain';
import { resolveSeedRefs } from '../domain';
import type { Logger } from '../log';
import { checkSetFiles, parseCheckSet, replyKey } from './check-sets';
import type { HttpFetch, LiveRouteConfig, ModelEnv, RouteResult } from './providers';
import { liveRouteConfigs, pingBody, requestBody, sendToRoute } from './providers';

/** The model routes, which implement the engine's `ModelAdapter` port. */
export interface ModelRoutes {
  call(call: ModelCall): Promise<ModelOutcome>;
  ping(): Promise<ModelPing>;
}

/** What the routes need from outside: the network, the time and the environment. */
export interface ModelIo {
  readonly fetch: HttpFetch;
  readonly clock: { now(): Date };
  readonly env: ModelEnv;
}

/** What `createModelRoutes` takes. */
export interface ModelRoutesOptions {
  readonly io: ModelIo;
  readonly logger: Logger;
  /** The scenarios' recorded runs from `src/seed`; a replayed collab's call is answered from the first run of its scenario. */
  readonly recordedRuns: readonly RecordedRun[];
  /** The live routes in the order tried; `liveRouteConfigs` when omitted. */
  readonly liveRoutes?: readonly [LiveRouteConfig, ...LiveRouteConfig[]];
  /** The check sets `REPLAY_SET` may name; the files in `check-sets/` when omitted. */
  readonly checkSets?: Readonly<Record<string, unknown>>;
}

/** The check set `REPLAY_SET` names, or null when it is unset or empty. */
export const activeCheckSet = (env: ModelEnv): string | null => {
  const name = env['REPLAY_SET']?.trim() ?? '';
  return name === '' ? null : name;
};

type Failure = Exclude<RouteResult, { readonly kind: 'answered' }>;

type Wait = Exclude<Failure, { readonly kind: 'quota-spent' }>;

const routePing = (result: RouteResult): RoutePing =>
  result.kind === 'answered'
    ? { route: result.route, ok: true, latencyMs: result.latencyMs, error: null }
    : {
        route: result.route,
        ok: false,
        latencyMs: result.latencyMs,
        error: result.kind === 'provider-error' ? result.code : result.kind,
      };

const waitOutcome = (wait: Wait): ModelOutcome =>
  wait.kind === 'rate-limited'
    ? { status: 'rate-limited', route: wait.route, retryAfterSeconds: wait.retryAfterSeconds }
    : {
        status: 'provider-error',
        route: wait.route,
        code: wait.code,
        retryAfterSeconds: wait.retryAfterSeconds,
      };

const combineFailures = (failures: readonly Failure[]): ModelOutcome => {
  const soonest = failures
    .filter((failure): failure is Wait => failure.kind !== 'quota-spent')
    .reduce<Wait | undefined>(
      (best, wait) =>
        best === undefined || wait.retryAfterSeconds < best.retryAfterSeconds ? wait : best,
      undefined,
    );
  return soonest === undefined ? { status: 'quota-spent' } : waitOutcome(soonest);
};

/**
 * Creates the model routes. A call of a replayed collab goes to the replay route only, answered
 * from the recorded runs. Otherwise, when `REPLAY_SET` names a check set, every call is answered
 * from that set by its replay key, so a turn built in the wrong mode, or a call without a replay
 * request, finds no reply. A replay call that finds no reply, or names no valid check set, returns
 * the output null, which no reply parser accepts, so the turn fails after its one retry as Flow 9
 * fails invalid output, and the log names the cause. Otherwise the live routes answer in order,
 * each tried when the one before it fails. When none answers, the call reports quota spent only
 * when every route spent it, otherwise the failure that may retry soonest, the earlier route on a
 * tie. A replay answer's citations go through `resolveSeedRefs`. No provider is called for a
 * replay answer or miss, and nothing but route, status, latency and token counts is logged.
 */
export const createModelRoutes = (options: ModelRoutesOptions): ModelRoutes => {
  const { io, logger, recordedRuns } = options;
  const liveRoutes = options.liveRoutes ?? liveRouteConfigs;
  const checkSets = options.checkSets ?? checkSetFiles;
  const now = (): number => io.clock.now().getTime();

  const logRoute = (event: string, result: RouteResult, turnId?: string): void => {
    const fields = {
      turnId,
      route: result.route,
      status: result.kind === 'answered' ? 'output' : result.kind,
      durationMs: result.latencyMs ?? undefined,
      ...(result.kind === 'answered'
        ? { tokensIn: result.tokensIn, tokensOut: result.tokensOut }
        : {}),
      ...(result.kind === 'provider-error' ? { errorCode: result.code } : {}),
    };
    if (result.kind === 'answered') logger.info(event, fields);
    else logger.warn(event, fields);
  };

  const replayMiss = (call: ModelCall, code: string): ModelOutcome => {
    logger.warn('model.call', {
      turnId: call.turnId,
      route: 'replay',
      status: 'no-reply',
      errorCode: code,
    });
    return { status: 'output', route: 'replay', output: null, tokensIn: 0, tokensOut: 0 };
  };

  const replayAnswer = (call: ModelCall, reply: RecordedReply | undefined): ModelOutcome => {
    if (reply === undefined || call.replay === null) return replayMiss(call, 'no-recorded-reply');
    logger.info('model.call', { turnId: call.turnId, route: 'replay', status: 'output' });
    return {
      status: 'output',
      route: 'replay',
      output: resolveSeedRefs(reply.output, call.replay.seedObjects),
      tokensIn: 0,
      tokensOut: 0,
    };
  };

  const fromRecordedRuns = (call: ModelCall): ModelOutcome => {
    const key = call.replay?.key;
    const run = recordedRuns.find((recorded) => recorded.scenarioId === key?.scenarioId);
    return replayAnswer(
      call,
      key === undefined
        ? undefined
        : run?.replies.find((reply) => replyKey(reply) === replyKey(key)),
    );
  };

  const fromCheckSet = (call: ModelCall, name: string): ModelOutcome => {
    const file = Object.hasOwn(checkSets, name) ? checkSets[name] : undefined;
    const set = file === undefined ? null : parseCheckSet(file);
    if (set === null) {
      return replayMiss(call, file === undefined ? 'unknown-check-set' : 'invalid-check-set');
    }
    const key = call.replay?.key;
    return replayAnswer(
      call,
      key?.scenarioId === set.scenarioId
        ? set.replies.find((reply) => replyKey(reply) === replyKey(key))
        : undefined,
    );
  };

  const fromLiveRoutes = async (call: ModelCall): Promise<ModelOutcome> => {
    const failures: Failure[] = [];
    for (const config of liveRoutes) {
      const result = await sendToRoute({
        config,
        env: io.env,
        fetch: io.fetch,
        now,
        body: requestBody(config, call),
        toolName: call.tool.name,
      });
      logRoute('model.call', result, call.turnId);
      if (result.kind === 'answered') {
        return {
          status: 'output',
          route: result.route,
          output: result.output,
          tokensIn: result.tokensIn,
          tokensOut: result.tokensOut,
        };
      }
      failures.push(result);
    }
    return combineFailures(failures);
  };

  return {
    call: (call) => {
      if (call.replay?.replayed === true) return Promise.resolve(fromRecordedRuns(call));
      const name = activeCheckSet(io.env);
      if (name !== null) return Promise.resolve(fromCheckSet(call, name));
      return fromLiveRoutes(call);
    },
    ping: async () => ({
      routes: await Promise.all(
        liveRoutes.map(async (config) => {
          const result = await sendToRoute({
            config,
            env: io.env,
            fetch: io.fetch,
            now,
            body: pingBody(config),
            toolName: null,
          });
          logRoute('model.ping', result);
          return routePing(result);
        }),
      ),
      activeCheckSet: activeCheckSet(io.env),
    }),
  };
};
