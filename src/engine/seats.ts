import type { CollabState, DecisionOwner, SeatId } from '../domain';
import type { Actor } from './api';

/** Whether the account holds a seat of the collab; on a demo collab the opener holds both. */
export const isParticipant = (state: CollabState, actor: Actor): boolean =>
  state.seats.some((row) => row.collabId === state.collab.id && row.accountId === actor.accountId);

/**
 * The seat the actor acts as: on a real collab the seat of their own account, `actAs` ignored; on a
 * demo collab the persona `actAs` names, when the actor opened it; otherwise none.
 */
export const actingSeat = (state: CollabState, actor: Actor): SeatId | null => {
  const own = state.seats.filter(
    (row) => row.collabId === state.collab.id && row.accountId === actor.accountId,
  );
  if (state.collab.kind === 'demo') {
    return actor.actAs !== null && own.some((row) => row.seat === actor.actAs) ? actor.actAs : null;
  }
  return own.length === 1 ? (own[0]?.seat ?? null) : null;
};

/** Whether the actor is a decision's owner: acting as its seat, or signed in as its account when it is owned by an account that holds no seat. */
export const isOwner = (state: CollabState, actor: Actor, owner: DecisionOwner): boolean =>
  'seat' in owner ? actingSeat(state, actor) === owner.seat : owner.accountId === actor.accountId;

/** Whether the account owns a decision of the collab as an account, as the assignee does when `routeOwner` falls back to them. */
export const ownsDecisionAsAccount = (state: CollabState, actor: Actor): boolean =>
  state.decisions.some(
    (row) =>
      row.collabId === state.collab.id &&
      'accountId' in row.owner &&
      row.owner.accountId === actor.accountId,
  );

/** The seat the initiator invited. */
export const inviteeOf = (state: CollabState): SeatId =>
  state.collab.initiatorSeat === 'A' ? 'B' : 'A';

/** Whether every seat's lens has been read and stored: the seat's card status is set last. */
export const lensesComplete = (state: CollabState): boolean =>
  state.seats.filter((row) => row.collabId === state.collab.id).length === 2 &&
  state.seats.every((row) => row.collabId !== state.collab.id || row.cardStatus !== null);
