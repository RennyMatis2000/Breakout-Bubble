import { checkCitations, claimIdOf, parsePosition } from '../domain';
import type {
  CollabId,
  IsoTime,
  ParseResult,
  Position,
  PositionReply,
  SeatId,
  TurnId,
  VisibleView,
} from '../domain';

/**
 * Checks a position reply, a model's or an outside client's, the one way: `parsePosition`, so the
 * tool schema's rules hold, then `checkCitations` against the seat's `VisibleView`. The reason
 * names the failing path, never the reply's text.
 */
export const checkPosition = (view: VisibleView, output: unknown): ParseResult<PositionReply> => {
  const parsed = parsePosition(output);
  if (!parsed.ok) return parsed;
  const cited = checkCitations(
    view,
    parsed.value.claims.map((claim, at) => ({
      path: `claims[${String(at)}].citations`,
      citations: claim.citations,
    })),
  );
  return cited.ok ? parsed : { ok: false, reason: cited.reason };
};

/** The position row of a checked reply, each claim with its seat-qualified id. */
export const positionRowOf = (
  collabId: CollabId,
  seat: SeatId,
  reply: PositionReply,
  sealedAt: IsoTime,
  turnId: TurnId,
): Position => ({
  collabId,
  seat,
  stance: reply.stance,
  claims: reply.claims.map((claim, at) => ({
    id: claimIdOf(seat, at),
    text: claim.text,
    citations: claim.citations,
  })),
  sealedAt,
  turnId,
});
