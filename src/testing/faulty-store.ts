import type {
  Collab,
  CollabId,
  CollabState,
  Decision,
  NewLogEntry,
  SiteUsage,
  UtcDay,
} from '../domain';
import type {
  CollabFilter,
  CollabStore,
  GuardFor,
  Patch,
  TableName,
  Tables,
  UpdatableTable,
} from '../engine';
import type { InMemoryStore } from './memory-store';

/** The crash a fault-injecting fake throws, standing in for a function dying mid-command. */
export class InjectedCrash extends Error {
  readonly statement: number;

  constructor(statement: number) {
    super(`injected crash at statement ${statement}`);
    this.name = 'InjectedCrash';
    this.statement = statement;
  }
}

/** Crash at one statement: before it runs, or after it has run. */
export interface CrashPlan {
  readonly statement: number;
  readonly when: 'before' | 'after';
}

/**
 * Wraps the in-memory store and counts every statement, reads included, so a test can crash
 * between any two statements and check that a redelivery converges. A crash fires once.
 */
export class FaultyStore implements CollabStore {
  readonly inner: InMemoryStore;
  private count = 0;
  private plan: CrashPlan | null = null;

  constructor(inner: InMemoryStore) {
    this.inner = inner;
  }

  /** Arms one crash; statement numbers count from 1 after the last reset. */
  crashAt(plan: CrashPlan): void {
    this.plan = plan;
  }

  /** Statements run since the last reset. */
  get statements(): number {
    return this.count;
  }

  resetCount(): void {
    this.count = 0;
  }

  expireLeases(): number {
    return this.inner.expireLeases();
  }

  private async run<R>(statement: () => Promise<R>): Promise<R> {
    this.count += 1;
    const plan = this.plan;
    if (plan !== null && plan.statement === this.count && plan.when === 'before') {
      this.plan = null;
      throw new InjectedCrash(this.count);
    }
    const result = await statement();
    if (plan !== null && plan.statement === this.count && plan.when === 'after') {
      this.plan = null;
      throw new InjectedCrash(this.count);
    }
    return result;
  }

  load(collabId: CollabId): Promise<CollabState | null> {
    return this.run(() => this.inner.load(collabId));
  }

  findCollabs(filter: CollabFilter): Promise<readonly Collab[]> {
    return this.run(() => this.inner.findCollabs(filter));
  }

  readUsage(day: UtcDay): Promise<SiteUsage | null> {
    return this.run(() => this.inner.readUsage(day));
  }

  insert<T extends TableName>(table: T, rows: readonly Tables[T][]): Promise<number> {
    return this.run(() => this.inner.insert(table, rows));
  }

  insertDecisionsWhileReviewing(collabId: CollabId, rows: readonly Decision[]): Promise<number> {
    return this.run(() => this.inner.insertDecisionsWhileReviewing(collabId, rows));
  }

  update<T extends UpdatableTable>(
    table: T,
    guard: GuardFor<T>,
    patch: Patch<Tables[T]>,
  ): Promise<number> {
    return this.run(() => this.inner.update(table, guard, patch));
  }

  appendLog(entry: NewLogEntry): Promise<boolean> {
    return this.run(() => this.inner.appendLog(entry));
  }
}
