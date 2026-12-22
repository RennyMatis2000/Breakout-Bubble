import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, onTestFinished } from 'vitest';
import { createRequestBudgetTable, createSiteAdmission, siteLimits } from './request-budget';
import type { RequestKind } from './request-budget';
import type { SqlExecutor } from './sql-store';

const kinds = ['read', 'change', 'setup', 'status', 'integration'] as const;
const midnight = Date.parse('2027-01-01T00:00:00Z');
const minute = 60_000;
const day = 1_440 * minute;

const site = (start = midnight) => {
  const sql = new DatabaseSync(':memory:');
  onTestFinished(() => sql.close());
  let time = start;
  const db: Pick<SqlExecutor, 'modify'> = {
    modify: (query, params) =>
      Promise.resolve().then(() => {
        const statement = sql.prepare(query.replace('INSERT IGNORE', 'INSERT OR IGNORE'));
        return Number(statement.run(...params).changes);
      }),
  };
  const migrate = (error: unknown) => {
    if (!(error instanceof Error && error.message.includes('no such table: request_budget'))) {
      return Promise.reject(new Error('Unexpected SQL failure', { cause: error }));
    }
    sql.exec(createRequestBudgetTable);
    return Promise.resolve();
  };
  const take = createSiteAdmission(db, migrate, () => time);
  const burst = (kind: RequestKind, requests: number) =>
    Promise.all(Array.from({ length: requests }, () => take(kind))).then(
      (results) => results.filter(Boolean).length,
    );
  return {
    take,
    burst,
    db,
    setTime: (next: number) => {
      time = next;
    },
    rows: () => sql.prepare('SELECT * FROM request_budget ORDER BY bucket').all(),
  };
};

describe('per-installation request budgets', () => {
  it('initializes a cold database, admits exactly one minute of concurrent first requests and preserves other buckets', async () => {
    const { burst, take, rows } = site();
    const limit = siteLimits.read.minute;
    expect(await burst('read', limit + 20)).toBe(limit);
    expect(await take('read')).toBe(false);
    expect(rows()).toMatchObject([{ bucket: 'read', minute_used: limit, day_used: limit }]);
    for (const kind of ['change', 'setup', 'status', 'integration'] as const) {
      expect(await take(kind)).toBe(true);
    }
  });

  it.each(kinds)(
    'limits %s at both window boundaries and reopens at midnight UTC',
    async (kind) => {
      const { burst, take, setTime, rows } = site();
      const limit = siteLimits[kind];
      let remaining = limit.day;
      let offset = 0;
      while (remaining > 0) {
        const expected = Math.min(remaining, limit.minute);
        setTime(midnight + offset);
        expect(await burst(kind, expected + 1)).toBe(expected);
        setTime(midnight + offset + minute - 1);
        expect(await take(kind)).toBe(false);
        remaining -= expected;
        offset += minute;
      }
      setTime(midnight + day - 1);
      expect(await take(kind)).toBe(false);
      expect(rows()).toMatchObject([{ day_used: limit.day }]);
      setTime(midnight + day);
      expect(await take(kind)).toBe(true);
      expect(rows()).toMatchObject([{ day_used: 1, minute_used: 1 }]);
    },
  );

  it('rejects late requests without rolling back the current minute or day', async () => {
    const { take, setTime, rows } = site(midnight + minute);
    expect(await take('change')).toBe(true);
    const current = rows();
    for (const stale of [midnight, midnight - 1]) {
      setTime(stale);
      expect(await take('change')).toBe(false);
      expect(rows()).toEqual(current);
    }
    setTime(midnight + minute + 1);
    expect(await take('change')).toBe(true);
    expect(rows()).toMatchObject([{ day_used: 2, minute_used: 2 }]);
  });

  it('keeps a separate budget for each installation and shares it across workers on the same database', async () => {
    const first = site();
    const other = site();
    const secondWorker = createSiteAdmission(
      first.db,
      (error) => Promise.reject(new Error('Unexpected migration', { cause: error })),
      () => midnight,
    );
    const limit = siteLimits.setup.minute;
    expect(await first.burst('setup', limit - 1)).toBe(limit - 1);
    const lastSlot = await Promise.all([first.take('setup'), secondWorker('setup')]);
    expect(lastSlot.filter(Boolean)).toHaveLength(1);
    expect(await other.take('setup')).toBe(true);
    expect(first.rows()).toMatchObject([{ day_used: limit }]);
    expect(other.rows()).toMatchObject([{ day_used: 1 }]);
  });

  it('fits a day of ten demos, including setup, panel refreshes, seat changes and decisions', async () => {
    const { take, burst, setTime } = site();
    expect(await take('setup')).toBe(true);
    for (let run = 0; run < 10; run += 1) {
      setTime(midnight + run * 3 * minute);
      expect(await take('status')).toBe(true);
      expect(await burst('read', 30)).toBe(30);
      expect(await burst('change', 14)).toBe(14);
      expect(await burst('integration', 2)).toBe(2);
    }
  });

  it('reuses the same five rows over successive days', async () => {
    const { take, setTime, rows } = site();
    for (let index = 0; index < 62; index += 1) {
      setTime(midnight + index * day);
      for (const kind of kinds) expect(await take(kind)).toBe(true);
    }
    expect(rows()).toHaveLength(kinds.length);
    for (const row of rows()) expect(row).toMatchObject({ minute_used: 1, day_used: 1 });
  });

  it('propagates a failed migration and a failed retry without granting access', async () => {
    const { db } = site();
    const refused = new Error('migration unavailable');
    const failed = createSiteAdmission(db, () => Promise.reject(refused));
    await expect(failed('setup')).rejects.toBe(refused);
    let migrations = 0;
    const stillMissing = createSiteAdmission(db, () => {
      migrations += 1;
      return Promise.resolve();
    });
    await expect(stillMissing('setup')).rejects.toThrow('no such table');
    expect(migrations).toBe(1);
  });
});
