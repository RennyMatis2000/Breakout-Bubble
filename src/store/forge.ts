import { ForgeSQLAPIError, sql } from '@forge/sql';
import type { UpdateQueryResponse } from '@forge/sql';
import type { SqlExecutor, SqlRow } from './sql-store';

/** Forge SQL as a `SqlExecutor`; a write reports `affectedRows`, since `changedRows` reads 0 on TiDB (0002). */
export const forgeSql: SqlExecutor = {
  select: async (query, params) => {
    const result = await sql
      .prepare<SqlRow>(query)
      .bindParams(...params)
      .execute();
    return result.rows;
  },
  modify: async (query, params) => {
    const result = await sql
      .prepare<UpdateQueryResponse>(query)
      .bindParams(...params)
      .execute();
    return result.rows.affectedRows;
  },
};

/** Whether Forge SQL refused a statement for the install's limits (150 statements a second, 62.5 s of query time a minute): HTTP 429 or the rate-limit code. Such a statement did not run. */
export const isRefusedForLimits = (error: unknown): boolean =>
  error instanceof ForgeSQLAPIError &&
  (error.responseDetails.status === 429 || error.code === 'RATE_LIMIT_EXCEEDED');
