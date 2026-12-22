import { answerTurnIdOf, evidenceLimits } from '../domain';
import type {
  Collab,
  CollabId,
  CollabState,
  Decision,
  LogEntry,
  NewLogEntry,
  Position,
  Review,
  Route,
  Seat,
  SiteUsage,
  UtcDay,
} from '../domain';
import { uniqueKeys } from '../engine/ports';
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
  Where,
} from '../engine/ports';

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

/** What Forge SQL raises when a statement would repeat a unique key: code `SQL_EXECUTION_ERROR` and MySQL's duplicate-entry message. */
export class DuplicateKeyError extends Error {
  readonly code = 'SQL_EXECUTION_ERROR';

  constructor(table: TableName, key: readonly string[], values: readonly unknown[]) {
    super(`Duplicate entry '${values.map(String).join('-')}' for key '${table}.${key.join('_')}'`);
    this.name = 'DuplicateKeyError';
  }
}

const duplicateIn = (table: TableName, rows: readonly Row[]): DuplicateKeyError | null => {
  for (const key of uniqueKeys[table] as readonly (readonly string[])[]) {
    const seen = new Set<string>();
    for (const row of rows) {
      const values = key.map((column) => row[column]);
      if (values.some((value) => value === null || value === undefined)) continue;
      const id = JSON.stringify(values);
      if (seen.has(id)) return new DuplicateKeyError(table, key, values);
      seen.add(id);
    }
  }
  return null;
};

const refuseLog = (verb: string): Promise<never> =>
  Promise.reject(new Error(`log_entry is append-only: no ${verb}`));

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

  findSeats(collabIds: readonly CollabId[]): Promise<readonly Seat[]> {
    return Promise.resolve(
      structuredClone(this.tables.seat.filter((seat) => collabIds.includes(seat.collabId))),
    );
  }

  findCollabs(filter: CollabFilter): Promise<readonly Collab[]> {
    const workItemKey = 'workItemKey' in filter ? filter.workItemKey : undefined;
    const phases = 'phases' in filter ? filter.phases : undefined;
    const viewerSeats = new Set(
      'viewer' in filter
        ? this.tables.seat
            .filter((seat) => seat.accountId === filter.viewer)
            .map((seat) => seat.collabId)
        : [],
    );
    const found = this.tables.collab
      .filter((collab) => {
        if (workItemKey !== undefined && collab.workItemKey !== workItemKey) return false;
        if (phases !== undefined && !phases.includes(collab.phase)) return false;
        if ('activeKey' in filter) return collab.activeKey === filter.activeKey;
        if ('decisionOwner' in filter || 'viewer' in filter) {
          if (viewerSeats.has(collab.id)) return true;
          const accountId = 'viewer' in filter ? filter.viewer : filter.decisionOwner;
          return this.tables.decision.some(
            (decision) =>
              decision.collabId === collab.id &&
              'accountId' in decision.owner &&
              decision.owner.accountId === accountId,
          );
        }
        if ('participant' in filter) {
          return this.tables.seat.some(
            (seat) => seat.collabId === collab.id && seat.accountId === filter.participant,
          );
        }
        return true;
      })
      .toSorted(
        (left, right) =>
          Number(viewerSeats.has(right.id)) - Number(viewerSeats.has(left.id)) ||
          left.createdAt.localeCompare(right.createdAt),
      );
    return Promise.resolve(structuredClone(found));
  }

  recentDecisions(owner: MemoryOwner): Promise<readonly Decision[]> {
    const owns = (decision: Decision, collab: Collab): boolean => {
      const { owner: by } = decision;
      const seat =
        'seat' in by
          ? this.tables.seat.find((row) => row.collabId === collab.id && row.seat === by.seat)
          : undefined;
      if ('accountId' in owner) {
        return collab.kind === 'real' && ('seat' in by ? seat : by)?.accountId === owner.accountId;
      }
      return (
        collab.kind === 'demo' &&
        collab.scenarioId === owner.scenarioId &&
        seat?.persona === owner.persona &&
        seat.accountId === owner.player
      );
    };
    const found = this.tables.decision
      .filter((decision) => {
        const collab = this.tables.collab.find((row) => row.id === decision.collabId);
        return (
          decision.status === 'decided' &&
          collab?.phase === 'closed' &&
          !collab.replayed &&
          owns(decision, collab)
        );
      })
      .sort((a, b) => {
        const [left, right] = [`${a.decidedAt ?? ''} ${a.id}`, `${b.decidedAt ?? ''} ${b.id}`];
        return left < right ? 1 : left > right ? -1 : 0;
      })
      .slice(0, evidenceLimits.memoryItems);
    return Promise.resolve(structuredClone(found));
  }

  readUsage(day: UtcDay): Promise<SiteUsage | null> {
    const usage = this.tables.site_usage.find((row) => row.day === day);
    return Promise.resolve(usage === undefined ? null : structuredClone(usage));
  }

  insert<T extends TableName>(table: T, rows: readonly Tables[T][]): Promise<number> {
    if (!(table in this.tables)) return refuseLog('insert');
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
    const stray = rows.find((row) => row.collabId !== collabId);
    if (stray !== undefined) {
      return Promise.reject(
        new Error(
          `decision ${stray.id} belongs to collab ${stray.collabId}, not to the guarded collab ${collabId}`,
        ),
      );
    }
    const collab = this.tables.collab.find((row) => row.id === collabId);
    if (collab?.phase !== 'reviewing') return Promise.resolve(0);
    return this.insert('decision', rows);
  }

  insertPositionWhileLeased(row: Position, leaseToken: string): Promise<number> {
    const leased = this.tables.turn.some(
      (turn) =>
        turn.id === row.turnId && turn.leaseToken === leaseToken && turn.status === 'running',
    );
    return leased ? this.insert('position', [row]) : Promise.resolve(0);
  }

  insertExternalPosition(row: Position): Promise<number> {
    const external = this.tables.seat.some(
      (seat) => seat.collabId === row.collabId && seat.seat === row.seat && seat.kind === 'mcp',
    );
    const sealing = this.tables.collab.some(
      (collab) => collab.id === row.collabId && collab.phase === 'sealing',
    );
    return external && sealing ? this.insert('position', [row]) : Promise.resolve(0);
  }

  insertReviewWhileLeased(row: Review, leaseToken: string): Promise<number> {
    const leased = this.tables.turn.some(
      (turn) =>
        turn.id === row.turnId && turn.leaseToken === leaseToken && turn.status === 'running',
    );
    return leased ? this.insert('review', [row]) : Promise.resolve(0);
  }

  update<T extends UpdatableTable>(
    table: T,
    guard: GuardFor<T>,
    patch: Patch<Tables[T]>,
  ): Promise<number> {
    if (!(table in this.tables)) return refuseLog('update');
    const target = asRows(this.tables[table]);
    const { or, noOpenDecision, noStoredResult, hasStoredResult, ...columns } = asRow(
      guard,
    ) as Row & {
      or?: readonly Row[];
      noOpenDecision?: true;
      noStoredResult?: true;
      hasStoredResult?: true;
    };
    if (noStoredResult === true && table !== 'turn') {
      return Promise.reject(new Error('noStoredResult guards only a turn'));
    }
    if (hasStoredResult === true && table !== 'turn') {
      return Promise.reject(new Error('hasStoredResult guards only a turn'));
    }
    const after = target.map((row) => {
      if (!matchesWhere(row, columns)) return row;
      if (or !== undefined && !or.some((alternative) => matchesWhere(row, alternative))) return row;
      if (
        noOpenDecision === true &&
        this.tables.decision.some(
          (decision) => decision.collabId === row['id'] && decision.status !== 'decided',
        )
      ) {
        return row;
      }
      if (noStoredResult === true && this.resultStored(row)) return row;
      if (hasStoredResult === true && !this.resultStored(row)) return row;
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
      return next;
    });
    const duplicate = duplicateIn(table, after);
    if (duplicate !== null) return Promise.reject(duplicate);
    let changed = 0;
    after.forEach((row, index) => {
      if (same(row, target[index])) return;
      target[index] = row;
      changed += 1;
    });
    return Promise.resolve(changed);
  }

  private resultStored(turn: Row): boolean {
    if (turn['kind'] === 'answer') {
      return this.tables.ask.some(
        (ask) =>
          ask.collabId === turn['collabId'] &&
          answerTurnIdOf(ask.id) === turn['id'] &&
          ask.status !== 'open',
      );
    }
    const results: readonly { collabId: string; seat: string }[] =
      turn['kind'] === 'position'
        ? this.tables.position
        : turn['kind'] === 'review'
          ? this.tables.review
          : [];
    return results.some((row) => row.collabId === turn['collabId'] && row.seat === turn['seat']);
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

  addUsage(day: UtcDay, route: Route, tokens: TokenCount): Promise<number> {
    const index = this.tables.site_usage.findIndex((row) => row.day === day);
    const usage = this.tables.site_usage[index];
    if (usage === undefined) return Promise.resolve(0);
    const prior = usage.byRoute[route] ?? { calls: 0, tokensIn: 0, tokensOut: 0 };
    this.tables.site_usage[index] = {
      ...usage,
      tokensIn: usage.tokensIn + tokens.tokensIn,
      tokensOut: usage.tokensOut + tokens.tokensOut,
      byRoute: {
        ...usage.byRoute,
        [route]: {
          calls: prior.calls + 1,
          tokensIn: prior.tokensIn + tokens.tokensIn,
          tokensOut: prior.tokensOut + tokens.tokensOut,
        },
      },
    };
    return Promise.resolve(1);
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
