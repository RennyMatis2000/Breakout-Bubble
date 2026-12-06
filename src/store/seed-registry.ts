import { randomUUID } from 'node:crypto';
import type { Logger } from '../log';
import { quote } from './schema';
import type { SqlExecutor, SqlRow, SqlValue } from './sql-store';

/** The table of remembered seeded objects: one row per kind and seed key. */
export const seedObjectTable = 'seed_object';

/** The table of cross-container leases: one row per lock name. */
export const seedLockTable = 'seed_lock';

/** The lock row the demo setup leases. */
export const seedLockName = 'demo-setup';

/** The idempotent DDL of `seed_object`; kept out of the collab data model's `tables`. */
export const createSeedObjectTable = `CREATE TABLE IF NOT EXISTS ${quote(seedObjectTable)} (
  ${quote('kind')} VARCHAR(16) NOT NULL,
  ${quote('seed_key')} VARCHAR(255) NOT NULL,
  ${quote('object_id')} VARCHAR(255) NULL,
  ${quote('issue_key')} VARCHAR(255) NULL,
  PRIMARY KEY (${quote('kind')}, ${quote('seed_key')})
)`;

/** The idempotent DDL of `seed_lock`; `lease_until` is an ISO-8601 UTC string, as `turn.lease_until` is. */
export const createSeedLockTable = `CREATE TABLE IF NOT EXISTS ${quote(seedLockTable)} (
  ${quote('name')} VARCHAR(64) NOT NULL,
  ${quote('holder')} VARCHAR(255) NULL,
  ${quote('lease_until')} VARCHAR(32) NULL,
  PRIMARY KEY (${quote('name')})
)`;

/** A remembered Jira issue, shaped as `SeedRegistry` in `src/seed` expects. */
export interface SqlSeededIssueRef {
  readonly id: string | null;
  readonly key: string;
}

/** A remembered Jira comment, shaped as `SeedRegistry` in `src/seed` expects. */
export interface SqlSeededCommentRef {
  readonly id: string;
  readonly parentKey: string;
}

/** The seed registry on Forge SQL; it matches `SeedRegistry` in `src/seed` structurally. */
export interface SqlSeedRegistry {
  readonly runExclusive: <T>(operation: () => Promise<T>) => Promise<T>;
  readonly getIssue: (seedKey: string) => Promise<SqlSeededIssueRef | null>;
  readonly setIssue: (seedKey: string, ref: SqlSeededIssueRef) => Promise<void>;
  readonly deleteIssue: (seedKey: string) => Promise<void>;
  readonly getComment: (seedKey: string) => Promise<SqlSeededCommentRef | null>;
  readonly setComment: (seedKey: string, ref: SqlSeededCommentRef) => Promise<void>;
  readonly deleteComment: (seedKey: string) => Promise<void>;
  readonly getPage: (seedKey: string) => Promise<string | null>;
  readonly setPage: (seedKey: string, pageId: string) => Promise<void>;
  readonly deletePage: (seedKey: string) => Promise<void>;
}

/** What the SQL seed registry takes besides the executor; every field has a default. */
export interface SqlSeedRegistryOptions {
  /** Runs only when a `runExclusive` call's first lock statement throws, after which that statement is tried once more; no schema state is kept between calls. */
  readonly ensureSchema?: () => Promise<unknown>;
  readonly now?: () => Date;
  readonly newLeaseToken?: () => string;
  readonly sleep?: (ms: number) => Promise<void>;
  /** How long a run may hold the lease before another container may take it over. */
  readonly leaseMs?: number;
  /** How long a run waits for another container's unexpired lease before it gives up. */
  readonly waitLimitMs?: number;
  readonly pollMs?: number;
  readonly logger?: Logger;
}

/** The message of the error a run throws when another demo setup holds the lease past the wait limit. */
export const seedLockBusyMessage =
  'A demo setup is already running on this site. Try again when it finishes.';

type SeedKind = 'issue' | 'comment' | 'page';

interface SeedObjectRow {
  readonly objectId: string | null;
  readonly issueKey: string | null;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const nullableString = (value: unknown): string | null | undefined =>
  value === null ? null : typeof value === 'string' ? value : undefined;

/** Builds the seed registry on one SQL executor. */
export const createSqlSeedRegistry = (
  sql: SqlExecutor,
  options: SqlSeedRegistryOptions = {},
): SqlSeedRegistry => {
  const now = options.now ?? ((): Date => new Date());
  const newLeaseToken = options.newLeaseToken ?? randomUUID;
  const sleep = options.sleep ?? defaultSleep;
  const leaseMs = options.leaseMs ?? 120_000;
  const waitLimitMs = options.waitLimitMs ?? 20_000;
  const pollMs = options.pollMs ?? 500;
  const ensureSchema = options.ensureSchema;
  let tail: Promise<void> = Promise.resolve();

  const select = (query: string, params: readonly SqlValue[]): Promise<readonly SqlRow[]> =>
    sql.select(query, params);

  const modify = (query: string, params: readonly SqlValue[]): Promise<number> =>
    sql.modify(query, params);

  const insertLockRow = async (): Promise<void> => {
    const insert = (): Promise<number> =>
      modify(
        `INSERT IGNORE INTO ${quote(seedLockTable)} (${quote('name')}, ${quote('holder')}, ${quote('lease_until')}) VALUES (?, NULL, NULL)`,
        [seedLockName],
      );
    try {
      await insert();
    } catch (error) {
      if (ensureSchema === undefined) throw error;
      await ensureSchema();
      await insert();
    }
  };

  const readRow = async (kind: SeedKind, seedKey: string): Promise<SeedObjectRow | null> => {
    const rows = await select(
      `SELECT ${quote('object_id')}, ${quote('issue_key')} FROM ${quote(seedObjectTable)} WHERE ${quote('kind')} = ? AND ${quote('seed_key')} = ?`,
      [kind, seedKey],
    );
    const row = rows[0];
    if (row === undefined) return null;
    const objectId = nullableString(row['object_id']);
    const issueKey = nullableString(row['issue_key']);
    if (objectId === undefined || issueKey === undefined) return null;
    return { objectId, issueKey };
  };

  const writeRow = async (
    kind: SeedKind,
    seedKey: string,
    objectId: string | null,
    issueKey: string | null,
  ): Promise<void> => {
    await modify(
      `INSERT INTO ${quote(seedObjectTable)} (${quote('kind')}, ${quote('seed_key')}, ${quote('object_id')}, ${quote('issue_key')}) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE ${quote('object_id')} = VALUES(${quote('object_id')}), ${quote('issue_key')} = VALUES(${quote('issue_key')})`,
      [kind, seedKey, objectId, issueKey],
    );
  };

  const deleteRow = async (kind: SeedKind, seedKey: string): Promise<void> => {
    await modify(
      `DELETE FROM ${quote(seedObjectTable)} WHERE ${quote('kind')} = ? AND ${quote('seed_key')} = ?`,
      [kind, seedKey],
    );
  };

  const acquire = async (): Promise<string> => {
    const token = newLeaseToken();
    const deadline = now().getTime() + waitLimitMs;
    await insertLockRow();
    for (;;) {
      const at = now();
      const taken = await modify(
        `UPDATE ${quote(seedLockTable)} SET ${quote('holder')} = ?, ${quote('lease_until')} = ? WHERE ${quote('name')} = ? AND (${quote('holder')} IS NULL OR ${quote('lease_until')} IS NULL OR ${quote('lease_until')} < ?)`,
        [token, new Date(at.getTime() + leaseMs).toISOString(), seedLockName, at.toISOString()],
      );
      if (taken === 1) return token;
      if (at.getTime() >= deadline) throw new Error(seedLockBusyMessage);
      await sleep(pollMs);
    }
  };

  const release = async (token: string): Promise<void> => {
    try {
      await modify(
        `UPDATE ${quote(seedLockTable)} SET ${quote('holder')} = NULL, ${quote('lease_until')} = NULL WHERE ${quote('name')} = ? AND ${quote('holder')} = ?`,
        [seedLockName, token],
      );
    } catch {
      options.logger?.warn('seed.lock.release_failed', { errorCode: 'release-failed' });
    }
  };

  const runExclusive = async <T>(operation: () => Promise<T>): Promise<T> => {
    const previous = tail;
    let done: (() => void) | undefined;
    tail = new Promise<void>((resolve) => {
      done = resolve;
    });
    await previous;
    try {
      const token = await acquire();
      try {
        return await operation();
      } finally {
        await release(token);
      }
    } finally {
      done?.();
    }
  };

  return {
    runExclusive,
    getIssue: async (seedKey) => {
      const row = await readRow('issue', seedKey);
      if (row === null || row.issueKey === null || row.issueKey === '') return null;
      return { id: row.objectId, key: row.issueKey };
    },
    setIssue: (seedKey, ref) => writeRow('issue', seedKey, ref.id, ref.key),
    deleteIssue: (seedKey) => deleteRow('issue', seedKey),
    getComment: async (seedKey) => {
      const row = await readRow('comment', seedKey);
      if (row === null || row.objectId === null || row.objectId === '') return null;
      if (row.issueKey === null || row.issueKey === '') return null;
      return { id: row.objectId, parentKey: row.issueKey };
    },
    setComment: (seedKey, ref) => writeRow('comment', seedKey, ref.id, ref.parentKey),
    deleteComment: (seedKey) => deleteRow('comment', seedKey),
    getPage: async (seedKey) => {
      const row = await readRow('page', seedKey);
      if (row === null || row.objectId === null || row.objectId === '') return null;
      return row.objectId;
    },
    setPage: (seedKey, pageId) => writeRow('page', seedKey, pageId, null),
    deletePage: (seedKey) => deleteRow('page', seedKey),
  };
};
