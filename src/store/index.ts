import { Queue } from '@forge/events';
import { migrationRunner, sql } from '@forge/sql';
import { forgeSql, isRefusedForLimits } from './forge';
import { retryRefused } from './retry';
import { createRequestBudgetTable, createSiteAdmission } from './request-budget';
import { createTable, tables } from './schema';
import { createSeedLockTable, createSeedObjectTable, createSqlSeedRegistry } from './seed-registry';
import type { SqlSeedRegistry, SqlSeedRegistryOptions } from './seed-registry';
import { SqlCollabStore } from './sql-store';

export { appendLogStatement, readLogStatement } from './log';
export type { LogStatement } from './log';
export { memoryStatement } from './memory';
export type { MemoryOwner, MemoryStatement } from './memory';
export { createSqlSeedRegistry, seedLockBusyMessage } from './seed-registry';
export type {
  SqlSeedRegistry,
  SqlSeedRegistryOptions,
  SqlSeededCommentRef,
  SqlSeededIssueRef,
} from './seed-registry';
export { SqlCollabStore } from './sql-store';
export type { SqlExecutor, SqlRow, SqlValue, Statement } from './sql-store';
export { createRequestGuards } from './request-guards';

/** The queue whose consumer runs the migrations. */
export const migrationQueue = 'migrations';

/** One idempotent DDL statement, run once by name. */
export interface Migration {
  readonly name: string;
  readonly statement: string;
}

/** The schema, in order: one `CREATE TABLE IF NOT EXISTS` per table of architecture.md's data model, then the seed registry's two tables, each safe to run twice, since the runner takes no lock (0002). */
export const migrations: readonly Migration[] = [
  ...Object.values(tables).map((spec, at) => ({
    name: `v001-${String(at + 1).padStart(2, '0')}-create-${spec.name}`,
    statement: createTable(spec),
  })),
  { name: 'v002-01-create-seed_object', statement: createSeedObjectTable },
  { name: 'v002-02-create-seed_lock', statement: createSeedLockTable },
  { name: 'v003-01-create-request_budget', statement: createRequestBudgetTable },
];

const runner = migrations.reduce(
  (queued, migration) => queued.enqueue(migration.name, migration.statement),
  migrationRunner,
);

/** Runs every pending migration; a run with nothing pending changes nothing. A failure throws, so the queue redelivers. */
export const runMigrations = (): Promise<readonly string[]> => runner.run();

/** Pushes one migration event; the install and upgrade trigger and the hourly trigger both call it. */
export const requestMigration = async (reason: 'lifecycle' | 'hourly'): Promise<void> => {
  await new Queue({ key: migrationQueue }).push({ body: { reason } });
};

const limitedSql = retryRefused(forgeSql, {
  isRefused: isRefusedForLimits,
  delaysMs: [250, 1000, 3000],
  sleep: (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    }),
});

/** The collab store on the app's Forge SQL database. A statement refused for the install's limits is repeated after 0.25, 1 and 3 s. */
export const createForgeStore = (): SqlCollabStore => new SqlCollabStore(limitedSql);

/** A new install or minor upgrade can receive requests before the first scheduled migration. */
export const admitSiteRequest = createSiteAdmission(limitedSql, (error) => {
  if (isRefusedForLimits(error)) throw error;
  return sql.executeDDL(createRequestBudgetTable);
});

/** The seed registry on the app's Forge SQL database. Each `runExclusive` call whose first lock statement throws runs the pending migrations once and retries that statement, since a fresh deploy may not have run them yet; a call whose tables exist sends no DDL, and nothing is remembered across calls, since one warm process can serve several installations, each with its own database. */
export const createForgeSeedRegistry = (
  options: Omit<SqlSeedRegistryOptions, 'ensureSchema'> = {},
): SqlSeedRegistry =>
  createSqlSeedRegistry(limitedSql, { ...options, ensureSchema: runMigrations });
