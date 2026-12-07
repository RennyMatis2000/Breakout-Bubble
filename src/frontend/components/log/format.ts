import type { LogEffect, LogEntryView, ObjectRefView, SeatId } from '../../../domain';
import type { LozengeAppearance } from '../panel/format';

/** Returns a copy of `entries` sorted strictly by `(at, id)` ascending. */
export const sortLogEntries = (entries: readonly LogEntryView[]): readonly LogEntryView[] =>
  [...entries].sort((left, right) => {
    const byTime = left.at.localeCompare(right.at);
    return byTime !== 0 ? byTime : left.id - right.id;
  });

/** Semantic lozenge appearance for each append-only `LogEffect`. */
export const effectAppearance = (effect: LogEffect): LozengeAppearance => {
  switch (effect) {
    case 'invite':
    case 'accept':
      return 'new';
    case 'decline':
    case 'withdraw':
      return 'removed';
    case 'read':
    case 'turn':
      return 'default';
    case 'reveal':
    case 'decide':
      return 'success';
    case 'echo':
    case 'hold':
    case 'reopen':
      return 'warning';
    case 'share':
    case 'ask':
    case 'answer':
      return 'information';
    case 'reassign':
      return 'moved';
    case 'expire':
      return 'neutral';
  }
};

/** Formats a log entry's `actor` (`agent:A`, `agent:B`, `app`, or account id) for display. */
export const formatLogActor = (
  actor: string,
  seatNames: Readonly<Record<SeatId, string>>,
): string => {
  if (actor === 'agent:A') return `${seatNames.A}'s agent`;
  if (actor === 'agent:B') return `${seatNames.B}'s agent`;
  if (actor === 'app') return 'Breakout Bubble';
  return actor;
};

/** Plain-text label for one log object reference, redacting unreadable items as `private object`. */
export const logObjectLabel = (ref: ObjectRefView): string =>
  ref.kind === 'object' ? `${ref.objectKind}: ${ref.title}` : 'private object';
