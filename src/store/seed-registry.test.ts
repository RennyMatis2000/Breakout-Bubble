import { describe, expect, it, vi } from 'vitest';
import type { Logger } from '../log';
import { migrations } from './index';
import { createRequestBudgetTable } from './request-budget';
import {
  createSeedLockTable,
  createSeedObjectTable,
  createSqlSeedRegistry,
  seedLockBusyMessage,
} from './seed-registry';
import type { SqlExecutor, SqlRow, SqlValue } from './sql-store';

interface Call {
  readonly query: string;
  readonly params: readonly SqlValue[];
}

interface Lock {
  holder: string | null;
  leaseUntil: string | null;
}

const objectSelect =
  'SELECT `object_id`, `issue_key` FROM `seed_object` WHERE `kind` = ? AND `seed_key` = ?';
const objectUpsert =
  'INSERT INTO `seed_object` (`kind`, `seed_key`, `object_id`, `issue_key`) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE `object_id` = VALUES(`object_id`), `issue_key` = VALUES(`issue_key`)';
const objectDelete = 'DELETE FROM `seed_object` WHERE `kind` = ? AND `seed_key` = ?';
const lockInsert =
  'INSERT IGNORE INTO `seed_lock` (`name`, `holder`, `lease_until`) VALUES (?, NULL, NULL)';
const lockTake =
  'UPDATE `seed_lock` SET `holder` = ?, `lease_until` = ? WHERE `name` = ? AND (`holder` IS NULL OR `lease_until` IS NULL OR `lease_until` < ?)';
const lockRelease =
  'UPDATE `seed_lock` SET `holder` = NULL, `lease_until` = NULL WHERE `name` = ? AND `holder` = ?';

const str = (value: SqlValue | undefined): string => {
  if (typeof value !== 'string') throw new Error('expected a string param');
  return value;
};

const fakeSql = (): {
  sql: SqlExecutor;
  calls: Call[];
  objects: Map<string, SqlRow>;
  locks: Map<string, Lock>;
  failRelease: { on: boolean };
  missingTables: { failures: number };
} => {
  const calls: Call[] = [];
  const objects = new Map<string, SqlRow>();
  const locks = new Map<string, Lock>();
  const failRelease = { on: false };
  const missingTables = { failures: 0 };
  const sql: SqlExecutor = {
    select: (query, params) => {
      calls.push({ query, params });
      if (query !== objectSelect) throw new Error(`unexpected select ${query}`);
      const row = objects.get(`${str(params[0])}/${str(params[1])}`);
      return Promise.resolve(row === undefined ? [] : [row]);
    },
    modify: (query, params) => {
      calls.push({ query, params });
      if (query === objectUpsert) {
        objects.set(`${str(params[0])}/${str(params[1])}`, {
          object_id: params[2] ?? null,
          issue_key: params[3] ?? null,
        });
        return Promise.resolve(1);
      }
      if (query === objectDelete) {
        return Promise.resolve(objects.delete(`${str(params[0])}/${str(params[1])}`) ? 1 : 0);
      }
      if (query === lockInsert) {
        if (missingTables.failures > 0) {
          missingTables.failures -= 1;
          return Promise.reject(new Error("Table 'seed_lock' doesn't exist"));
        }
        const name = str(params[0]);
        if (locks.has(name)) return Promise.resolve(0);
        locks.set(name, { holder: null, leaseUntil: null });
        return Promise.resolve(1);
      }
      if (query === lockTake) {
        const lock = locks.get(str(params[2]));
        if (lock === undefined) return Promise.resolve(0);
        const free =
          lock.holder === null || lock.leaseUntil === null || lock.leaseUntil < str(params[3]);
        if (!free) return Promise.resolve(0);
        lock.holder = str(params[0]);
        lock.leaseUntil = str(params[1]);
        return Promise.resolve(1);
      }
      if (query === lockRelease) {
        if (failRelease.on) return Promise.reject(new Error('sql down'));
        const lock = locks.get(str(params[0]));
        if (lock === undefined || lock.holder !== str(params[1])) return Promise.resolve(0);
        lock.holder = null;
        lock.leaseUntil = null;
        return Promise.resolve(1);
      }
      throw new Error(`unexpected modify ${query}`);
    },
  };
  return { sql, calls, objects, locks, failRelease, missingTables };
};

const clock = (
  start = '2026-12-06T10:00:00.000Z',
): { now: () => Date; advance: (ms: number) => void } => {
  let at = new Date(start).getTime();
  return { now: () => new Date(at), advance: (ms) => (at += ms) };
};

const tokens = (): (() => string) => {
  let next = 0;
  return () => `token-${String((next += 1))}`;
};

describe('createSqlSeedRegistry objects', () => {
  it('round-trips an issue, a comment and a page by seed key, and keeps the kinds apart', async () => {
    const { sql, calls } = fakeSql();
    const registry = createSqlSeedRegistry(sql);
    await registry.setIssue('main', { id: '10001', key: 'KAN-1' });
    await registry.setIssue('linked', { id: null, key: 'KAN-2' });
    await registry.setComment('main', { id: '20001', parentKey: 'KAN-1' });
    await registry.setPage('main', '30001');
    expect(await registry.getIssue('main')).toEqual({ id: '10001', key: 'KAN-1' });
    expect(await registry.getIssue('linked')).toEqual({ id: null, key: 'KAN-2' });
    expect(await registry.getComment('main')).toEqual({ id: '20001', parentKey: 'KAN-1' });
    expect(await registry.getPage('main')).toBe('30001');
    expect(await registry.getPage('missing')).toBeNull();
    expect(calls[0]).toEqual({ query: objectUpsert, params: ['issue', 'main', '10001', 'KAN-1'] });
    expect(calls[2]).toEqual({
      query: objectUpsert,
      params: ['comment', 'main', '20001', 'KAN-1'],
    });
    expect(calls[3]).toEqual({ query: objectUpsert, params: ['page', 'main', '30001', null] });
    expect(calls[4]).toEqual({ query: objectSelect, params: ['issue', 'main'] });
  });

  it('overwrites a remembered object on a second set', async () => {
    const { sql } = fakeSql();
    const registry = createSqlSeedRegistry(sql);
    await registry.setIssue('main', { id: '10001', key: 'KAN-1' });
    await registry.setIssue('main', { id: '10009', key: 'KAN-9' });
    await registry.setPage('card', '1');
    await registry.setPage('card', '2');
    expect(await registry.getIssue('main')).toEqual({ id: '10009', key: 'KAN-9' });
    expect(await registry.getPage('card')).toBe('2');
  });

  it('deletes each kind by key', async () => {
    const { sql, calls } = fakeSql();
    const registry = createSqlSeedRegistry(sql);
    await registry.setIssue('main', { id: '10001', key: 'KAN-1' });
    await registry.setComment('main', { id: '20001', parentKey: 'KAN-1' });
    await registry.setPage('main', '30001');
    await registry.deleteIssue('main');
    await registry.deleteComment('main');
    await registry.deletePage('main');
    expect(await registry.getIssue('main')).toBeNull();
    expect(await registry.getComment('main')).toBeNull();
    expect(await registry.getPage('main')).toBeNull();
    expect(calls.filter((call) => call.query === objectDelete).map((call) => call.params)).toEqual([
      ['issue', 'main'],
      ['comment', 'main'],
      ['page', 'main'],
    ]);
  });

  it('reads a malformed row as missing', async () => {
    const { sql, objects } = fakeSql();
    const registry = createSqlSeedRegistry(sql);
    objects.set('issue/a', { object_id: 10001, issue_key: 'KAN-1' });
    objects.set('issue/b', { object_id: '10001', issue_key: null });
    objects.set('comment/a', { object_id: '20001', issue_key: null });
    objects.set('comment/b', { object_id: null, issue_key: 'KAN-1' });
    objects.set('page/a', { object_id: null, issue_key: null });
    objects.set('page/b', { issue_key: null });
    expect(await registry.getIssue('a')).toBeNull();
    expect(await registry.getIssue('b')).toBeNull();
    expect(await registry.getComment('a')).toBeNull();
    expect(await registry.getComment('b')).toBeNull();
    expect(await registry.getPage('a')).toBeNull();
    expect(await registry.getPage('b')).toBeNull();
  });
});

describe('createSqlSeedRegistry runExclusive', () => {
  it('takes the lease, runs the operation, then releases the lease under its own token', async () => {
    const { sql, calls, locks } = fakeSql();
    const time = clock();
    const registry = createSqlSeedRegistry(sql, { now: time.now, newLeaseToken: tokens() });
    const seen: (string | null)[] = [];
    const result = await registry.runExclusive(() => {
      seen.push(locks.get('demo-setup')?.holder ?? null);
      return Promise.resolve('seeded');
    });
    expect(result).toBe('seeded');
    expect(seen).toEqual(['token-1']);
    expect(locks.get('demo-setup')).toEqual({ holder: null, leaseUntil: null });
    expect(calls).toEqual([
      { query: lockInsert, params: ['demo-setup'] },
      {
        query: lockTake,
        params: ['token-1', '2026-12-06T10:02:00.000Z', 'demo-setup', '2026-12-06T10:00:00.000Z'],
      },
      { query: lockRelease, params: ['demo-setup', 'token-1'] },
    ]);
  });

  it('runs overlapping calls in one container one after the other', async () => {
    const { sql } = fakeSql();
    const registry = createSqlSeedRegistry(sql, { newLeaseToken: tokens() });
    const order: string[] = [];
    let finishFirst: (() => void) | undefined;
    const first = registry.runExclusive(async () => {
      order.push('first:start');
      await new Promise<void>((resolve) => {
        finishFirst = resolve;
      });
      order.push('first:end');
    });
    const second = registry.runExclusive(() => {
      order.push('second');
      return Promise.resolve();
    });
    await vi.waitFor(() => {
      expect(finishFirst).toBeDefined();
    });
    finishFirst?.();
    await Promise.all([first, second]);
    expect(order).toEqual(['first:start', 'first:end', 'second']);
  });

  it('waits while another container holds the lease and runs once it is released', async () => {
    const { sql, locks } = fakeSql();
    const time = clock();
    locks.set('demo-setup', { holder: 'other', leaseUntil: '2026-12-06T10:02:00.000Z' });
    const sleeps: number[] = [];
    const registry = createSqlSeedRegistry(sql, {
      now: time.now,
      newLeaseToken: tokens(),
      sleep: (ms) => {
        sleeps.push(ms);
        time.advance(ms);
        if (sleeps.length === 3) locks.set('demo-setup', { holder: null, leaseUntil: null });
        return Promise.resolve();
      },
    });
    expect(await registry.runExclusive(() => Promise.resolve(7))).toBe(7);
    expect(sleeps).toEqual([500, 500, 500]);
  });

  it('gives up with a busy error when another container holds an unexpired lease past the wait limit', async () => {
    const { sql, locks } = fakeSql();
    const time = clock();
    locks.set('demo-setup', { holder: 'other', leaseUntil: '2026-12-06T10:02:00.000Z' });
    const operation = vi.fn(() => Promise.resolve());
    const registry = createSqlSeedRegistry(sql, {
      now: time.now,
      newLeaseToken: tokens(),
      sleep: (ms) => {
        time.advance(ms);
        return Promise.resolve();
      },
    });
    await expect(registry.runExclusive(operation)).rejects.toThrow(seedLockBusyMessage);
    expect(operation).not.toHaveBeenCalled();
    expect(locks.get('demo-setup')?.holder).toBe('other');
    expect(time.now().toISOString()).toBe('2026-12-06T10:00:20.000Z');
  });

  it('takes over a lease that expired', async () => {
    const { sql, locks } = fakeSql();
    const time = clock();
    locks.set('demo-setup', { holder: 'crashed', leaseUntil: '2026-12-06T09:59:59.000Z' });
    const registry = createSqlSeedRegistry(sql, { now: time.now, newLeaseToken: tokens() });
    const holders: (string | null)[] = [];
    await registry.runExclusive(() => {
      holders.push(locks.get('demo-setup')?.holder ?? null);
      return Promise.resolve();
    });
    expect(holders).toEqual(['token-1']);
  });

  it('never clears a lease another container took after this run’s lease expired', async () => {
    const { sql, locks } = fakeSql();
    const registry = createSqlSeedRegistry(sql, { newLeaseToken: tokens() });
    await registry.runExclusive(() => {
      locks.set('demo-setup', { holder: 'newer', leaseUntil: '2099-01-01T00:00:00.000Z' });
      return Promise.resolve();
    });
    expect(locks.get('demo-setup')).toEqual({
      holder: 'newer',
      leaseUntil: '2099-01-01T00:00:00.000Z',
    });
  });

  it('releases the lease after a throwing operation and rethrows its error', async () => {
    const { sql, locks } = fakeSql();
    const registry = createSqlSeedRegistry(sql, { newLeaseToken: tokens() });
    await expect(
      registry.runExclusive(() => Promise.reject(new Error('jira down'))),
    ).rejects.toThrow('jira down');
    expect(locks.get('demo-setup')).toEqual({ holder: null, leaseUntil: null });
    expect(await registry.runExclusive(() => Promise.resolve('again'))).toBe('again');
  });

  it('keeps the operation’s result and error when the release fails, and logs the failure', async () => {
    const { sql, failRelease, locks } = fakeSql();
    failRelease.on = true;
    const warn = vi.fn();
    const logger: Logger = { info: vi.fn(), warn, error: vi.fn() };
    const registry = createSqlSeedRegistry(sql, { newLeaseToken: tokens(), logger });
    expect(await registry.runExclusive(() => Promise.resolve('kept'))).toBe('kept');
    expect(locks.get('demo-setup')?.holder).toBe('token-1');
    locks.set('demo-setup', { holder: null, leaseUntil: null });
    await expect(registry.runExclusive(() => Promise.reject(new Error('own')))).rejects.toThrow(
      'own',
    );
    expect(warn).toHaveBeenCalledWith('seed.lock.release_failed', {
      errorCode: 'release-failed',
    });
  });
});

describe('createSqlSeedRegistry schema step', () => {
  it('runs no schema step when the lock statement succeeds', async () => {
    const { sql } = fakeSql();
    const ensureSchema = vi.fn(() => Promise.resolve());
    const registry = createSqlSeedRegistry(sql, { ensureSchema, newLeaseToken: tokens() });
    await registry.setPage('a', '1');
    expect(await registry.runExclusive(() => registry.getPage('a'))).toBe('1');
    expect(ensureSchema).not.toHaveBeenCalled();
  });

  it('runs the schema step once when the first lock statement throws, retries it and proceeds', async () => {
    const { sql, calls, missingTables, locks } = fakeSql();
    missingTables.failures = 1;
    const ensureSchema = vi.fn(() => Promise.resolve());
    const registry = createSqlSeedRegistry(sql, { ensureSchema, newLeaseToken: tokens() });
    expect(await registry.runExclusive(() => Promise.resolve('seeded'))).toBe('seeded');
    expect(ensureSchema).toHaveBeenCalledTimes(1);
    expect(calls.map((call) => call.query)).toEqual([
      lockInsert,
      lockInsert,
      lockTake,
      lockRelease,
    ]);
    expect(locks.get('demo-setup')).toEqual({ holder: null, leaseUntil: null });
  });

  it('lets the error through and never runs the operation when the retried lock statement throws again', async () => {
    const { sql, missingTables } = fakeSql();
    missingTables.failures = 2;
    const ensureSchema = vi.fn(() => Promise.resolve());
    const operation = vi.fn(() => Promise.resolve());
    const registry = createSqlSeedRegistry(sql, { ensureSchema, newLeaseToken: tokens() });
    await expect(registry.runExclusive(operation)).rejects.toThrow(
      "Table 'seed_lock' doesn't exist",
    );
    expect(ensureSchema).toHaveBeenCalledTimes(1);
    expect(operation).not.toHaveBeenCalled();
  });

  it('decides on each run for itself, keeping nothing between runs', async () => {
    const { sql, missingTables } = fakeSql();
    const ensureSchema = vi.fn(() => Promise.resolve());
    const registry = createSqlSeedRegistry(sql, { ensureSchema, newLeaseToken: tokens() });
    missingTables.failures = 1;
    await registry.runExclusive(() => Promise.resolve());
    missingTables.failures = 1;
    await registry.runExclusive(() => Promise.resolve());
    expect(ensureSchema).toHaveBeenCalledTimes(2);
  });
});

describe('seed registry migrations', () => {
  it('appends the two seed tables after the 13 collab tables, under new names', () => {
    expect(migrations).toHaveLength(16);
    expect(migrations[0]?.name).toBe('v001-01-create-collab');
    expect(migrations[12]?.name).toBe('v001-13-create-site_usage');
    expect(migrations.slice(13)).toEqual([
      { name: 'v002-01-create-seed_object', statement: createSeedObjectTable },
      { name: 'v002-02-create-seed_lock', statement: createSeedLockTable },
      { name: 'v003-01-create-request_budget', statement: createRequestBudgetTable },
    ]);
    expect(createSeedObjectTable).toBe(
      'CREATE TABLE IF NOT EXISTS `seed_object` (\n  `kind` VARCHAR(16) NOT NULL,\n  `seed_key` VARCHAR(255) NOT NULL,\n  `object_id` VARCHAR(255) NULL,\n  `issue_key` VARCHAR(255) NULL,\n  PRIMARY KEY (`kind`, `seed_key`)\n)',
    );
    expect(createSeedLockTable).toBe(
      'CREATE TABLE IF NOT EXISTS `seed_lock` (\n  `name` VARCHAR(64) NOT NULL,\n  `holder` VARCHAR(255) NULL,\n  `lease_until` VARCHAR(32) NULL,\n  PRIMARY KEY (`name`)\n)',
    );
  });
});
