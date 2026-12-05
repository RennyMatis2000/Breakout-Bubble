import {
  isShareable,
  phaseTable,
  revealedAnswers,
  revealedClaims,
  revealedGaps,
  revealedStances,
} from '../domain';
import type {
  CollabState,
  CommandResult,
  CrossingDecision,
  HoldItemKind,
  HoldStatus,
} from '../domain';
import type { EngineApi } from './api';
import { refused, succeeded } from './core';
import type { Core } from './core';
import { actingSeat } from './seats';

/** The owner's commands on a held item (architecture.md, Flow 5, step 3): each one conditional update from `held`, safe to repeat. */
export type HoldCommands = Pick<EngineApi, 'share' | 'decline'>;

const itemKinds: readonly HoldItemKind[] = ['claim', 'gap', 'answer'];

/** The crossing decision of the stored item a hold covers, recomputed from stored state, or null when no such item is stored. */
export const holdItemDecision = (
  state: CollabState,
  itemKind: HoldItemKind,
  itemId: string,
): CrossingDecision | null => {
  switch (itemKind) {
    case 'claim':
      return (
        [...revealedClaims(state), ...revealedStances(state)].find(
          (item) => item.claim.id === itemId,
        )?.decision ?? null
      );
    case 'gap':
      return revealedGaps(state).find((item) => item.gap.id === itemId)?.decision ?? null;
    case 'answer':
      return revealedAnswers(state).find((item) => item.ask.id === itemId)?.decision ?? null;
  }
};

const settledAs: Readonly<Record<Exclude<HoldStatus, 'held'>, CommandResult>> = {
  shared: refused('conflict', 'This item is already shared, and a share cannot be recalled.'),
  declined: refused('conflict', 'This item was already declined.'),
  expired: refused('wrong-phase', 'This held item expired when the breakout closed.'),
};

/** Builds `share` and `decline` over the shared core. */
export const createHoldCommands = (core: Core): HoldCommands => {
  const { store } = core;

  const finish = async (state: CollabState, changed: boolean): Promise<CommandResult> => {
    const after = await core.ensureFollowUps(state.collab.id);
    if (changed && after !== null) await core.notify(after.collab);
    return succeeded(after?.collab ?? state.collab);
  };

  const resolve =
    (to: 'shared' | 'declined') =>
    async (input: Parameters<HoldCommands['share']>[0]): Promise<CommandResult> => {
      const state = await store.load(input.collabId);
      if (state === null) return refused('not-found', 'No such breakout.');
      if (!itemKinds.includes(input.itemKind)) {
        return refused('invalid-input', 'Name a held claim, gap or answer.');
      }
      const find = (from: CollabState) =>
        from.holds.find(
          (row) =>
            row.collabId === from.collab.id &&
            row.itemKind === input.itemKind &&
            row.itemId === input.itemId,
        );
      const hold = find(state);
      const decision = holdItemDecision(state, input.itemKind, input.itemId);
      if (hold === undefined || decision === null)
        return refused('not-found', 'No such held item.');
      if (actingSeat(state, input.actor) !== hold.seat) {
        return refused('not-allowed', 'Only the owner of this item can share or decline it.');
      }
      if (!isShareable(decision)) {
        return refused(
          'not-allowed',
          'This item rests on a restricted comment, so it never crosses.',
        );
      }
      if (hold.status === to) return finish(state, false);
      if (hold.status !== 'held') return settledAs[hold.status];
      if (phaseTable[state.collab.phase].terminal) {
        return refused('wrong-phase', 'This breakout has ended.');
      }
      const changed = await store.update(
        'hold',
        {
          collabId: state.collab.id,
          itemKind: hold.itemKind,
          itemId: hold.itemId,
          seat: hold.seat,
          status: 'held',
        },
        { status: to, changedAt: core.now() },
      );
      if (changed === 0) {
        const now = await store.load(state.collab.id);
        const status = now === null ? undefined : find(now)?.status;
        if (status !== undefined && status !== to && status !== 'held') return settledAs[status];
      }
      return finish(state, changed > 0);
    };

  return { share: resolve('shared'), decline: resolve('declined') };
};
