import { describe, expect, it } from 'vitest';
import type { EngineApi } from '../engine';
import { FakeEngine } from '../testing';
import { createAskHoldHandlers } from './ask';

const overrideEngine = (base: FakeEngine, overrides: Partial<EngineApi>): EngineApi =>
  Object.assign(Object.create(base) as FakeEngine, overrides);

const actor = { accountId: 'acc-1', actAs: 'B' as const };

describe('createAskHoldHandlers', () => {
  it('connects held answer share and decline to EngineApi and rejects blank ids', async () => {
    const calls: string[] = [];
    const handlers = createAskHoldHandlers(
      overrideEngine(new FakeEngine(), {
        share: (input) => {
          calls.push(`share:${input.itemKind}:${input.itemId}:${input.actor.actAs ?? 'none'}`);
          return Promise.resolve({
            ok: true,
            collabId: input.collabId,
            phase: 'reviewing',
            version: 3,
          });
        },
        decline: (input) => {
          calls.push(`decline:${input.itemKind}:${input.itemId}:${input.actor.actAs ?? 'none'}`);
          return Promise.resolve({
            ok: true,
            collabId: input.collabId,
            phase: 'reviewing',
            version: 3,
          });
        },
      }),
    );

    const blank = await handlers.share('c-1', actor, { itemKind: 'answer', itemId: '  ' });
    expect(blank.ok).toBe(false);
    if (!blank.ok) expect(blank.error.code).toBe('invalid-input');

    const shared = await handlers.share('c-1', actor, {
      itemKind: 'answer',
      itemId: ' c-1:ask:A:0 ',
    });
    expect(shared.ok).toBe(true);
    const declined = await handlers.decline('c-1', actor, {
      itemKind: 'answer',
      itemId: 'c-1:ask:A:1',
    });
    expect(declined.ok).toBe(true);

    expect(calls).toEqual(['share:answer:c-1:ask:A:0:B', 'decline:answer:c-1:ask:A:1:B']);
  });
});
