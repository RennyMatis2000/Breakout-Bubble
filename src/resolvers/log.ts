import type { AgentView, CommandError, LogView, QueryResult, TurnId } from '../domain';
import type { Actor, EngineApi } from '../engine';

const invalidInput = (message: string): { readonly ok: false; readonly error: CommandError } => ({
  ok: false,
  error: { code: 'invalid-input', message, retryAt: null },
});

/** Read-only, append-only audit log and per-turn prompt visibility query handlers. */
export const createLogHandlers = (engine: EngineApi) => ({
  getLog: (collabId: string, actor: Actor): Promise<QueryResult<LogView>> => {
    const trimmed = collabId.trim();
    if (trimmed === '') return Promise.resolve(invalidInput('A breakout id is required.'));
    return engine.log({ collabId: trimmed, actor });
  },

  getAgentView: (
    collabId: string,
    actor: Actor,
    turnId: TurnId,
  ): Promise<QueryResult<AgentView>> => {
    const trimmedCollab = collabId.trim();
    const trimmedTurn = typeof turnId === 'string' ? turnId.trim() : '';
    if (trimmedCollab === '') return Promise.resolve(invalidInput('A breakout id is required.'));
    if (trimmedTurn === '') return Promise.resolve(invalidInput('A turn id is required.'));
    return engine.agentView({ collabId: trimmedCollab, turnId: trimmedTurn, actor });
  },
});
