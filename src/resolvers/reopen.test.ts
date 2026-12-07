import { describe, expect, it } from 'vitest';
import type { EngineApi } from '../engine';
import { FakeEngine } from '../testing';
import { createReopenHandlers } from './reopen';

const overrideEngine = (base: FakeEngine, overrides: Partial<EngineApi>): EngineApi =>
  Object.assign(Object.create(base) as FakeEngine, overrides);

describe('createReopenHandlers', () => {
  it('requires non-blank decisionId and reason and forwards trimmed arguments to EngineApi.reopen', async () => {
    const calls: unknown[] = [];
    const handlers = createReopenHandlers(
      overrideEngine(new FakeEngine(), {
        reopen: (input) => {
          calls.push(input);
          return Promise.resolve({
            ok: true,
            collabId: input.collabId,
            phase: 'escalated',
            version: 7,
          });
        },
      }),
    );
    const actor = { accountId: 'acc-1', actAs: 'B' as const };

    const blankReason = await handlers.reopen('c-1', actor, { decisionId: 'd-1', reason: '   ' });
    expect(blankReason.ok).toBe(false);
    if (!blankReason.ok) expect(blankReason.error.code).toBe('invalid-input');

    const blankId = await handlers.reopen('c-1', actor, { decisionId: '', reason: 'New data' });
    expect(blankId.ok).toBe(false);

    const ok = await handlers.reopen('c-1', actor, {
      decisionId: ' d-1 ',
      reason: ' Benchmark showed regression. ',
    });
    expect(ok.ok).toBe(true);
    expect(calls).toEqual([
      { collabId: 'c-1', actor, decisionId: 'd-1', reason: 'Benchmark showed regression.' },
    ]);
  });
});
