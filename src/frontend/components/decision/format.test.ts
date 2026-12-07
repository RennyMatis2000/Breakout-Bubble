import { describe, expect, it } from 'vitest';
import { FakeEngine, scriptedCollabs } from '../../../testing';
import { canSubmitDecision, formatDecisionOutcome, pickSeatLabel, readInputValue } from './format';

describe('decision UI helpers', () => {
  it('validates decision drafts for A, B and non-blank own text', () => {
    expect(canSubmitDecision(null, '')).toBe(false);
    expect(canSubmitDecision('A', '')).toBe(true);
    expect(canSubmitDecision('B', '')).toBe(true);
    expect(canSubmitDecision('own', '   ')).toBe(false);
    expect(canSubmitDecision('own', 'Run a two-week canary first.')).toBe(true);
  });

  it('formats outcomes and extracts strings safely from UI Kit events', async () => {
    const seats = { A: 'Alex', B: 'Sam' } as const;
    expect(
      formatDecisionOutcome(
        { choice: 'A', ownText: null, positions: { A: 'Ship', B: 'Wait' } },
        seats,
      ),
    ).toBe('Alex (Seat A): Ship');
    expect(
      formatDecisionOutcome(
        { choice: 'B', ownText: null, positions: { A: 'Ship', B: 'Wait' } },
        seats,
      ),
    ).toBe('Sam (Seat B): Wait');
    expect(
      formatDecisionOutcome(
        { choice: 'own', ownText: 'Pilot first', positions: { A: 'Ship', B: 'Wait' } },
        seats,
      ),
    ).toBe('Own decision: Pilot first');
    expect(
      formatDecisionOutcome(
        { choice: null, ownText: null, positions: { A: 'Ship', B: 'Wait' } },
        seats,
      ),
    ).toBeNull();

    expect(pickSeatLabel('A', 'Alex')).toBe('Pick Alex (A)');
    expect(readInputValue({ target: { value: 'hello' } })).toBe('hello');
    expect(readInputValue({ target: { value: 42 } })).toBe('');

    const escalated = await new FakeEngine().panel({
      workItemKey: 'KAN-1',
      collabId: scriptedCollabs.escalated,
      actor: { accountId: 'demo-user', actAs: 'A' },
    });
    expect(escalated.phase).toBe('escalated');
    if (escalated.phase === 'escalated') {
      expect(escalated.decisions.some((d) => d.canDecide)).toBe(true);
    }
  });
});
