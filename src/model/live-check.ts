import type { ModelCall, ModelOutcome, ParseResult, PositionReply } from '../domain';
import { parsePosition } from '../domain';
import type { ModelRoutes } from './routes';

/** One attempt of the live check: the route's outcome, the parser's verdict and how long the call took. */
export interface LiveAttempt {
  readonly outcome: ModelOutcome;
  /** The verdict of `parsePosition` on the output; null when the outcome is not output. */
  readonly verdict: ParseResult<PositionReply> | null;
  readonly latencyMs: number;
}

/** The attempts Flow 9 gives a turn's output: the first and one retry after invalid output. */
export const liveAttemptLimit = 2;

/**
 * Asks the routes for a position until one parses, at most `liveAttemptLimit` times, as Flow 9
 * retries a turn's invalid output once. It stops at an outcome that is not output, which has no
 * verdict and which the live check fails.
 */
export const positionAttempts = async (
  routes: ModelRoutes,
  call: ModelCall,
  now: () => number,
): Promise<readonly LiveAttempt[]> => {
  const attempts: LiveAttempt[] = [];
  while (attempts.length < liveAttemptLimit) {
    const started = now();
    const outcome = await routes.call(call);
    const verdict = outcome.status === 'output' ? parsePosition(outcome.output) : null;
    attempts.push({ outcome, verdict, latencyMs: now() - started });
    if (verdict?.ok !== false) break;
  }
  return attempts;
};
