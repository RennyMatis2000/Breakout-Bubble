import { Queue } from '@forge/events';
import { migrationRunner } from '@forge/sql';

/** The queue whose consumer runs the migrations. */
export const migrationQueue = 'migrations';

/** One idempotent DDL statement, run once by name. */
export interface Migration {
  readonly name: string;
  readonly statement: string;
}

/** The schema, in order; the store PR adds the collab tables. */
export const migrations: readonly Migration[] = [];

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
