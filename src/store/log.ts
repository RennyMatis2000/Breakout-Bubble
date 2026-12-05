import type { CollabId, NewLogEntry } from '../domain';
import { quote, tables } from './schema';
import type { TableKey } from './schema';

/** The append-only table: rows are added by `appendLogStatement` and read by `readLogStatement`, never updated or deleted. */
export const logTable = 'log_entry';

/** A log statement and its values. */
export interface LogStatement {
  readonly query: string;
  readonly params: readonly (string | null)[];
}

/** Refuses any statement on `log_entry` but its append and its read, so no update, delete or other insert reaches the log. */
export const refuseLogWrite = <T extends TableKey>(
  table: T,
  verb: 'update' | 'insert',
): Exclude<T, typeof logTable> => {
  if (table === logTable) throw new Error(`log_entry is append-only: no ${verb}`);
  return table as Exclude<T, typeof logTable>;
};

const appended = tables.log_entry.columns.filter((col) => col.field !== 'id');

/** The log of one collab in `(at, id)` order: two entries at the same instant keep the order the auto-increment id gave their appends. */
export const readLogStatement = (collabId: CollabId): LogStatement => ({
  query: `SELECT * FROM ${quote(logTable)} WHERE ${quote('collab_id')} = ? ORDER BY ${quote('at')}, ${quote('id')}`,
  params: [collabId],
});

/** The `INSERT IGNORE` of one log entry: its unique `(collab_id, effect_key)` skips a repeated effect, and the database gives it the next id. */
export const appendLogStatement = (entry: NewLogEntry): LogStatement => {
  const values: Readonly<Record<keyof NewLogEntry, string | null>> = {
    collabId: entry.collabId,
    at: entry.at,
    actor: entry.actor,
    effect: entry.effect,
    objectIds: JSON.stringify(entry.objectIds),
    refId: entry.refId,
    effectKey: entry.effectKey,
  };
  const params = appended.map((col) => {
    if (!(col.field in values)) throw new Error(`no log value for ${col.column}`);
    return values[col.field as keyof NewLogEntry];
  });
  return {
    query: `INSERT IGNORE INTO ${quote(logTable)} (${appended.map((col) => quote(col.column)).join(', ')}) VALUES (${appended.map((col) => (col.kind === 'json' ? 'CAST(? AS JSON)' : '?')).join(', ')})`,
    params,
  };
};
