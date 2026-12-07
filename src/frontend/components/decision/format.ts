import type { DecisionChoice, DecisionView, SeatId } from '../../../domain';

/** Formats a resolved decision's outcome text for display on the panel. */
export const formatDecisionOutcome = (
  decision: Pick<DecisionView, 'choice' | 'ownText' | 'positions'>,
  seatNames: Readonly<Record<SeatId, string>>,
): string | null => {
  if (decision.choice === 'A') return `${seatNames.A} (Seat A): ${decision.positions.A}`;
  if (decision.choice === 'B') return `${seatNames.B} (Seat B): ${decision.positions.B}`;
  if (decision.choice === 'own') {
    const text = decision.ownText?.trim() ?? '';
    return text === '' ? 'Own decision' : `Own decision: ${text}`;
  }
  return null;
};

/** Whether a decision submission draft is valid and ready to send. */
export const canSubmitDecision = (choice: DecisionChoice | null, ownText: string): boolean => {
  if (choice === 'A' || choice === 'B') return true;
  if (choice === 'own') return ownText.trim().length > 0;
  return false;
};

/** Safe string extraction from UI Kit serialisable `onChange` events (`value?: unknown`). */
export const readInputValue = (event: { readonly target: { readonly value?: unknown } }): string =>
  typeof event.target.value === 'string' ? event.target.value : '';

/** Exact decision choice button label for a seat. */
export const pickSeatLabel = (seat: SeatId, displayName: string): string =>
  `Pick ${displayName} (${seat})`;
