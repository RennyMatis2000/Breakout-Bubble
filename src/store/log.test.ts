import { describe, expect, it } from 'vitest';
import type { NewLogEntry } from '../domain';
import { appendLogStatement, readLogStatement } from './log';
import { insertStatement, SqlCollabStore, updateStatement } from './sql-store';
import type { SqlExecutor, SqlRow } from './sql-store';

const entry: NewLogEntry = {
  collabId: 'c1',
  at: '2026-12-05T09:00:00.000Z',
  actor: 'agent:A',
  effect: 'turn',
  objectIds: ['jira:KAN-1', 'confluence:100'],
  refId: 'c1:position:A',
  effectKey: 'position:A',
};

class RecordingSql implements SqlExecutor {
  readonly statements: string[] = [];

  select(query: string): Promise<readonly SqlRow[]> {
    this.statements.push(query);
    return Promise.resolve(
      query.includes('FROM `collab`') ? [{ id: 'c1', phase: 'closed', echo: 0 }] : [],
    );
  }

  modify(query: string): Promise<number> {
    this.statements.push(query);
    return Promise.resolve(1);
  }
}

describe('the log statements', () => {
  it('reads one collab’s log in (at, id) order', () => {
    expect(readLogStatement('c1')).toEqual({
      query: 'SELECT * FROM `log_entry` WHERE `collab_id` = ? ORDER BY `at`, `id`',
      params: ['c1'],
    });
  });

  it('appends an entry with INSERT IGNORE, leaving the id to the auto-increment', () => {
    expect(appendLogStatement(entry)).toEqual({
      query:
        'INSERT IGNORE INTO `log_entry` (`collab_id`, `at`, `actor`, `effect`, `object_ids`, `ref_id`, `effect_key`) VALUES (?, ?, ?, ?, CAST(? AS JSON), ?, ?)',
      params: [
        'c1',
        '2026-12-05T09:00:00.000Z',
        'agent:A',
        'turn',
        JSON.stringify(['jira:KAN-1', 'confluence:100']),
        'c1:position:A',
        'position:A',
      ],
    });
  });

  it('builds no update or other insert of log_entry', () => {
    expect(() => updateStatement('log_entry', { collabId: 'c1' }, { effect: 'decide' })).toThrow(
      'log_entry is append-only: no update',
    );
    expect(() => insertStatement('log_entry', [entry as unknown as SqlRow])).toThrow(
      'log_entry is append-only: no insert',
    );
  });

  it('gives the store no statement that edits or deletes a log row, and refuses one forced past the types', async () => {
    const sql = new RecordingSql();
    const store = new SqlCollabStore(sql);
    const forced = store as unknown as {
      update(table: string, guard: object, patch: object): Promise<number>;
      insert(table: string, rows: readonly object[]): Promise<number>;
    };
    await expect(forced.update('log_entry', { collabId: 'c1' }, { refId: null })).rejects.toThrow(
      'log_entry is append-only: no update',
    );
    await expect(forced.insert('log_entry', [entry])).rejects.toThrow(
      'log_entry is append-only: no insert',
    );
    expect(sql.statements).toEqual([]);
    expect(await store.appendLog(entry)).toBe(true);
    await store.load('c1');
    const logStatements = sql.statements.filter((query) => query.includes('`log_entry`'));
    expect(logStatements).toEqual([appendLogStatement(entry).query, readLogStatement('c1').query]);
    expect(sql.statements.some((query) => /^\s*(DELETE|TRUNCATE|REPLACE)\b/i.test(query))).toBe(
      false,
    );
    const methods = Object.getOwnPropertyNames(SqlCollabStore.prototype);
    expect(methods.filter((name) => /delete|remove|truncate|edit|log/i.test(name))).toEqual([
      'appendLog',
    ]);
  });
});
