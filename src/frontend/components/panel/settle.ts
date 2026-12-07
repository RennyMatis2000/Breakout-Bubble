import type { CollabId, HoldItemRef, HoldView, PanelView, SeatId, TurnId } from '../../../domain';
import { errorTextOf } from './format';

/** How long the panel waits for a command whose bridge call lost its ACK to show before calling it failed. */
export const ackSettleWindowMs = 15_000;

/** How often the panel reads `getPanel` again while a save is pending, and how long it waits to retry a read that lost its ACK. */
export const ackRecheckMs = 5_000;

/** How many times in a row the panel retries a background `getPanel` read that lost its ACK; reads are safe to repeat. */
export const ackReadRetries = 2;

/** What the panel shows when a lost-ACK command never shows up; the engine's own refusal, if any, is unknown. */
export const unconfirmedSaveText =
  'Breakout Bubble could not confirm this change: the panel did not update within 15 seconds. Refresh to check whether it was saved before trying again.';

// GOTCHA(@forge/bridge): the host's callBridge rejects with a plain Error, no code, when its
// postMessage gets no ACK in time ('ACK timeout: no ACK received for "invoke" within 10000ms').
// The resolver may still have run and written, so only the message text tells this case apart.
const ackTimeoutPattern = /^ACK timeout: no ACK received for "invoke"/;

/** Whether a rejected `invoke` timed out waiting for the host bridge's ACK, so its outcome is unknown. */
export const isBridgeAckTimeout = (cause: unknown): boolean =>
  ackTimeoutPattern.test(errorTextOf(cause).trim());

/** The part of the panel a command changes when it lands, so a change it did not cause is not taken for it. */
export type SaveTarget =
  | { readonly kind: 'phase' }
  | { readonly kind: 'decision'; readonly decisionId: string }
  | { readonly kind: 'gap'; readonly gapId: string }
  | { readonly kind: 'hold'; readonly item: HoldItemRef }
  | { readonly kind: 'turn'; readonly turnId: TurnId }
  | { readonly kind: 'breakouts'; readonly demoSeat: SeatId | null };

const collabOf = (view: PanelView | null): CollabId | null =>
  view === null || view.phase === 'none' ? null : view.collabId;

const holdOf = (view: PanelView | null, item: HoldItemRef): HoldView | null | undefined => {
  if (view === null || !('gaps' in view)) return undefined;
  switch (item.itemKind) {
    case 'gap':
      return view.gaps.find((gap) => gap.id === item.itemId)?.hold;
    case 'answer':
      return view.gaps.flatMap((gap) => gap.answers).find((answer) => answer.askId === item.itemId)
        ?.hold;
    case 'claim':
      for (const position of Object.values(view.positions)) {
        if (position.stance.id === item.itemId) return position.stance.hold;
        const claim = position.claims.find((entry) => entry.id === item.itemId);
        if (claim !== undefined) return claim.hold;
      }
      return undefined;
  }
};

const sliceOf = (target: SaveTarget, view: PanelView | null): unknown => {
  switch (target.kind) {
    case 'phase':
      return { collabId: collabOf(view), phase: view?.phase ?? null };
    case 'decision':
      return {
        collabId: collabOf(view),
        phase: view?.phase ?? null,
        decision:
          view !== null && 'decisions' in view
            ? view.decisions.find((decision) => decision.id === target.decisionId)
            : undefined,
      };
    case 'gap':
      return view !== null && 'gaps' in view
        ? view.gaps.find((gap) => gap.id === target.gapId)
        : undefined;
    case 'hold':
      return holdOf(view, target.item);
    case 'turn':
      return view !== null && view.phase !== 'none'
        ? view.turns.find((turn) => turn.turnId === target.turnId)
        : undefined;
    case 'breakouts':
      return (view?.breakouts ?? []).map((breakout) => breakout.collabId).sort();
  }
};

/** A mark of the part of the panel `target` names; it differs between two views only when that part moved. */
export const targetMark = (target: SaveTarget, view: PanelView | null): string =>
  JSON.stringify(sliceOf(target, view)) ?? 'null';

/** A command whose outcome is unknown because its bridge call lost its ACK. */
export interface PendingSave {
  /** The part of the panel the command changes. */
  readonly target: SaveTarget;
  /** The target's mark when the command started. */
  readonly baseline: string;
  /** The breakouts listed when the command started, so a new one can be found. */
  readonly knownBreakouts: readonly CollabId[];
  /** Whether the settle window has run out. */
  readonly expired: boolean;
}

/** The pending save for a rejected command, or null when the rejection is an ordinary failure. */
export const pendingSaveOf = (
  cause: unknown,
  target: SaveTarget,
  before: PanelView | null,
): PendingSave | null =>
  isBridgeAckTimeout(cause)
    ? {
        target,
        baseline: targetMark(target, before),
        knownBreakouts: (before?.breakouts ?? []).map((breakout) => breakout.collabId),
        expired: false,
      }
    : null;

/** Where a pending save stands against the view the panel shows now. */
export type SaveOutcome = 'saved' | 'waiting' | 'failed';

/**
 * Settles a pending save: a move of the command's own target since it started counts as saved,
 * and a target that has not moved when the settle window runs out counts as failed.
 */
export const settleSave = (pending: PendingSave, view: PanelView | null): SaveOutcome => {
  if (targetMark(pending.target, view) !== pending.baseline) return 'saved';
  return pending.expired ? 'failed' : 'waiting';
};

/** The newest breakout listed now that was not listed when the command started, if any. */
export const newBreakoutOf = (pending: PendingSave, view: PanelView | null): CollabId | null => {
  const known = new Set(pending.knownBreakouts);
  const added = (view?.breakouts ?? []).filter((breakout) => !known.has(breakout.collabId));
  const newest = [...added].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  return newest[0]?.collabId ?? null;
};
