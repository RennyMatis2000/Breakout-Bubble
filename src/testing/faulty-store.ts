import type {
  Collab,
  CollabId,
  CollabState,
  Decision,
  NewLogEntry,
  Position,
  Review,
  Route,
  Seat,
  SiteUsage,
  UtcDay,
} from '../domain';
import type {
  CollabFilter,
  CollabStore,
  GuardFor,
  MemoryOwner,
  Patch,
  TableName,
  Tables,
  TokenCount,
  UpdatableTable,
} from '../engine/ports';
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

/** One statement as a crash plan sees it: the store method, its table when it has one, and its arguments. */
export interface StatementInfo {
  readonly method: keyof CollabStore;
  readonly table: TableName | null;
  readonly args: readonly unknown[];
}

/** Crash at one statement, by its number or by the first statement a test picks: before it runs, or after it has run. */
export type CrashPlan =
  | { readonly statement: number; readonly when: 'before' | 'after' }
  | { readonly match: (statement: StatementInfo) => boolean; readonly when: 'before' | 'after' };

/**
 * Wraps the in-memory store and numbers every statement as it starts, reads included, so a test can
 * crash between any two statements and check that a redelivery converges. A crash fires once, at
 * the statement with its number or the first statement its `match` picks, even when statements
 * overlap.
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

  private async run<R>(info: StatementInfo, statement: () => Promise<R>): Promise<R> {
    this.count += 1;
    const number = this.count;
    const picked = this.picks(number, info);
    if (picked && this.takeCrash('before')) throw new InjectedCrash(number);
    const result = await statement();
    if (picked && this.takeCrash('after')) throw new InjectedCrash(number);
    return result;
  }

  private picks(statement: number, info: StatementInfo): boolean {
    const { plan } = this;
    if (plan === null) return false;
    return 'statement' in plan ? plan.statement === statement : plan.match(info);
  }

  private takeCrash(when: CrashPlan['when']): boolean {
    if (this.plan?.when !== when) return false;
    this.plan = null;
    return true;
  }

  load(collabId: CollabId): Promise<CollabState | null> {
    return this.run({ method: 'load', table: null, args: [collabId] }, () =>
      this.inner.load(collabId),
    );
  }

  findCollabs(filter: CollabFilter): Promise<readonly Collab[]> {
    return this.run({ method: 'findCollabs', table: 'collab', args: [filter] }, () =>
      this.inner.findCollabs(filter),
    );
  }

  findSeats(collabIds: readonly CollabId[]): Promise<readonly Seat[]> {
    return this.run({ method: 'findSeats', table: 'seat', args: [collabIds] }, () =>
      this.inner.findSeats(collabIds),
    );
  }

  readUsage(day: UtcDay): Promise<SiteUsage | null> {
    return this.run({ method: 'readUsage', table: 'site_usage', args: [day] }, () =>
      this.inner.readUsage(day),
    );
  }

  recentDecisions(owner: MemoryOwner): Promise<readonly Decision[]> {
    return this.run({ method: 'recentDecisions', table: 'decision', args: [owner] }, () =>
      this.inner.recentDecisions(owner),
    );
  }

  insert<T extends Exclude<TableName, 'position' | 'review'>>(
    table: T,
    rows: readonly Tables[T][],
  ): Promise<number> {
    return this.run({ method: 'insert', table, args: [rows] }, () =>
      this.inner.insert(table, rows),
    );
  }

  insertPositionWhileLeased(row: Position, leaseToken: string): Promise<number> {
    return this.run(
      { method: 'insertPositionWhileLeased', table: 'position', args: [row, leaseToken] },
      () => this.inner.insertPositionWhileLeased(row, leaseToken),
    );
  }

  insertExternalPosition(row: Position): Promise<number> {
    return this.run({ method: 'insertExternalPosition', table: 'position', args: [row] }, () =>
      this.inner.insertExternalPosition(row),
    );
  }

  insertReviewWhileLeased(row: Review, leaseToken: string): Promise<number> {
    return this.run(
      { method: 'insertReviewWhileLeased', table: 'review', args: [row, leaseToken] },
      () => this.inner.insertReviewWhileLeased(row, leaseToken),
    );
  }

  insertDecisionsWhileReviewing(collabId: CollabId, rows: readonly Decision[]): Promise<number> {
    return this.run(
      { method: 'insertDecisionsWhileReviewing', table: 'decision', args: [collabId, rows] },
      () => this.inner.insertDecisionsWhileReviewing(collabId, rows),
    );
  }

  update<T extends UpdatableTable>(
    table: T,
    guard: GuardFor<T>,
    patch: Patch<Tables[T]>,
  ): Promise<number> {
    return this.run({ method: 'update', table, args: [guard, patch] }, () =>
      this.inner.update(table, guard, patch),
    );
  }

  appendLog(entry: NewLogEntry): Promise<boolean> {
    return this.run({ method: 'appendLog', table: null, args: [entry] }, () =>
      this.inner.appendLog(entry),
    );
  }

  addUsage(day: UtcDay, route: Route, tokens: TokenCount): Promise<number> {
    return this.run({ method: 'addUsage', table: 'site_usage', args: [day, route, tokens] }, () =>
      this.inner.addUsage(day, route, tokens),
    );
  }
}
