import { describe, expect, it } from 'vitest';
import { briefKinds, evidenceLimits, neverTrimmed, promptBudget, trimOrder } from './budget';

describe('the prompt budget', () => {
  it('gives the card 500 and memory 400 tokens inside the own lens of 1,900', () => {
    expect(promptBudget).toMatchObject({ ownLens: 1_900, card: 500, memory: 400 });
    expect(promptBudget.card + promptBudget.memory).toBeLessThan(promptBudget.ownLens);
  });

  it('fits a whole card excerpt in the card share', () => {
    expect(evidenceLimits.cardChars / promptBudget.charsPerToken).toBe(promptBudget.card);
  });

  it('fits the three most recent decisions in the memory share', () => {
    expect(
      (evidenceLimits.memoryItems * evidenceLimits.memoryItemChars) / promptBudget.charsPerToken,
    ).toBe(promptBudget.memory);
  });

  it('adds the parts up to the prompt and the prompt and output up to one call', () => {
    const { protocol, brief, ownLens, revealed, prompt, output, perCall } = promptBudget;
    expect(protocol + brief + ownLens + revealed).toBe(prompt);
    expect(prompt + output).toBe(perCall);
  });

  it('drops ranked objects first, then the oldest memory, and never the card', () => {
    expect(trimOrder).toEqual(['ranked', 'memory']);
    expect(neverTrimmed).toContain('card');
    expect(trimOrder).not.toContain('card');
  });

  it('keeps the card and memory out of the brief', () => {
    expect(briefKinds).toEqual(['work_item', 'comment', 'page']);
  });
});
