import type { CommandError, CommandResult, HoldItemKind, HoldItemRef } from '../domain';
import type { Actor, EngineApi } from '../engine';

const invalidInput = (message: string): { readonly ok: false; readonly error: CommandError } => ({
  ok: false,
  error: { code: 'invalid-input', message, retryAt: null },
});

const parseKind = (value: unknown): HoldItemKind | null =>
  value === 'claim' || value === 'gap' || value === 'answer' ? value : null;

const parseId = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

/** Validated share/decline handlers for held answers (and shared hold items). */
export const createAskHoldHandlers = (engine: EngineApi) => ({
  share: (collabId: string, actor: Actor, ref: HoldItemRef): Promise<CommandResult> => {
    const itemKind = parseKind(ref.itemKind);
    const itemId = parseId(ref.itemId);
    if (itemKind === null) {
      return Promise.resolve(invalidInput('Hold item kind must be claim, gap or answer.'));
    }
    if (itemId === null) {
      return Promise.resolve(invalidInput('An ask or held item id is required.'));
    }
    return engine.share({ collabId, actor, itemKind, itemId });
  },

  decline: (collabId: string, actor: Actor, ref: HoldItemRef): Promise<CommandResult> => {
    const itemKind = parseKind(ref.itemKind);
    const itemId = parseId(ref.itemId);
    if (itemKind === null) {
      return Promise.resolve(invalidInput('Hold item kind must be claim, gap or answer.'));
    }
    if (itemId === null) {
      return Promise.resolve(invalidInput('An ask or held item id is required.'));
    }
    return engine.decline({ collabId, actor, itemKind, itemId });
  },
});
