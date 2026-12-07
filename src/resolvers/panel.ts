import { makeResolver } from '@forge/resolver';
import type {
  CollabId,
  CommandError,
  LensReads,
  MeasuredComparisonView,
  OtherSeat,
  PanelCalls,
  QueryResult,
  RealtimeSubscription,
  SeatId,
} from '../domain';
import type { Actor, EngineApi } from '../engine';
import {
  createLensReads,
  forgeCloudId,
  forgeLensRequest,
  forgeTeamworkGraphRequest,
  teamworkGraphQueryKeyVariable,
} from '../lens';
import { createLogger } from '../log';
import { subscriptionFor } from '../notify';
import { measuredComparison, scenarios } from '../seed';

/** Optional dependencies for `createPanelHandlers` and `createPanelResolver`, injected in tests. */
export interface PanelResolverDeps {
  readonly lensReads?: LensReads;
  readonly subscribe?: (collabId: CollabId) => Promise<QueryResult<RealtimeSubscription>>;
  readonly comparison?: () => MeasuredComparisonView;
}

const defaultLensReads = (): LensReads =>
  createLensReads({
    request: forgeLensRequest,
    scenarios,
    logger: createLogger(),
    teamworkGraph: {
      request: forgeTeamworkGraphRequest,
      queryKey: process.env[teamworkGraphQueryKeyVariable],
      cloudId: forgeCloudId,
    },
  });

const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined;

const invalidInput = (message: string): { readonly ok: false; readonly error: CommandError } => ({
  ok: false,
  error: { code: 'invalid-input', message, retryAt: null },
});

const parseActAs = (value: unknown): SeatId | null | undefined => {
  if (value === null || value === undefined) return null;
  if (value === 'A' || value === 'B') return value;
  return undefined;
};

const parseCollabId = (value: unknown): CollabId | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

const parseOtherSeat = (value: unknown): OtherSeat | null => {
  const kind = field(value, 'kind');
  if (kind === 'persona') {
    const persona = field(value, 'persona');
    return persona === 'alex' || persona === 'sam' ? { kind: 'persona', persona } : null;
  }
  if (kind === 'account') {
    const accountId = field(value, 'accountId');
    if (typeof accountId === 'string' && accountId.trim() !== '') {
      return { kind: 'account', accountId: accountId.trim() };
    }
  }
  return null;
};

/** The signed-in account, from Forge's context only, never from the payload. */
export const accountOf = (context: unknown): string => {
  const accountId = field(context, 'accountId');
  if (typeof accountId !== 'string' || accountId.trim() === '') {
    throw new Error('The call carries no signed-in account.');
  }
  return accountId.trim();
};

/** The work item the panel is on, from Forge's context only, never from the payload. */
export const workItemOf = (context: unknown): string => {
  const key = field(field(field(context, 'extension'), 'issue'), 'key');
  if (typeof key !== 'string' || key.trim() === '') {
    throw new Error('The call carries no work item.');
  }
  return key.trim();
};

const actorOf = (context: unknown, actAs: SeatId | null): Actor => ({
  accountId: accountOf(context),
  actAs,
});

/** The panel resolver handlers exposed for direct unit testing and wired by `createPanelResolver`. */
export const createPanelHandlers = (engine: EngineApi, deps: PanelResolverDeps = {}) => {
  const reads = deps.lensReads ?? defaultLensReads();
  const subscribe = deps.subscribe ?? ((collabId: CollabId) => subscriptionFor(collabId));
  const comparison = deps.comparison ?? measuredComparison;

  return {
    getPanel: (payload: Parameters<PanelCalls['getPanel']>[0], context: unknown) => {
      const accountId = accountOf(context);
      const workItemKey = workItemOf(context);
      const actAs = parseActAs(payload.actAs) ?? null;
      const collabId = payload.collabId === null ? null : parseCollabId(payload.collabId);
      return engine.panel({
        workItemKey,
        collabId,
        actor: { accountId, actAs },
      });
    },

    getAgentView: (payload: Parameters<PanelCalls['getAgentView']>[0], context: unknown) => {
      const accountId = accountOf(context);
      workItemOf(context);
      const collabId = parseCollabId(payload.collabId);
      const actAs = parseActAs(payload.actAs);
      if (collabId === null) return Promise.resolve(invalidInput('A breakout id is required.'));
      if (actAs === undefined) return Promise.resolve(invalidInput('Seat must be A, B or null.'));
      if (typeof payload.turnId !== 'string' || payload.turnId.trim() === '') {
        return Promise.resolve(invalidInput('A turn id is required.'));
      }
      return engine.agentView({
        collabId,
        turnId: payload.turnId.trim(),
        actor: { accountId, actAs },
      });
    },

    getLog: (payload: Parameters<PanelCalls['getLog']>[0], context: unknown) => {
      const accountId = accountOf(context);
      workItemOf(context);
      const collabId = parseCollabId(payload.collabId);
      const actAs = parseActAs(payload.actAs);
      if (collabId === null) return Promise.resolve(invalidInput('A breakout id is required.'));
      if (actAs === undefined) return Promise.resolve(invalidInput('Seat must be A, B or null.'));
      return engine.log({ collabId, actor: { accountId, actAs } });
    },

    getSubscription: async (
      payload: Parameters<PanelCalls['getSubscription']>[0],
      context: unknown,
    ): Promise<QueryResult<RealtimeSubscription>> => {
      const accountId = accountOf(context);
      const workItemKey = workItemOf(context);
      const collabId = parseCollabId(payload.collabId);
      const actAs = parseActAs(payload.actAs);
      if (collabId === null) return invalidInput('A breakout id is required.');
      if (actAs === undefined) return invalidInput('Seat must be A, B or null.');

      const view = await engine.panel({
        workItemKey,
        collabId,
        actor: { accountId, actAs },
      });
      if (view.phase === 'none' || view.collabId !== collabId) {
        return {
          ok: false,
          error: {
            code: 'not-found',
            message: 'You are not allowed to subscribe to live updates for this breakout.',
            retryAt: null,
          },
        };
      }
      return subscribe(collabId);
    },

    getMeasuredComparison: (context: unknown): MeasuredComparisonView => {
      accountOf(context);
      return comparison();
    },

    openCollab: (payload: Parameters<PanelCalls['openCollab']>[0], context: unknown) => {
      const accountId = accountOf(context);
      const workItemKey = workItemOf(context);
      const other = parseOtherSeat(payload.other);
      if (other === null) {
        return Promise.resolve(
          invalidInput('Choose Alex, Sam or a teammate account id to start a breakout.'),
        );
      }
      return engine.openCollab({
        workItemKey,
        actor: { accountId, actAs: null },
        other,
        readLenses: reads.readForOpen,
      });
    },

    acceptInvite: (payload: Parameters<PanelCalls['acceptInvite']>[0], context: unknown) => {
      const actor = actorOf(context, parseActAs(payload.actAs) ?? null);
      workItemOf(context);
      const collabId = parseCollabId(payload.collabId);
      if (collabId === null) return Promise.resolve(invalidInput('A breakout id is required.'));
      if (parseActAs(payload.actAs) === undefined) {
        return Promise.resolve(invalidInput('Seat must be A, B or null.'));
      }
      return engine.acceptInvite({
        collabId,
        actor,
        readLenses: reads.readForAccept,
      });
    },

    declineInvite: (payload: Parameters<PanelCalls['declineInvite']>[0], context: unknown) => {
      const actAs = parseActAs(payload.actAs);
      const accountId = accountOf(context);
      workItemOf(context);
      const collabId = parseCollabId(payload.collabId);
      if (collabId === null) return Promise.resolve(invalidInput('A breakout id is required.'));
      if (actAs === undefined) return Promise.resolve(invalidInput('Seat must be A, B or null.'));
      return engine.declineInvite({ collabId, actor: { accountId, actAs } });
    },

    withdraw: (payload: Parameters<PanelCalls['withdraw']>[0], context: unknown) => {
      const actAs = parseActAs(payload.actAs);
      const accountId = accountOf(context);
      workItemOf(context);
      const collabId = parseCollabId(payload.collabId);
      if (collabId === null) return Promise.resolve(invalidInput('A breakout id is required.'));
      if (actAs === undefined) return Promise.resolve(invalidInput('Seat must be A, B or null.'));
      return engine.withdraw({ collabId, actor: { accountId, actAs } });
    },

    approveBrief: (payload: Parameters<PanelCalls['approveBrief']>[0], context: unknown) => {
      const actAs = parseActAs(payload.actAs);
      const accountId = accountOf(context);
      workItemOf(context);
      const collabId = parseCollabId(payload.collabId);
      if (collabId === null) return Promise.resolve(invalidInput('A breakout id is required.'));
      if (actAs === undefined) return Promise.resolve(invalidInput('Seat must be A, B or null.'));
      if (!Array.isArray(payload.removedObjectIds)) {
        return Promise.resolve(invalidInput('removedObjectIds must be a list.'));
      }
      return engine.approveBrief({
        collabId,
        actor: { accountId, actAs },
        removedObjectIds: payload.removedObjectIds,
        readLenses: reads.readForApprove,
      });
    },

    share: (payload: Parameters<PanelCalls['share']>[0], context: unknown) => {
      const actAs = parseActAs(payload.actAs);
      const accountId = accountOf(context);
      workItemOf(context);
      const collabId = parseCollabId(payload.collabId);
      if (collabId === null) return Promise.resolve(invalidInput('A breakout id is required.'));
      if (actAs === undefined) return Promise.resolve(invalidInput('Seat must be A, B or null.'));
      return engine.share({
        collabId,
        actor: { accountId, actAs },
        itemKind: payload.itemKind,
        itemId: payload.itemId,
      });
    },

    decline: (payload: Parameters<PanelCalls['decline']>[0], context: unknown) => {
      const actAs = parseActAs(payload.actAs);
      const accountId = accountOf(context);
      workItemOf(context);
      const collabId = parseCollabId(payload.collabId);
      if (collabId === null) return Promise.resolve(invalidInput('A breakout id is required.'));
      if (actAs === undefined) return Promise.resolve(invalidInput('Seat must be A, B or null.'));
      return engine.decline({
        collabId,
        actor: { accountId, actAs },
        itemKind: payload.itemKind,
        itemId: payload.itemId,
      });
    },

    decide: (payload: Parameters<PanelCalls['decide']>[0], context: unknown) => {
      const actAs = parseActAs(payload.actAs);
      const accountId = accountOf(context);
      workItemOf(context);
      const collabId = parseCollabId(payload.collabId);
      if (collabId === null) return Promise.resolve(invalidInput('A breakout id is required.'));
      if (actAs === undefined) return Promise.resolve(invalidInput('Seat must be A, B or null.'));
      return engine.decide({
        collabId,
        actor: { accountId, actAs },
        decisionId: payload.decisionId,
        choice: payload.choice,
        ownText: payload.ownText,
      });
    },

    dismissGap: (payload: Parameters<PanelCalls['dismissGap']>[0], context: unknown) => {
      const actAs = parseActAs(payload.actAs);
      const accountId = accountOf(context);
      workItemOf(context);
      const collabId = parseCollabId(payload.collabId);
      if (collabId === null) return Promise.resolve(invalidInput('A breakout id is required.'));
      if (actAs === undefined) return Promise.resolve(invalidInput('Seat must be A, B or null.'));
      return engine.dismissGap({
        collabId,
        actor: { accountId, actAs },
        gapId: payload.gapId,
        reason: payload.reason,
      });
    },

    reassign: (payload: Parameters<PanelCalls['reassign']>[0], context: unknown) => {
      const actAs = parseActAs(payload.actAs);
      const accountId = accountOf(context);
      workItemOf(context);
      const collabId = parseCollabId(payload.collabId);
      if (collabId === null) return Promise.resolve(invalidInput('A breakout id is required.'));
      if (actAs === undefined) return Promise.resolve(invalidInput('Seat must be A, B or null.'));
      return engine.reassign({
        collabId,
        actor: { accountId, actAs },
        decisionId: payload.decisionId,
      });
    },

    reopen: (payload: Parameters<PanelCalls['reopen']>[0], context: unknown) => {
      const actAs = parseActAs(payload.actAs);
      const accountId = accountOf(context);
      workItemOf(context);
      const collabId = parseCollabId(payload.collabId);
      if (collabId === null) return Promise.resolve(invalidInput('A breakout id is required.'));
      if (actAs === undefined) return Promise.resolve(invalidInput('Seat must be A, B or null.'));
      return engine.reopen({
        collabId,
        actor: { accountId, actAs },
        decisionId: payload.decisionId,
        reason: payload.reason,
      });
    },

    retryTurn: (payload: Parameters<PanelCalls['retryTurn']>[0], context: unknown) => {
      const actAs = parseActAs(payload.actAs);
      const accountId = accountOf(context);
      workItemOf(context);
      const collabId = parseCollabId(payload.collabId);
      if (collabId === null) return Promise.resolve(invalidInput('A breakout id is required.'));
      if (actAs === undefined) return Promise.resolve(invalidInput('Seat must be A, B or null.'));
      if (typeof payload.turnId !== 'string' || payload.turnId.trim() === '') {
        return Promise.resolve(invalidInput('A turn id is required.'));
      }
      return engine.retryTurn({
        collabId,
        actor: { accountId, actAs },
        turnId: payload.turnId.trim(),
      });
    },

    openReplay: (payload: Parameters<PanelCalls['openReplay']>[0], context: unknown) => {
      const actAs = parseActAs(payload.actAs);
      const accountId = accountOf(context);
      workItemOf(context);
      const collabId = parseCollabId(payload.collabId);
      if (collabId === null) return Promise.resolve(invalidInput('A breakout id is required.'));
      if (actAs === undefined) return Promise.resolve(invalidInput('Seat must be A, B or null.'));
      return engine.openReplay({ collabId, actor: { accountId, actAs } });
    },
  };
};

/** The issue panel's resolver: derives acting account and work item strictly from Forge context. */
export const createPanelResolver = (engine: EngineApi, deps: PanelResolverDeps = {}) => {
  const handlers = createPanelHandlers(engine, deps);
  return makeResolver<PanelCalls>({
    getPanel: ({ payload, context }) => handlers.getPanel(payload, context),
    getAgentView: ({ payload, context }) => handlers.getAgentView(payload, context),
    getLog: ({ payload, context }) => handlers.getLog(payload, context),
    getSubscription: ({ payload, context }) => handlers.getSubscription(payload, context),
    getMeasuredComparison: ({ context }) => handlers.getMeasuredComparison(context),
    openCollab: ({ payload, context }) => handlers.openCollab(payload, context),
    acceptInvite: ({ payload, context }) => handlers.acceptInvite(payload, context),
    declineInvite: ({ payload, context }) => handlers.declineInvite(payload, context),
    withdraw: ({ payload, context }) => handlers.withdraw(payload, context),
    approveBrief: ({ payload, context }) => handlers.approveBrief(payload, context),
    share: ({ payload, context }) => handlers.share(payload, context),
    decline: ({ payload, context }) => handlers.decline(payload, context),
    decide: ({ payload, context }) => handlers.decide(payload, context),
    dismissGap: ({ payload, context }) => handlers.dismissGap(payload, context),
    reassign: ({ payload, context }) => handlers.reassign(payload, context),
    reopen: ({ payload, context }) => handlers.reopen(payload, context),
    retryTurn: ({ payload, context }) => handlers.retryTurn(payload, context),
    openReplay: ({ payload, context }) => handlers.openReplay(payload, context),
  });
};
