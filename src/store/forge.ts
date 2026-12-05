import { sql } from '@forge/sql';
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
