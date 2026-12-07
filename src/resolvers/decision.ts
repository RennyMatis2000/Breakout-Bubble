import type {
  CommandError,
  CommandResult,
  DecisionChoice,
  HoldItemKind,
  PanelCalls,
} from '../domain';
import type { Actor, EngineApi } from '../engine';

const invalidInput = (message: string): { readonly ok: false; readonly error: CommandError } => ({
  ok: false,
  error: { code: 'invalid-input', message, retryAt: null },
});

const nonBlank = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

const parseChoice = (value: unknown): DecisionChoice | null =>
  value === 'A' || value === 'B' || value === 'own' ? value : null;

const parseHoldKind = (value: unknown): HoldItemKind | null =>
  value === 'claim' || value === 'gap' || value === 'answer' ? value : null;

/** Validated decision and hold-item command handlers sharing Forge-context authorization. */
export const createDecisionHandlers = (engine: EngineApi) => ({
  share: (
    collabId: string,
    actor: Actor,
    payload: Pick<Parameters<PanelCalls['share']>[0], 'itemKind' | 'itemId'>,
  ): Promise<CommandResult> => {
    const itemKind = parseHoldKind(payload.itemKind);
    const itemId = nonBlank(payload.itemId);
    if (itemKind === null)
      return Promise.resolve(invalidInput('Hold item kind must be claim, gap or answer.'));
    if (itemId === null) return Promise.resolve(invalidInput('A held item id is required.'));
    return engine.share({ collabId, actor, itemKind, itemId });
  },

  decline: (
    collabId: string,
    actor: Actor,
    payload: Pick<Parameters<PanelCalls['decline']>[0], 'itemKind' | 'itemId'>,
  ): Promise<CommandResult> => {
    const itemKind = parseHoldKind(payload.itemKind);
    const itemId = nonBlank(payload.itemId);
    if (itemKind === null)
      return Promise.resolve(invalidInput('Hold item kind must be claim, gap or answer.'));
    if (itemId === null) return Promise.resolve(invalidInput('A held item id is required.'));
    return engine.decline({ collabId, actor, itemKind, itemId });
  },

  decide: (
    collabId: string,
    actor: Actor,
    payload: Pick<Parameters<PanelCalls['decide']>[0], 'decisionId' | 'choice' | 'ownText'>,
  ): Promise<CommandResult> => {
    const decisionId = nonBlank(payload.decisionId);
    const choice = parseChoice(payload.choice);
    if (decisionId === null) return Promise.resolve(invalidInput('A decision id is required.'));
    if (choice === null)
      return Promise.resolve(invalidInput('Decision choice must be A, B or own.'));
    const ownText = choice === 'own' ? nonBlank(payload.ownText) : null;
    if (choice === 'own' && ownText === null) {
      return Promise.resolve(invalidInput('Write your own decision text before confirming.'));
    }
    return engine.decide({ collabId, actor, decisionId, choice, ownText });
  },

  dismissGap: (
    collabId: string,
    actor: Actor,
    payload: Pick<Parameters<PanelCalls['dismissGap']>[0], 'gapId' | 'reason'>,
  ): Promise<CommandResult> => {
    const gapId = nonBlank(payload.gapId);
    const reason = nonBlank(payload.reason);
    if (gapId === null) return Promise.resolve(invalidInput('A gap id is required.'));
    if (reason === null) return Promise.resolve(invalidInput('Give a reason to dismiss this gap.'));
    return engine.dismissGap({ collabId, actor, gapId, reason });
  },

  reassign: (
    collabId: string,
    actor: Actor,
    payload: Pick<Parameters<PanelCalls['reassign']>[0], 'decisionId'>,
  ): Promise<CommandResult> => {
    const decisionId = nonBlank(payload.decisionId);
    if (decisionId === null) return Promise.resolve(invalidInput('A decision id is required.'));
    return engine.reassign({ collabId, actor, decisionId });
  },
});
