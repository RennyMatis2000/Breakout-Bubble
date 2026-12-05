import { crosses, otherSeat, reopenerOf, revealedClaims, sharedReaders } from '../domain';
import type {
  AgentView,
  CollabState,
  DecisionOwner,
  EvidenceKind,
  EvidenceObject,
  LogEntry,
  LogView,
  ObjectId,
  ObjectRefView,
  QueryResult,
  Readers,
  RevealedClaim,
  SeatId,
  SeenObjectView,
  TurnId,
} from '../domain';
import type { CollabInput } from './api';
import type { Core } from './core';
import { accountName } from './decision';
import { actingSeat, isParticipant } from './seats';

/** The log queries: the audit log and "what this agent could see", each built for one viewer. */
export interface LogQueries {
  agentView(input: CollabInput & { readonly turnId: TurnId }): Promise<QueryResult<AgentView>>;
  log(input: CollabInput): Promise<QueryResult<LogView>>;
}

const notAllowed = <T>(message: string): QueryResult<T> => ({
  ok: false,
  error: { code: 'not-allowed', message, retryAt: null },
});

const notFound = <T>(): QueryResult<T> => ({
  ok: false,
  error: { code: 'not-found', message: 'No such breakout.', retryAt: null },
});

/**
 * The object references one seat may see: an object renders with its title and link only when
 * the viewer's seat is among its readers, and as `{ kind: 'private' }` otherwise, also when no
 * seat is acting or the collab stores no row for it.
 */
export const objectsFor = (state: CollabState, viewer: SeatId | null) => {
  const readers = new Map<ObjectId, Readers>();
  const readersOf = (objectId: ObjectId): Readers => {
    const known = readers.get(objectId);
    if (known !== undefined) return known;
    const found = sharedReaders(state, objectId);
    readers.set(objectId, found);
    return found;
  };
  const rowOf = (objectId: ObjectId): EvidenceObject | undefined => {
    const rows = state.evidence.filter(
      (row) => row.collabId === state.collab.id && row.objectId === objectId,
    );
    return rows.find((row) => row.seat === viewer) ?? rows[0];
  };
  const ref = (objectId: ObjectId): ObjectRefView => {
    const row = rowOf(objectId);
    if (viewer === null || row === undefined || !readersOf(objectId)[viewer]) {
      return { kind: 'private' };
    }
    return {
      kind: 'object',
      objectId,
      objectKind: row.kind,
      title: row.title,
      url: row.sourceUrl,
    };
  };
  return { ref, rowOf };
};

/** Whether a revealed claim or stance reaches the acting seat: its own always, the other seat's only after the reveal and when it crosses. */
export const seenBy = (state: CollabState, acting: SeatId | null, item: RevealedClaim): boolean => {
  if (acting === item.seat) return true;
  if (acting === null || state.collab.revealedAt === null) return false;
  const key = {
    collabId: state.collab.id,
    itemKind: 'claim',
    itemId: item.claim.id,
    owner: item.seat,
  } as const;
  return crosses(item.decision, state.holds, key);
};

const crossingCitations = (
  state: CollabState,
  acting: SeatId | null,
  seat: SeatId,
): ReadonlySet<ObjectId> =>
  new Set(
    revealedClaims(state)
      .filter((item) => item.seat === seat && seenBy(state, acting, item))
      .flatMap((item) => item.claim.citations),
  );

const isSeat = (value: string | null): value is SeatId => value === 'A' || value === 'B';

const ownerSeat = (owner: DecisionOwner | null | undefined): SeatId | null =>
  owner !== null && owner !== undefined && 'seat' in owner ? owner.seat : null;

const seatOfEntry = (state: CollabState, entry: LogEntry): SeatId | null => {
  const { collab } = state;
  const invitee = otherSeat(collab.initiatorSeat);
  const decision = state.decisions.find(
    (row) => row.collabId === collab.id && row.id === entry.refId,
  );
  switch (entry.effect) {
    case 'invite':
    case 'withdraw':
      return collab.initiatorSeat;
    case 'accept':
      return invitee;
    case 'read':
      return isSeat(entry.refId) ? entry.refId : null;
    case 'decide':
      return ownerSeat(decision?.owner);
    case 'reassign':
      return ownerSeat(decision?.reassignedFrom);
    case 'reopen':
      return decision === undefined ? null : reopenerOf(state, decision);
    case 'share':
    case 'decline': {
      if (entry.effectKey === 'decline') return invitee;
      const hold = state.holds.find(
        (row) =>
          row.collabId === collab.id &&
          entry.effectKey === `${entry.effect}:${row.itemKind}:${row.itemId}`,
      );
      return hold?.seat ?? null;
    }
    default:
      return null;
  }
};

const actorName = (state: CollabState, entry: LogEntry): string => {
  const { actor } = entry;
  if (actor === 'app') return 'Breakout Bubble';
  if (actor.startsWith('agent:')) {
    const seat = state.seats.find(
      (row) => row.collabId === state.collab.id && `agent:${row.seat}` === actor,
    );
    return seat === undefined ? 'An agent' : `${seat.displayName}'s agent`;
  }
  const seat = seatOfEntry(state, entry);
  const row = state.seats.find(
    (candidate) => candidate.collabId === state.collab.id && candidate.seat === seat,
  );
  return row?.accountId === actor ? row.displayName : accountName(state, actor);
};

/** The log's order: by `at`, then by the auto-increment id, whatever order the store returned. */
export const byAtThenId = (left: LogEntry, right: LogEntry): number =>
  left.at === right.at ? left.id - right.id : left.at < right.at ? -1 : 1;

const kindRank = (kind: EvidenceKind): number => (kind === 'card' ? 0 : kind === 'memory' ? 1 : 2);

/** Builds the log queries over the shared core. */
export const createLogQueries = (core: Core): LogQueries => {
  const { store } = core;

  const agentView: LogQueries['agentView'] = async (input) => {
    const state = await store.load(input.collabId);
    if (state === null || !isParticipant(state, input.actor)) return notFound();
    const turn = state.turns.find(
      (row) => row.id === input.turnId && row.collabId === state.collab.id,
    );
    if (turn === undefined) return notFound();
    const acting = actingSeat(state, input.actor);
    if (turn.status !== 'done' || acting === null) {
      return notAllowed('This turn has no inputs to show you.');
    }
    const { ref } = objectsFor(state, acting);
    const kindOf = (objectId: ObjectId): EvidenceKind => {
      const rows = state.evidence.filter(
        (row) => row.collabId === state.collab.id && row.objectId === objectId,
      );
      return (rows.find((row) => row.seat === turn.seat) ?? rows[0])?.kind ?? 'page';
    };
    const seen: readonly SeenObjectView[] = turn.objectIds.map((objectId) => ({
      kind: kindOf(objectId),
      object: ref(objectId),
    }));
    return {
      ok: true,
      value: {
        collabId: state.collab.id,
        turnId: turn.id,
        seat: turn.seat,
        kind: turn.kind,
        route: turn.route,
        tokensIn: turn.tokensIn,
        tokensOut: turn.tokensOut,
        objects: seen.toSorted((left, right) => kindRank(left.kind) - kindRank(right.kind)),
      },
    };
  };

  const log: LogQueries['log'] = async (input) => {
    const state = await store.load(input.collabId);
    if (state === null || !isParticipant(state, input.actor)) return notFound();
    const acting = actingSeat(state, input.actor);
    if (acting === null) return notAllowed('Act as a seat of this breakout to read its log.');
    const { ref } = objectsFor(state, acting);
    const peer = otherSeat(acting);
    const peerCitations =
      peer === null ? new Set<ObjectId>() : crossingCitations(state, acting, peer);
    const byPeer = (actor: string): boolean =>
      actor.startsWith('agent:') && actor !== `agent:${acting}`;
    return {
      ok: true,
      value: {
        collabId: state.collab.id,
        entries: state.log
          .filter((entry) => entry.collabId === state.collab.id)
          .filter((entry) => !byPeer(entry.actor) || state.collab.revealedAt !== null)
          .toSorted(byAtThenId)
          .map((entry) => ({
            id: entry.id,
            at: entry.at,
            actor: actorName(state, entry),
            effect: entry.effect,
            objects: (byPeer(entry.actor)
              ? entry.objectIds.filter((objectId) => peerCitations.has(objectId))
              : entry.objectIds
            ).map(ref),
            refId: entry.refId,
          })),
      },
    };
  };

  return { agentView, log };
};
