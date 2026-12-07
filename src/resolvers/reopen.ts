import type { CommandError, CommandResult, PanelCalls } from '../domain';
import type { Actor, EngineApi } from '../engine';

const invalidInput = (message: string): { readonly ok: false; readonly error: CommandError } => ({
  ok: false,
  error: { code: 'invalid-input', message, retryAt: null },
});

const nonBlank = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

/** Validated reopen handler ("I disagree") wired to `EngineApi.reopen`. */
export const createReopenHandlers = (engine: EngineApi) => ({
  reopen: (
    collabId: string,
    actor: Actor,
    payload: Pick<Parameters<PanelCalls['reopen']>[0], 'decisionId' | 'reason'>,
  ): Promise<CommandResult> => {
    const decisionId = nonBlank(payload.decisionId);
    const reason = nonBlank(payload.reason);
    if (decisionId === null) return Promise.resolve(invalidInput('A decision id is required.'));
    if (reason === null) {
      return Promise.resolve(invalidInput('Give a reason before reopening this decision.'));
    }
    return engine.reopen({ collabId, actor, decisionId, reason });
  },
});
