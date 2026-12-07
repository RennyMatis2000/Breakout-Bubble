import { describe, expect, it } from 'vitest';
import { FakeEngine, scriptedCollabs } from '../../../testing';
import {
  ackRecheckMs,
  ackSettleWindowMs,
  isBridgeAckTimeout,
  panelMark,
  pendingSaveOf,
  settleSave,
} from './settle';

const ackText = 'ACK timeout: no ACK received for "invoke" within 10000ms';

const escalatedPanel = (engine: FakeEngine) =>
  engine.panel({
    workItemKey: 'KAN-1',
    collabId: scriptedCollabs.escalated,
    actor: { accountId: 'demo-user', actAs: 'A' },
  });

describe('bridge ACK timeout classification', () => {
  it('treats the host bridge ACK timeout for invoke as unknown, as an Error or a bare string', () => {
    expect(isBridgeAckTimeout(new Error(ackText))).toBe(true);
    expect(isBridgeAckTimeout(ackText)).toBe(true);
    expect(isBridgeAckTimeout(new Error(`  ${ackText}`))).toBe(true);
    expect(
      isBridgeAckTimeout(new Error('ACK timeout: no ACK received for "invoke" within 30000ms')),
    ).toBe(true);
  });

  it('keeps every other rejection an ordinary failure', () => {
    expect(isBridgeAckTimeout(new Error('Resolver calls are rate limited at 500req/25s'))).toBe(
      false,
    );
    expect(isBridgeAckTimeout(new Error('Request failed with status 500'))).toBe(false);
    expect(isBridgeAckTimeout(new Error('There was an error invoking the function'))).toBe(false);
    expect(isBridgeAckTimeout(new Error('Worker failed: ACK timeout writing queue entry'))).toBe(
      false,
    );
    expect(isBridgeAckTimeout(new Error('ACK timeout: no ACK received for "subscribe"'))).toBe(
      false,
    );
    expect(isBridgeAckTimeout(new Error('ack timeout: no ack received for "invoke"'))).toBe(false);
    expect(isBridgeAckTimeout(undefined)).toBe(false);
    expect(isBridgeAckTimeout({ message: ackText })).toBe(false);
  });

  it('opens a pending save only for an ACK timeout, not yet expired', () => {
    expect(pendingSaveOf(new Error(ackText), 'mark')).toEqual({
      baseline: 'mark',
      message: ackText,
      expired: false,
    });
    expect(pendingSaveOf(new Error('Request failed with status 500'), 'mark')).toBeNull();
  });

  it('rechecks inside the settle window', () => {
    expect(ackRecheckMs).toBeGreaterThan(0);
    expect(ackRecheckMs).toBeLessThan(ackSettleWindowMs);
  });
});

describe('settling a pending save', () => {
  it('waits while the panel has not moved and fails only once the window runs out', async () => {
    const engine = new FakeEngine();
    const view = await escalatedPanel(engine);
    const pending = pendingSaveOf(new Error(ackText), panelMark(view));
    if (pending === null) throw new Error('expected a pending save');

    expect(settleSave(pending, view)).toBe('waiting');
    expect(settleSave(pending, await escalatedPanel(engine))).toBe('waiting');
    expect(settleSave({ ...pending, expired: true }, view)).toBe('failed');
  });

  it('counts the panel moving after the write as saved, before or after the window runs out', async () => {
    const engine = new FakeEngine();
    const before = await escalatedPanel(engine);
    if (before.phase !== 'escalated') throw new Error('expected an escalated panel');
    const open = before.decisions.find((decision) => decision.canDecide);
    if (open === undefined) throw new Error('expected a decision the viewer can decide');

    const pending = pendingSaveOf(new Error(ackText), panelMark(before));
    if (pending === null) throw new Error('expected a pending save');

    const result = await engine.decide({
      collabId: scriptedCollabs.escalated,
      actor: { accountId: 'demo-user', actAs: 'A' },
      decisionId: open.id,
    });
    if (!result.ok) throw new Error('expected the decision to be taken');
    const after = await engine.panel({
      workItemKey: 'KAN-1',
      collabId: result.collabId,
      actor: { accountId: 'demo-user', actAs: 'A' },
    });
    expect(after.phase).toBe('recording');

    expect(settleSave(pending, after)).toBe('saved');
    expect(settleSave({ ...pending, expired: true }, after)).toBe('saved');
  });

  it('marks views by content, so a fresh read of an unchanged panel has the same mark', async () => {
    const engine = new FakeEngine();
    const first = await escalatedPanel(engine);
    const second = await escalatedPanel(engine);
    expect(second).not.toBe(first);
    expect(panelMark(second)).toBe(panelMark(first));
    expect(panelMark(null)).not.toBe(panelMark(first));
  });
});
