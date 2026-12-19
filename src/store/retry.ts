import type { SqlExecutor } from './sql-store';

/** When `retryRefused` repeats a statement: whether an error is a refusal worth repeating, the wait before each repeat, and the sleep, which tests replace. */
export interface RetryPolicy {
  readonly isRefused: (error: unknown) => boolean;
  readonly delaysMs: readonly number[];
  readonly sleep: (ms: number) => Promise<void>;
}

/** A `SqlExecutor` that repeats a statement Forge SQL refused for the install's limits, once after each of `delaysMs`, then gives up with the last error. A refused statement did not run, so repeating it is safe. */
export const retryRefused = (inner: SqlExecutor, policy: RetryPolicy): SqlExecutor => {
  const attempt = async <T>(run: () => Promise<T>, waited: number): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      const delay = policy.delaysMs[waited];
      if (delay === undefined || !policy.isRefused(error)) throw error;
      await policy.sleep(delay);
      return attempt(run, waited + 1);
    }
  };
  return {
    select: (query, params) => attempt(() => inner.select(query, params), 0),
    modify: (query, params) => attempt(() => inner.modify(query, params), 0),
  };
};
