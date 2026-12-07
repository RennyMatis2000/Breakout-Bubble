import { describe, expect, it } from 'vitest';
import type { BreakoutSummary, PanelView, PositionView } from '../../../domain';
import { FakeEngine, scriptedAccounts, scriptedCollabs } from '../../../testing';
import {
  ackReadRetries,
  ackRecheckMs,
  ackSettleWindowMs,
  isBridgeAckTimeout,
  newBreakoutOf,
  pendingSaveOf,
  settleSave,
  targetMark,
} from './settle';
import type { SaveTarget } from './settle';

const ackText = 'ACK timeout: no ACK received for "invoke" within 10000ms';
const ack = new Error(ackText);

const panelOf = (key: keyof typeof scriptedCollabs, actAs: 'A' | 'B' | null = 'A') =>
  new FakeEngine().panel({
    workItemKey: 'KAN-1',
    collabId: scriptedCollabs[key],
    actor: { accountId: actAs === null ? scriptedAccounts.A : 'demo-user', actAs },
  });

const pending = (target: SaveTarget, before: PanelView) => {
  const save = pendingSaveOf(ack, target, before);
  if (save === null) throw new Error('expected a pending save');
  return save;
};

const otherStartCount = (view: PanelView): PanelView => ({
  ...view,
  budget: { ...view.budget, startsLeft: view.budget.startsLeft + 1 },
});

describe('bridge ACK timeout classification', () => {
  it('treats the host bridge ACK timeout for invoke as unknown, as an Error or a bare string', () => {
    expect(isBridgeAckTimeout(ack)).toBe(true);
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

  it('opens a pending save only for an ACK timeout, with the breakouts listed at the start', async () => {
    const before = await panelOf('escalated');
    const save = pendingSaveOf(ack, { kind: 'phase' }, before);
    expect(save).toMatchObject({ target: { kind: 'phase' }, expired: false });
    expect(save?.knownBreakouts).toEqual(before.breakouts.map((breakout) => breakout.collabId));
    expect(pendingSaveOf(new Error('Request failed'), { kind: 'phase' }, before)).toBeNull();
  });

  it('rechecks at least twice inside the settle window and retries a lost read a bounded number of times', () => {
    expect(ackRecheckMs).toBeGreaterThan(0);
    expect(Math.floor(ackSettleWindowMs / ackRecheckMs)).toBeGreaterThanOrEqual(2);
    expect(ackReadRetries).toBeGreaterThan(0);
    expect(ackReadRetries).toBeLessThanOrEqual(3);
  });
});

describe('settling a pending save on its own target', () => {
  it('waits while the decision is unchanged, even when something else moves, and fails at expiry', async () => {
    const before = await panelOf('escalated');
    if (before.phase !== 'escalated') throw new Error('expected an escalated panel');
    const [first, second] = before.decisions;
    if (first === undefined || second === undefined) throw new Error('expected two decisions');
    const save = pending({ kind: 'decision', decisionId: first.id }, before);

    expect(settleSave(save, before)).toBe('waiting');
    expect(settleSave(save, otherStartCount(before))).toBe('waiting');
    const otherDecided: PanelView = {
      ...before,
      decisions: before.decisions.map((decision) =>
        decision.id === second.id ? { ...decision, reassignedFrom: 'someone' } : decision,
      ),
    };
    expect(settleSave(save, otherDecided)).toBe('waiting');
    expect(settleSave({ ...save, expired: true }, otherDecided)).toBe('failed');
  });

  it('counts the decision changing as saved, before or after expiry', async () => {
    const before = await panelOf('escalated');
    if (before.phase !== 'escalated') throw new Error('expected an escalated panel');
    const open = before.decisions.find((decision) => decision.canDecide);
    if (open === undefined) throw new Error('expected a decision the viewer can decide');
    const save = pending({ kind: 'decision', decisionId: open.id }, before);
    const decided: PanelView = {
      ...before,
      decisions: before.decisions.map((decision) =>
        decision.id === open.id ? { ...decision, status: 'decided', canDecide: false } : decision,
      ),
    };
    expect(settleSave(save, decided)).toBe('saved');
    expect(settleSave({ ...save, expired: true }, decided)).toBe('saved');
  });

  it('settles a hold on its own hold row, whichever item kind it covers', async () => {
    const before = await panelOf('reviewing');
    if (before.phase !== 'reviewing') throw new Error('expected a reviewing panel');
    const claim = Object.values(before.positions)
      .flatMap((position) => [position.stance, ...position.claims])
      .find((entry) => entry.hold !== null);
    if (claim?.hold == null) throw new Error('expected a held claim');
    const save = pending({ kind: 'hold', item: { itemKind: 'claim', itemId: claim.id } }, before);
    expect(settleSave(save, otherStartCount(before))).toBe('waiting');

    const hold = { ...claim.hold, status: 'shared' as const, canShare: false };
    const share = (position: PositionView): PositionView => ({
      ...position,
      stance: position.stance.id === claim.id ? { ...position.stance, hold } : position.stance,
      claims: position.claims.map((entry) => (entry.id === claim.id ? { ...entry, hold } : entry)),
    });
    const shared: PanelView = {
      ...before,
      positions: { A: share(before.positions.A), B: share(before.positions.B) },
    };
    expect(settleSave(save, shared)).toBe('saved');
  });

  it('settles a gap dismissal and a turn retry on their own rows', async () => {
    const before = await panelOf('reviewing');
    if (before.phase !== 'reviewing') throw new Error('expected a reviewing panel');
    const [gap] = before.gaps;
    const [turn, otherTurn] = before.turns;
    if (gap === undefined || turn === undefined || otherTurn === undefined) {
      throw new Error('expected a gap and two turns');
    }

    const gapSave = pending({ kind: 'gap', gapId: gap.id }, before);
    expect(settleSave(gapSave, otherStartCount(before))).toBe('waiting');
    const dismissed: PanelView = {
      ...before,
      gaps: before.gaps.map((entry) =>
        entry.id === gap.id ? { ...entry, status: 'dismissed', canDismiss: false } : entry,
      ),
    };
    expect(settleSave(gapSave, dismissed)).toBe('saved');

    const turnSave = pending({ kind: 'turn', turnId: turn.turnId }, before);
    const bump = (id: string): PanelView => ({
      ...before,
      turns: before.turns.map((entry) =>
        entry.turnId === id ? { ...entry, attempts: entry.attempts + 1 } : entry,
      ),
    });
    expect(settleSave(turnSave, bump(otherTurn.turnId))).toBe('waiting');
    expect(settleSave(turnSave, bump(turn.turnId))).toBe('saved');
  });

  it('settles accept, decline, withdraw and approve on the phase', async () => {
    const invited = await panelOf('invited', null);
    if (invited.phase !== 'invited') throw new Error('expected an invited panel');
    const save = pending({ kind: 'phase' }, invited);
    expect(settleSave(save, otherStartCount(invited))).toBe('waiting');
    const declined: PanelView = { ...invited, phase: 'declined' };
    expect(settleSave(save, declined)).toBe('saved');
  });
});

describe('settling a lost-ACK start or replay', () => {
  const summary = (collabId: string, createdAt: string): BreakoutSummary => ({
    collabId,
    phase: 'briefing',
    version: 1,
    kind: 'demo',
    replayed: false,
    seatNames: { A: 'Alex', B: 'Sam' },
    createdAt,
  });

  it('saves once a new breakout is listed and picks the newest one it did not know', async () => {
    const base = await panelOf('escalated');
    const before: PanelView = {
      ...base,
      breakouts: [summary('old', '2026-12-08T00:00:00Z')],
    };
    const save = pending({ kind: 'breakouts', demoSeat: null }, before);
    expect(settleSave(save, otherStartCount(before))).toBe('waiting');
    expect(newBreakoutOf(save, before)).toBeNull();

    const after: PanelView = {
      ...before,
      breakouts: [
        summary('old', '2026-12-08T00:00:00Z'),
        summary('newer', '2026-12-08T02:00:00Z'),
        summary('new', '2026-12-08T01:00:00Z'),
      ],
    };
    expect(settleSave(save, after)).toBe('saved');
    expect(newBreakoutOf(save, after)).toBe('newer');
  });

  it('marks a target the same on a fresh read of an unchanged panel', async () => {
    const first = await panelOf('escalated');
    const second = await panelOf('escalated');
    const target: SaveTarget = { kind: 'phase' };
    expect(second).not.toBe(first);
    expect(targetMark(target, second)).toBe(targetMark(target, first));
    expect(targetMark(target, null)).not.toBe(targetMark(target, first));
  });
});
