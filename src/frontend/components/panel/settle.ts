import type { PanelView } from '../../../domain';
import { errorTextOf } from './format';

/** How long the panel waits for a command whose bridge call lost its ACK to show before calling it failed. */
export const ackSettleWindowMs = 15_000;

/** When, inside the settle window, the panel reads `getPanel` again in case no Realtime notice comes. */
export const ackRecheckMs = 5_000;

// GOTCHA(@forge/bridge): the host's callBridge rejects with a plain Error, no code, when its
// postMessage gets no ACK in time ('ACK timeout: no ACK received for "invoke" within 10000ms').
// The resolver may still have run and written, so only the message text tells this case apart.
const ackTimeoutPattern = /^ACK timeout: no ACK received for "invoke"/;

/** Whether a rejected `invoke` timed out waiting for the host bridge's ACK, so its outcome is unknown. */
export const isBridgeAckTimeout = (cause: unknown): boolean =>
  ackTimeoutPattern.test(errorTextOf(cause).trim());

/** A mark of everything the panel shows; two views have the same mark only when nothing moved. */
export const panelMark = (view: PanelView | null): string => JSON.stringify(view);

/** A command whose outcome is unknown because its bridge call lost its ACK. */
export interface PendingSave {
  /** The panel's mark when the command started. */
  readonly baseline: string;
  /** The bridge's error text, shown only if the panel never moves. */
  readonly message: string;
  /** Whether the settle window has run out. */
  readonly expired: boolean;
}

/** The pending save for a rejected command, or null when the rejection is an ordinary failure. */
export const pendingSaveOf = (cause: unknown, baseline: string): PendingSave | null =>
  isBridgeAckTimeout(cause) ? { baseline, message: errorTextOf(cause), expired: false } : null;

/** Where a pending save stands against the view the panel shows now. */
export type SaveOutcome = 'saved' | 'waiting' | 'failed';

/**
 * Settles a pending save: any move of the panel since the command started counts as saved, and
 * a panel that has not moved when the settle window runs out counts as failed.
 */
export const settleSave = (pending: PendingSave, view: PanelView | null): SaveOutcome => {
  if (panelMark(view) !== pending.baseline) return 'saved';
  return pending.expired ? 'failed' : 'waiting';
};
