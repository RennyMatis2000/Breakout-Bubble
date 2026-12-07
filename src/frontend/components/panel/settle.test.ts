import { describe, expect, it } from 'vitest';
import { FakeEngine, scriptedCollabs } from '../../../testing';
import {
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
  it('treats the host bridge ACK timeout as unknown, as an Error or a bare string', () => {
    expect(isBridgeAckTimeout(new Error(ackText))).toBe(true);
    expect(isBridgeAckTimeout(ackText)).toBe(true);
    expect(isBridgeAckTimeout(new Error('ACK timeout: no ACK received for "getPanel"'))).toBe(true);
  });

  it('keeps every other rejection an ordinary failure', () => {
    expect(isBridgeAckTimeout(new Error('Resolver calls are rate limited at 500req/25s'))).toBe(
      false,
    );
    expect(isBridgeAckTimeout(new Error('Request failed with status 500'))).toBe(false);
    expect(isBridgeAckTimeout(new Error('There was an error invoking the function'))).toBe(false);
    expect(isBridgeAckTimeout(new Error('BACK timeout'))).toBe(false);
    expect(isBridgeAckTimeout(new Error('ack timeout'))).toBe(false);
    expect(isBridgeAckTimeout(undefined)).toBe(false);
    expect(isBridgeAckTimeout({ code: 'ACK' })).toBe(false);
  });

  it('opens a pending save only for an ACK timeout, with the deadline one settle window out', () => {
    expect(pendingSaveOf(new Error(ackText), 'mark', 1_000)).toEqual({
      baseline: 'mark',
      message: ackText,
      deadlineMs: 1_000 + ackSettleWindowMs,
    });
    expect(pendingSaveOf(new Error('Request failed with status 500'), 'mark', 1_000)).toBeNull();
  });
});

describe('settling a pending save', () => {
  it('waits while the panel has not moved and fails only at the deadline', async () => {
    const view = await escalatedPanel(new FakeEngine());
    const pending = pendingSaveOf(new Error(ackText), panelMark(view), 0);
    expect(pending).not.toBeNull();
    if (pending === null) return;

    expect(settleSave(pending, view, 0)).toBe('waiting');
    expect(settleSave(pending, view, ackSettleWindowMs - 1)).toBe('waiting');
    expect(settleSave(pending, view, ackSettleWindowMs)).toBe('failed');
  });

  it('counts the panel moving after the write as saved, before or after the deadline', async () => {
    const engine = new FakeEngine();
    const before = await escalatedPanel(engine);
    expect(before.phase).toBe('escalated');
    if (before.phase !== 'escalated') return;
    const open = before.decisions.find((decision) => decision.canDecide);
    expect(open).toBeDefined();
    if (open === undefined) return;

    const pending = pendingSaveOf(new Error(ackText), panelMark(before), 0);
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

    expect(settleSave(pending, after, 1)).toBe('saved');
    expect(settleSave(pending, after, ackSettleWindowMs * 2)).toBe('saved');
  });

  it('marks views by content, so a fresh read of an unchanged panel has the same mark', async () => {
    const engine = new FakeEngine();
    const first = await escalatedPanel(engine);
    const second = await escalatedPanel(engine);
    expect(panelMark(second)).toBe(panelMark(first));
    expect(panelMark(null)).not.toBe(panelMark(first));
  });
});
