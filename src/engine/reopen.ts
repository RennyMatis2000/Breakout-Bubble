import { reopenerOf } from '../domain';
import type { EngineApi } from './api';
import { refused, reopenDecision, succeeded } from './core';
import type { Core } from './core';
import { cleanText, decisionTextChars } from './decision';
import { actingSeat } from './seats';

/** The "I disagree" command of Flow 7. */
export type ReopenCommands = Pick<EngineApi, 'reopen'>;

/**
 * Builds `reopen` over the shared core. Only the seat that did not decide may reopen a decided
 * decision of a closed breakout, with a reason. Two statements, in this order (fix C): the collab
 * back to `escalated` with its version bumped and the decision and reason named, then that decision
 * to `reopened`; a crash between them leaves an `escalated` collab beside a decided decision, which
 * `ensureFollowUps` finishes, so a closed collab never holds an open decision. `active_key` stays
 * `NULL`, so the reopened breakout never clashes with a newer one on the same work item.
 */
export const createReopenCommands = (core: Core): ReopenCommands => {
  const { store } = core;

  const reopen: ReopenCommands['reopen'] = async (input) => {
    const state = await core.ensureFollowUps(input.collabId);
    if (state === null) return refused('not-found', 'No such breakout.');
    const { collab } = state;
    const decision = state.decisions.find(
      (row) => row.collabId === collab.id && row.id === input.decisionId,
    );
    if (decision === undefined) return refused('not-found', 'No such decision.');
    if (actingSeat(state, input.actor) !== reopenerOf(state, decision)) {
      return refused(
        'not-allowed',
        'Only the participant who did not decide this decision can reopen it.',
      );
    }
    if (collab.reopenDecisionId === decision.id && collab.phase !== 'closed') {
      return succeeded(collab);
    }
    if (collab.phase !== 'closed' || decision.status !== 'decided') {
      return refused(
        'wrong-phase',
        'Only a decided decision of a closed breakout can be reopened.',
      );
    }
    const reason = cleanText(input.reason);
    if (reason === null) {
      return refused(
        'invalid-input',
        `Say why you disagree in 1 to ${String(decisionTextChars)} characters.`,
      );
    }
    const moved = await store.update(
      'collab',
      { id: collab.id, phase: 'closed', version: collab.version },
      {
        phase: 'escalated',
        version: { add: 1 },
        reopenDecisionId: decision.id,
        reopenReason: reason,
        closedAt: null,
      },
    );
    if (moved === 0) {
      const after = await core.ensureFollowUps(collab.id);
      return after !== null &&
        after.collab.reopenDecisionId === decision.id &&
        after.collab.phase !== 'closed'
        ? succeeded(after.collab)
        : refused('conflict', 'This breakout changed while you were reopening it; reload it.');
    }
    await reopenDecision(store, collab.id, {
      decisionId: decision.id,
      version: collab.version + 1,
      reason,
    });
    const after = await core.ensureFollowUps(collab.id);
    if (after !== null) await core.notify(after.collab);
    return succeeded(after?.collab ?? collab);
  };

  return { reopen };
};
