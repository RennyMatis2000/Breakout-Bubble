import type {
  Collab,
  CollabId,
  CollabState,
  Decision,
  LogEntry,
  NewLogEntry,
  SiteUsage,
  UtcDay,
} from '../domain';
import { uniqueKeys } from '../engine';
import type {
  CollabFilter,
  CollabStore,
  GuardFor,
  Patch,
  TableName,
  Tables,
  UpdatableTable,
  Where,
} from '../engine';

type Row = Record<string, unknown>;

const asRows = (rows: readonly object[]): Row[] => rows as Row[];
const asRow = (row: object): Row => row as Row;

const operators = ['in', 'ne', 'lt', 'gte'] as const;

const isOperator = (
  value: unknown,
): value is Partial<Record<(typeof operators)[number], unknown>> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.keys(value).length === 1 &&
  operators.some((op) => op in value);

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const holds = (actual: unknown, condition: unknown): boolean => {
  if (!isOperator(condition)) return same(actual, condition);
  if ('in' in condition) return (condition.in as readonly unknown[]).some((v) => same(actual, v));
  if ('ne' in condition) return !same(actual, condition.ne);
  const bound = condition.lt ?? condition.gte;
  if (actual === null || actual === undefined) return false;
  if (typeof actual !== typeof bound) return false;
  return 'lt' in condition
    ? (actual as number) < (bound as number)
    : (actual as number) >= (bound as number);
};

const matchesWhere = (row: Row, where: Row): boolean =>
  Object.entries(where).every(([key, condition]) => holds(row[key], condition));

/** The store as rows in memory, with the same unique keys and conditional statements as Forge SQL. */
export class InMemoryStore implements CollabStore {
  private readonly tables: { [T in TableName]: Tables[T][] } = {
    collab: [],
    seat: [],
    evidence: [],
    brief_item: [],
    turn: [],
    position: [],
    review: [],
    gap: [],
    ask: [],
    hold: [],
    decision: [],
    site_usage: [],
  };
  private readonly logEntries: LogEntry[] = [];
  private nextLogId = 1;

  load(collabId: CollabId): Promise<CollabState | null> {
    const collab = this.tables.collab.find((row) => row.id === collabId);
    if (collab === undefined) return Promise.resolve(null);
    const of = <T extends Exclude<TableName, 'collab' | 'site_usage'>>(table: T): Tables[T][] =>
      structuredClone(this.tables[table].filter((row) => row.collabId === collabId));
    return Promise.resolve({
      collab: structuredClone(collab),
      seats: of('seat'),
      evidence: of('evidence'),
      briefItems: of('brief_item'),
      turns: of('turn'),
      positions: of('position'),
      reviews: of('review'),
      gaps: of('gap'),
      asks: of('ask'),
      holds: of('hold'),
      decisions: of('decision'),
      log: structuredClone(
        this.logEntries
          .filter((entry) => entry.collabId === collabId)
          .sort((a, b) => (a.at === b.at ? a.id - b.id : a.at < b.at ? -1 : 1)),
      ),
    });
  }

  findCollabs(filter: CollabFilter): Promise<readonly Collab[]> {
    const found = this.tables.collab.filter((collab) => {
      if ('workItemKey' in filter) return collab.workItemKey === filter.workItemKey;
      if ('activeKey' in filter) return collab.activeKey === filter.activeKey;
      if ('decisionOwner' in filter) {
        return this.tables.decision.some(
          (decision) =>
            decision.collabId === collab.id &&
            'accountId' in decision.owner &&
            decision.owner.accountId === filter.decisionOwner,
        );
      }
      return this.tables.seat.some(
        (seat) => seat.collabId === collab.id && seat.accountId === filter.participant,
      );
    });
    return Promise.resolve(structuredClone(found));
  }

  readUsage(day: UtcDay): Promise<SiteUsage | null> {
    const usage = this.tables.site_usage.find((row) => row.day === day);
    return Promise.resolve(usage === undefined ? null : structuredClone(usage));
  }

  insert<T extends TableName>(table: T, rows: readonly Tables[T][]): Promise<number> {
    const target = asRows(this.tables[table]);
    const keys = uniqueKeys[table] as readonly (readonly string[])[];
    let inserted = 0;
    for (const row of asRows(rows)) {
      const clash = keys.some(
        (key) =>
          key.every((column) => row[column] !== null && row[column] !== undefined) &&
          target.some((existing) => key.every((column) => same(existing[column], row[column]))),
      );
      if (!clash) {
        target.push(structuredClone(row));
        inserted += 1;
      }
    }
    return Promise.resolve(inserted);
  }

  insertDecisionsWhileReviewing(collabId: CollabId, rows: readonly Decision[]): Promise<number> {
    const collab = this.tables.collab.find((row) => row.id === collabId);
    if (collab?.phase !== 'reviewing') return Promise.resolve(0);
    return this.insert('decision', rows);
  }

  update<T extends UpdatableTable>(
    table: T,
    guard: GuardFor<T>,
    patch: Patch<Tables[T]>,
  ): Promise<number> {
    const target = asRows(this.tables[table]);
    const { or, noOpenDecision, ...columns } = asRow(guard) as Row & {
      or?: readonly Row[];
      noOpenDecision?: true;
    };
    let changed = 0;
    target.forEach((row, index) => {
      if (!matchesWhere(row, columns)) return;
      if (or !== undefined && !or.some((alternative) => matchesWhere(row, alternative))) return;
      if (
        noOpenDecision === true &&
        this.tables.decision.some(
          (decision) => decision.collabId === row['id'] && decision.status !== 'decided',
        )
      ) {
        return;
      }
      const next: Row = { ...row };
      for (const [column, value] of Object.entries(asRow(patch))) {
        const current = next[column];
        next[column] =
          typeof value === 'object' &&
          value !== null &&
          'add' in value &&
          typeof current === 'number'
            ? current + (value as { add: number }).add
            : structuredClone(value);
      }
      target[index] = next;
      changed += 1;
    });
    return Promise.resolve(changed);
  }

  appendLog(entry: NewLogEntry): Promise<boolean> {
    if (
      this.logEntries.some(
        (row) => row.collabId === entry.collabId && row.effectKey === entry.effectKey,
      )
    ) {
      return Promise.resolve(false);
    }
    this.logEntries.push({ ...structuredClone(entry), id: this.nextLogId });
    this.nextLogId += 1;
    return Promise.resolve(true);
  }

  /** Expires every running turn's lease, as if its consumer had stalled past it. */
  expireLeases(): number {
    let expired = 0;
    this.tables.turn = this.tables.turn.map((turn) => {
      if (turn.status !== 'running') return turn;
      expired += 1;
      return { ...turn, leaseUntil: new Date(0).toISOString() };
    });
    return expired;
  }

  /** The rows of one table, for assertions. */
  rows<T extends TableName>(table: T, where: Where<Tables[T]> = {}): Tables[T][] {
    return structuredClone(
      this.tables[table].filter((row) => matchesWhere(asRow(row), asRow(where))),
    );
  }
}
