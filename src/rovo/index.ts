import type { OtherSeat } from '../domain';
import type { EngineApi } from '../engine';
import { lensReads } from '../lens';

const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined;

const workItemKeyPattern = /^[A-Z][A-Z0-9_]+-\d+$/;

const accountOf = (context: unknown): string => {
  const accountId = field(field(context, 'principal'), 'accountId');
  if (typeof accountId !== 'string' || accountId === '')
    throw new Error('The action carries no signed-in account.');
  return accountId;
};

const workItemOf = (payload: unknown): string | null => {
  const fromInput = field(payload, 'workItemKey');
  if (typeof fromInput === 'string' && workItemKeyPattern.test(fromInput.trim()))
    return fromInput.trim();
  const fromPage = field(field(field(payload, 'context'), 'jira'), 'issueKey');
  return typeof fromPage === 'string' && workItemKeyPattern.test(fromPage) ? fromPage : null;
};

const inviteeOf = (payload: unknown): OtherSeat | null => {
  const invitee = field(payload, 'invitee');
  if (typeof invitee !== 'string' || invitee.trim() === '') return null;
  const name = invitee.trim().toLowerCase();
  if (name === 'alex' || name === 'sam') return { kind: 'persona', persona: name };
  return { kind: 'account', accountId: invitee.trim() };
};

/** What an action returns to the agent. */
export interface ActionReply {
  readonly message: string;
  readonly data?: unknown;
}

/** The Rovo actions; each reads or queues and answers at once. */
export const createRovoActions = (engine: EngineApi) => ({
  startBreakout: async (payload: unknown, context: unknown): Promise<ActionReply> => {
    const workItemKey = workItemOf(payload);
    const other = inviteeOf(payload);
    if (workItemKey === null)
      return { message: 'Which work item should the breakout be on? Give its key, as in KAN-1.' };
    if (other === null)
      return {
        message: 'Who should the breakout be with: Alex or Sam on a demo work item, or a teammate?',
      };
    const result = await engine.openCollab({
      workItemKey,
      actor: { accountId: accountOf(context), actAs: null },
      other,
      readLenses: lensReads.readForOpen,
    });
    if (!result.ok) return { message: result.error.message, data: result.error };
    return {
      message: `Breakout ${result.collabId} is open on ${workItemKey} in phase ${result.phase}. It continues on the work item's Breakout Bubble panel.`,
      data: result,
    };
  },
  getBreakoutPhase: async (payload: unknown, context: unknown): Promise<ActionReply> => {
    const workItemKey = workItemOf(payload);
    if (workItemKey === null) return { message: 'Which work item? Give its key, as in KAN-1.' };
    const breakouts = await engine.phase({ workItemKey, accountId: accountOf(context) });
    return { message: `${breakouts.length} breakout(s) on ${workItemKey}.`, data: breakouts };
  },
  listWaitingDecisions: async (payload: unknown, context: unknown): Promise<ActionReply> => {
    const input = field(payload, 'workItemKey');
    const workItemKey =
      typeof input === 'string' && workItemKeyPattern.test(input.trim()) ? input.trim() : null;
    const decisions = (await engine.waitingDecisions({ accountId: accountOf(context) })).filter(
      (decision) => workItemKey === null || decision.workItemKey === workItemKey,
    );
    return { message: `${decisions.length} decision(s) wait on you.`, data: decisions };
  },
});
