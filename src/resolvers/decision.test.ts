import { describe, expect, it } from 'vitest';
import type { EngineApi } from '../engine';
import { FakeEngine } from '../testing';
import { createDecisionHandlers } from './decision';

const overrideEngine = (base: FakeEngine, overrides: Partial<EngineApi>): EngineApi =>
  Object.assign(Object.create(base) as FakeEngine, overrides);

const actor = { accountId: 'acc-1', actAs: 'A' as const };

describe('createDecisionHandlers', () => {
  it('validates decide choices and requires non-blank ownText when choice is own', async () => {
    const recorded: unknown[] = [];
    const handlers = createDecisionHandlers(
      overrideEngine(new FakeEngine(), {
        decide: (input) => {
          recorded.push(input);
          return Promise.resolve({
            ok: true,
            collabId: input.collabId,
            phase: 'recording',
            version: 5,
          });
        },
      }),
    );

    const blankOwn = await handlers.decide('c-1', actor, {
      decisionId: 'd-1',
      choice: 'own',
      ownText: '   ',
    });
    expect(blankOwn.ok).toBe(false);
    if (!blankOwn.ok) expect(blankOwn.error.code).toBe('invalid-input');

    const badChoice = await handlers.decide('c-1', actor, {
      decisionId: 'd-1',
      choice: 'C' as unknown as 'A',
      ownText: null,
    });
    expect(badChoice.ok).toBe(false);

    const ok = await handlers.decide('c-1', actor, {
      decisionId: ' d-1 ',
      choice: 'own',
      ownText: ' Ship behind a flag. ',
    });
    expect(ok.ok).toBe(true);
    expect(recorded).toEqual([
      { collabId: 'c-1', actor, decisionId: 'd-1', choice: 'own', ownText: 'Ship behind a flag.' },
    ]);
  });

  it('requires non-blank gapId/reason on dismissGap, decisionId on reassign, and valid hold kinds', async () => {
    const called: string[] = [];
    const handlers = createDecisionHandlers(
      overrideEngine(new FakeEngine(), {
        dismissGap: (input) => {
          called.push(`dismiss:${input.gapId}:${input.reason}`);
          return Promise.resolve({ ok: true, collabId: 'c-1', phase: 'escalated', version: 4 });
        },
        reassign: (input) => {
          called.push(`reassign:${input.decisionId}`);
          return Promise.resolve({ ok: true, collabId: 'c-1', phase: 'escalated', version: 4 });
        },
        share: (input) => {
          called.push(`share:${input.itemKind}:${input.itemId}`);
          return Promise.resolve({ ok: true, collabId: 'c-1', phase: 'escalated', version: 4 });
        },
        decline: (input) => {
          called.push(`decline:${input.itemKind}:${input.itemId}`);
          return Promise.resolve({ ok: true, collabId: 'c-1', phase: 'escalated', version: 4 });
        },
      }),
    );

    expect((await handlers.dismissGap('c-1', actor, { gapId: 'g-1', reason: ' ' })).ok).toBe(false);
    expect((await handlers.reassign('c-1', actor, { decisionId: '' })).ok).toBe(false);
    expect(
      (await handlers.share('c-1', actor, { itemKind: 'bad' as unknown as 'gap', itemId: 'g-1' }))
        .ok,
    ).toBe(false);
    expect((await handlers.decline('c-1', actor, { itemKind: 'answer', itemId: ' ' })).ok).toBe(
      false,
    );

    expect(
      (await handlers.dismissGap('c-1', actor, { gapId: 'g-1', reason: ' Out of scope ' })).ok,
    ).toBe(true);
    expect((await handlers.reassign('c-1', actor, { decisionId: 'd-2' })).ok).toBe(true);
    expect((await handlers.share('c-1', actor, { itemKind: 'gap', itemId: 'g-2' })).ok).toBe(true);
    expect((await handlers.decline('c-1', actor, { itemKind: 'claim', itemId: 'A:0' })).ok).toBe(
      true,
    );
    expect(called).toEqual([
      'dismiss:g-1:Out of scope',
      'reassign:d-2',
      'share:gap:g-2',
      'decline:claim:A:0',
    ]);
  });
});
