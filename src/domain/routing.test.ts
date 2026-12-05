import { describe, expect, it } from 'vitest';
import { routeOwner } from './routing';
import type { Assignee, Collab, CollabKind, Seat, SeatId } from './types';

const collabOf = (kind: CollabKind, assignee: Assignee | null, initiatorSeat: SeatId): Collab => ({
  id: 'c1',
  workItemKey: 'KAN-1',
  activeKey: null,
  kind,
  replayed: false,
  scenarioId: kind === 'demo' ? 'settings-sync' : null,
  assignee,
  initiatorSeat,
  phase: 'reviewing',
  version: 4,
  echo: false,
  revealedAt: null,
  closedAt: null,
  pageId: null,
  pageVersion: null,
  reopenDecisionId: null,
  reopenReason: null,
  createdAt: '2026-12-05T09:00:00.000Z',
});

const seatOf = (seat: SeatId, accountId: string, domain: string | null): Seat => ({
  collabId: 'c1',
  seat,
  kind: 'account',
  persona: null,
  accountId,
  displayName: `Person ${seat}`,
  domain,
  cardStatus: 'missing',
});

const seats = [seatOf('A', 'acc-a', 'product'), seatOf('B', 'acc-b', 'backend')];

const route = (
  domain: string | null,
  options: {
    readonly kind?: CollabKind;
    readonly assignee?: Assignee | null;
    readonly initiatorSeat?: SeatId;
    readonly seats?: readonly Seat[];
  } = {},
) =>
  routeOwner(
    {
      collab: collabOf(
        options.kind ?? 'real',
        options.assignee ?? null,
        options.initiatorSeat ?? 'A',
      ),
      seats: options.seats ?? seats,
    },
    domain,
  );

describe('routeOwner', () => {
  it('routes to the seat whose domain matches, ignoring case, spacing and punctuation', () => {
    expect(route('Back end', { kind: 'demo' })).toEqual({ seat: 'B' });
    expect(route('PRODUCT', { kind: 'demo' })).toEqual({ seat: 'A' });
    expect(route('back-end', { assignee: { accountId: 'acc-x', displayName: 'X' } })).toEqual({
      seat: 'B',
    });
  });

  it('routes to the initiator’s seat when both seats match the domain', () => {
    const same = [seatOf('A', 'acc-a', 'backend'), seatOf('B', 'acc-b', 'Backend')];
    expect(route('backend', { seats: same, initiatorSeat: 'B' })).toEqual({ seat: 'B' });
    expect(route('backend', { seats: same, initiatorSeat: 'A' })).toEqual({ seat: 'A' });
  });

  it('falls back to the initiator on a demo breakout when no seat matches', () => {
    expect(route('design', { kind: 'demo', initiatorSeat: 'B' })).toEqual({ seat: 'B' });
    expect(route(null, { kind: 'demo' })).toEqual({ seat: 'A' });
  });

  it('falls back to the assignee’s account on a real breakout when the assignee holds no seat', () => {
    const assignee = { accountId: 'acc-x', displayName: 'Xu' };
    expect(route('design', { assignee })).toEqual({ accountId: 'acc-x' });
    expect(route(null, { assignee })).toEqual({ accountId: 'acc-x' });
  });

  it('falls back to the assignee’s seat on a real breakout when the assignee holds one', () => {
    expect(route('design', { assignee: { accountId: 'acc-b', displayName: 'Person B' } })).toEqual({
      seat: 'B',
    });
  });

  it('falls back to the initiator on a real breakout with no assignee', () => {
    expect(route('design', { initiatorSeat: 'B' })).toEqual({ seat: 'B' });
    expect(route('', {})).toEqual({ seat: 'A' });
  });

  it('ignores seats of another collab and seats with no domain', () => {
    const stray = [
      { ...seatOf('B', 'acc-b', 'design'), collabId: 'c2' },
      seatOf('A', 'acc-a', null),
      seatOf('B', 'acc-b', null),
    ];
    expect(route('design', { kind: 'demo', seats: stray, initiatorSeat: 'A' })).toEqual({
      seat: 'A',
    });
  });
});
