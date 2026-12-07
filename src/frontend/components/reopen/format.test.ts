import { describe, expect, it } from 'vitest';
import { FakeEngine, scriptedCollabs } from '../../../testing';
import { canSubmitReopen } from './format';

describe('reopen UI helpers', () => {
  it('requires a non-blank reason before enabling submission', () => {
    expect(canSubmitReopen('')).toBe(false);
    expect(canSubmitReopen('   \n\t  ')).toBe(false);
    expect(canSubmitReopen('Load test uncovered regression.')).toBe(true);
  });

  it('exposes canReopen only to the non-deciding seat on closed FakeEngine decisions', async () => {
    const engine = new FakeEngine();
    const asA = await engine.panel({
      workItemKey: 'KAN-1',
      collabId: scriptedCollabs.closed,
      actor: { accountId: 'demo-user', actAs: 'A' },
    });
    const asB = await engine.panel({
      workItemKey: 'KAN-1',
      collabId: scriptedCollabs.closed,
      actor: { accountId: 'demo-user', actAs: 'B' },
    });
    expect(asA.phase).toBe('closed');
    expect(asB.phase).toBe('closed');
    if (asA.phase !== 'closed' || asB.phase !== 'closed') return;

    for (const decA of asA.decisions) {
      const decB = asB.decisions.find((item) => item.id === decA.id);
      if (decB !== undefined) {
        expect(decA.canReopen && decB.canReopen).toBe(false);
      }
    }
  });
});
