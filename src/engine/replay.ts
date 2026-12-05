import { offersReplay, recordedSeats, replayIdOf } from '../domain';
import type {
  BriefItem,
  Collab,
  CollabId,
  CollabState,
  EvidenceObject,
  IsoTime,
  Seat,
  SeatId,
} from '../domain';
import type { EngineApi } from './api';
import { refused, succeeded } from './core';
import type { Core } from './core';
import { actingSeat } from './seats';

/** The **Watch a recorded run** command of Flow 10. */
export type ReplayCommands = Pick<EngineApi, 'openReplay'>;

interface ReplayRows {
  readonly collab: Collab;
  readonly seats: readonly Seat[];
  readonly evidence: readonly EvidenceObject[];
  readonly briefItems: readonly BriefItem[];
}

const replayRows = (state: CollabState, id: CollabId, at: IsoTime): ReplayRows => {
  const { collab } = state;
  const own = <R extends { readonly collabId: CollabId }>(rows: readonly R[]): R[] =>
    rows.filter((row) => row.collabId === collab.id).map((row) => ({ ...row, collabId: id }));
  const flipped = own(state.seats).some(
    (row) => row.persona !== null && recordedSeats[row.persona] !== row.seat,
  );
  const seatOf = (seat: SeatId): SeatId => (flipped ? (seat === 'A' ? 'B' : 'A') : seat);
  return {
    collab: {
      ...collab,
      id,
      initiatorSeat: seatOf(collab.initiatorSeat),
      activeKey: null,
      replayed: true,
      phase: 'sealing',
      version: 1,
      echo: false,
      revealedAt: null,
      closedAt: null,
      pageId: null,
      pageVersion: null,
      reopenDecisionId: null,
      reopenReason: null,
      createdAt: at,
    },
    seats: own(state.seats).map((row) => ({ ...row, seat: seatOf(row.seat) })),
    evidence: own(state.evidence).map((row) => ({
      ...row,
      seat: seatOf(row.seat),
      readers: { A: row.readers[seatOf('A')], B: row.readers[seatOf('B')] },
    })),
    briefItems: own(state.briefItems),
  };
};

/**
 * Builds `openReplay` over the shared core. On a demo breakout with a turn waiting for the free
 * quota, a participant opens its replay: a separate demo collab with `replayed` set, no
 * `active_key` and the id `replayIdOf` derives from the waiting collab's, holding the waiting
 * collab's seats, stored lenses and approved brief, so its recorded replies' seed keys resolve to
 * the same objects. Each persona takes its seat in `recordedSeats`: when the player invited the
 * other persona, every seat, evidence row and reader set and the initiator seat swap, so a recorded
 * review's seat-named target still names the other persona's claim. It starts in `sealing`, and
 * every model call of it carries `replayed`, so the replay route answers from the scenario's recorded run, no provider is called, and every
 * citation, sharing and echo check runs as on any breakout. The rows go in with `INSERT IGNORE`,
 * the collab row last, so a second press, a retried call, two presses at once or a press after a
 * crash between the inserts all converge on the one replay, which a later press returns even once
 * the quota has reset. It takes none of the site's daily starts, since its point is that the quota
 * is spent, and a replayed collab never counts toward decision memory.
 */
export const createReplayCommands = (core: Core): ReplayCommands => {
  const { store } = core;

  const openReplay: ReplayCommands['openReplay'] = async (input) => {
    const state = await store.load(input.collabId);
    if (state === null) return refused('not-found', 'No such breakout.');
    const { collab } = state;
    if (actingSeat(state, input.actor) === null) {
      return refused('not-allowed', 'Only a participant can watch the recorded run.');
    }
    if (collab.kind !== 'demo' || collab.replayed || collab.scenarioId === null) {
      return refused('not-allowed', 'Only a demo breakout has a recorded run.');
    }
    const id = replayIdOf(collab.id);
    let opened = false;
    if ((await store.load(id)) === null) {
      if (!offersReplay(state)) {
        return refused(
          'wrong-phase',
          'The recorded run is offered only while a turn waits for the free quota.',
        );
      }
      const rows = replayRows(state, id, core.now());
      await store.insert('seat', rows.seats);
      await store.insert('evidence', rows.evidence);
      await store.insert('brief_item', rows.briefItems);
      opened = (await store.insert('collab', [rows.collab])) > 0;
    }
    const replay = await core.ensureFollowUps(id);
    if (replay === null) return refused('not-found', 'No such breakout.');
    if (opened) await core.notify(replay.collab);
    return succeeded(replay.collab);
  };

  return { openReplay };
};
