import { makeResolver } from '@forge/resolver';
import type { PanelCalls, SeatId } from '../domain';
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

export { createAdminHandlers, createAdminResolver } from './setup';
export type { AdminResolverDeps } from './setup';

const demoLensReads = createLensReads({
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

/** The signed-in account, from Forge's context only, never from the payload. */
export const accountOf = (context: unknown): string => {
  const accountId = field(context, 'accountId');
  if (typeof accountId !== 'string' || accountId === '')
    throw new Error('The call carries no signed-in account.');
  return accountId;
};

/** The work item the panel is on, from Forge's context only. */
export const workItemOf = (context: unknown): string => {
  const key = field(field(field(context, 'extension'), 'issue'), 'key');
  if (typeof key !== 'string' || key === '') throw new Error('The call carries no work item.');
  return key;
};

const actorOf = (context: unknown, actAs: SeatId | null): Actor => ({
  accountId: accountOf(context),
  actAs,
});

/** The issue panel's resolver. */
export const createPanelResolver = (engine: EngineApi) =>
  makeResolver<PanelCalls>({
    getPanel: ({ payload, context }) =>
      engine.panel({
        workItemKey: workItemOf(context),
        collabId: payload.collabId,
        actor: actorOf(context, payload.actAs),
      }),
    getAgentView: ({ payload, context }) =>
      engine.agentView({
        collabId: payload.collabId,
        turnId: payload.turnId,
        actor: actorOf(context, payload.actAs),
      }),
    getLog: ({ payload, context }) =>
      engine.log({ collabId: payload.collabId, actor: actorOf(context, payload.actAs) }),
    getSubscription: ({ payload }) => subscriptionFor(payload.collabId),
    getMeasuredComparison: () => measuredComparison(),
    openCollab: ({ payload, context }) =>
      engine.openCollab({
        workItemKey: workItemOf(context),
        actor: actorOf(context, null),
        other: payload.other,
        readLenses: demoLensReads.readForOpen,
      }),
    acceptInvite: ({ payload, context }) =>
      engine.acceptInvite({
        collabId: payload.collabId,
        actor: actorOf(context, payload.actAs),
        readLenses: demoLensReads.readForAccept,
      }),
    declineInvite: ({ payload, context }) =>
      engine.declineInvite({ collabId: payload.collabId, actor: actorOf(context, payload.actAs) }),
    withdraw: ({ payload, context }) =>
      engine.withdraw({ collabId: payload.collabId, actor: actorOf(context, payload.actAs) }),
    approveBrief: ({ payload, context }) =>
      engine.approveBrief({
        collabId: payload.collabId,
        actor: actorOf(context, payload.actAs),
        removedObjectIds: payload.removedObjectIds,
        readLenses: demoLensReads.readForApprove,
      }),
    share: ({ payload, context }) =>
      engine.share({
        collabId: payload.collabId,
        actor: actorOf(context, payload.actAs),
        itemKind: payload.itemKind,
        itemId: payload.itemId,
      }),
    decline: ({ payload, context }) =>
      engine.decline({
        collabId: payload.collabId,
        actor: actorOf(context, payload.actAs),
        itemKind: payload.itemKind,
        itemId: payload.itemId,
      }),
    decide: ({ payload, context }) =>
      engine.decide({
        collabId: payload.collabId,
        actor: actorOf(context, payload.actAs),
        decisionId: payload.decisionId,
        choice: payload.choice,
        ownText: payload.ownText,
      }),
    dismissGap: ({ payload, context }) =>
      engine.dismissGap({
        collabId: payload.collabId,
        actor: actorOf(context, payload.actAs),
        gapId: payload.gapId,
        reason: payload.reason,
      }),
    reassign: ({ payload, context }) =>
      engine.reassign({
        collabId: payload.collabId,
        actor: actorOf(context, payload.actAs),
        decisionId: payload.decisionId,
      }),
    reopen: ({ payload, context }) =>
      engine.reopen({
        collabId: payload.collabId,
        actor: actorOf(context, payload.actAs),
        decisionId: payload.decisionId,
        reason: payload.reason,
      }),
    retryTurn: ({ payload, context }) =>
      engine.retryTurn({
        collabId: payload.collabId,
        actor: actorOf(context, payload.actAs),
        turnId: payload.turnId,
      }),
    openReplay: ({ payload, context }) =>
      engine.openReplay({ collabId: payload.collabId, actor: actorOf(context, payload.actAs) }),
  });
