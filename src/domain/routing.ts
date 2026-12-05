import type { CollabState, DecisionOwner } from './types';

const domainKey = (domain: string): string => domain.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/**
 * Who owns a decision in one domain (architecture.md, Flow 6): the seat whose domain it is, matched
 * without regard to case, spacing or punctuation, so `Back end` reaches a `backend` seat, and the
 * initiator's seat when both match. With no match, on a real breakout the work item's assignee, as
 * their seat when they hold one and as their account otherwise; failing that, the initiator.
 */
export const routeOwner = (
  state: Pick<CollabState, 'collab' | 'seats'>,
  domain: string | null,
): DecisionOwner => {
  const { collab } = state;
  const seats = state.seats.filter((row) => row.collabId === collab.id);
  const wanted = domain === null ? '' : domainKey(domain);
  if (wanted !== '') {
    const matched = seats.filter((row) => row.domain !== null && domainKey(row.domain) === wanted);
    const owner = matched.find((row) => row.seat === collab.initiatorSeat) ?? matched[0];
    if (owner !== undefined) return { seat: owner.seat };
  }
  if (collab.kind === 'real' && collab.assignee !== null) {
    const { accountId } = collab.assignee;
    const held = seats.find((row) => row.accountId === accountId);
    return held === undefined ? { accountId } : { seat: held.seat };
  }
  return { seat: collab.initiatorSeat };
};
