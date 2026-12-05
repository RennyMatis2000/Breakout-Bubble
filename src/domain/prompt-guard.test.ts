import { describe, expect, expectTypeOf, it } from 'vitest';
import type {
  BudgetedPrompt,
  CollabState,
  ModelCall,
  Prompt,
  PromptProtocol,
  VisibleObject,
} from './index';
import * as domain from './index';
import * as promptModule from './prompt';
// @ts-expect-error budgetParts is private to prompt.ts, so no caller budgets parts that no VisibleView carries.
import { budgetParts } from './prompt';

const protocol: PromptProtocol = { rules: 'Count', tool: domain.modelTools.position };

describe('the prompt guard', () => {
  it('makes a prompt only through budgetPrompt, and keeps budgetParts private', () => {
    expect(Object.keys(promptModule)).toEqual(['budgetPrompt']);
    expect(budgetParts).toBeUndefined();
    expect('budgetParts' in domain).toBe(false);
  });

  it('refuses a domain builder that writes a prompt from collab state', () => {
    const buildBad = (state: CollabState): Prompt =>
      // @ts-expect-error A Prompt is made only by budgetPrompt from a VisibleView, never written as a literal.
      ({ system: 'Count', user: String(state.evidence.length) });
    expectTypeOf(buildBad).returns.toEqualTypeOf<Prompt>();
  });

  it('refuses a copy of a real prompt with other text spread into it', () => {
    const widen = (prompt: Prompt, state: CollabState): Prompt =>
      // @ts-expect-error A spread copy lacks the Prompt class's private #brand, so only budgetPrompt's own instance passes.
      ({ ...prompt, user: `${prompt.user}\n${String(state.positions.length)}` });
    expectTypeOf(widen).returns.toEqualTypeOf<Prompt>();
  });

  it('refuses budgetPrompt called with collab state in place of a VisibleView', () => {
    const budgetState = (state: CollabState): BudgetedPrompt =>
      // @ts-expect-error budgetPrompt takes a VisibleView, which only visibleSet builds.
      domain.budgetPrompt(state, protocol);
    expectTypeOf(budgetState).returns.toEqualTypeOf<BudgetedPrompt>();
  });

  it('refuses a BudgetedPrompt written as a literal', () => {
    const forge = (prompt: Prompt): BudgetedPrompt =>
      // @ts-expect-error A BudgetedPrompt is made only by budgetPrompt from a VisibleView.
      ({ prompt, lens: [], dropped: [], tokens: forgedTokens, fits: true });
    expectTypeOf(forge).returns.toEqualTypeOf<BudgetedPrompt>();
  });

  it('refuses a turn builder fed stored evidence instead of a view', () => {
    const countPrompt = (items: readonly VisibleObject[]): Prompt =>
      // @ts-expect-error A turn builder cannot write a Prompt from objects it was handed, only take one from budgetPrompt.
      ({ system: 'Count', user: String(items.length) });
    const countInputs = (state: CollabState): Prompt =>
      // @ts-expect-error A stored EvidenceObject is not a VisibleObject: only visibleSet makes one.
      countPrompt(state.evidence);
    expectTypeOf(countInputs).returns.toEqualTypeOf<Prompt>();
  });

  it('refuses stored evidence fed to a protocol builder as visible objects', () => {
    const rulesFor = (items: readonly VisibleObject[]): string =>
      `Cite only:\n${items.map((item) => `${item.objectId}: ${item.excerpt}`).join('\n')}`;
    const protocolOf = (state: CollabState): PromptProtocol => ({
      // @ts-expect-error A stored EvidenceObject is not a VisibleObject, so whatever a builder returns, it cannot take state.evidence.
      rules: rulesFor(state.evidence),
      tool: domain.modelTools.position,
    });
    expectTypeOf(protocolOf).returns.toEqualTypeOf<PromptProtocol>();
  });

  it('refuses a model call whose prompt is a plain system and user pair', () => {
    const callOf = (state: CollabState): ModelCall => ({
      turnId: `${state.collab.id}:position:A`,
      replay: null,
      // @ts-expect-error ModelCall.prompt takes only a Prompt from budgetPrompt.
      prompt: { system: 'Count', user: String(state.evidence.length) },
      tool: domain.modelTools.position,
      maxCompletionTokens: domain.promptBudget.output,
    });
    expectTypeOf(callOf).returns.toEqualTypeOf<ModelCall>();
  });
});

const forgedTokens = {
  protocol: 0,
  brief: 0,
  card: 0,
  memory: 0,
  ownLens: 0,
  revealed: 0,
  prompt: 0,
};
