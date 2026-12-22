import { answerTurnIdOf } from '../domain';
import type {
  Collab,
  CollabId,
  CollabState,
  Decision,
  NewLogEntry,
  Phase,
  Position,
  Review,
  Route,
  Seat,
  SiteUsage,
  UtcDay,
} from '../domain';
import { appendLogStatement, readLogStatement, refuseLogWrite } from './log';
import { memoryStatement } from './memory';
import type { MemoryOwner } from './memory';
import { quote, tables } from './schema';
import type { ColumnSpec, TableKey, TableSpec } from './schema';

/** A value bound to a statement. */
export type SqlValue = string | number | null;

/** A row as Forge SQL returns it, by column name. */
export type SqlRow = Readonly<Record<string, unknown>>;

/** Runs one statement: a read returns its rows, a write the rows it affected. */
export interface SqlExecutor {
  select(query: string, params: readonly SqlValue[]): Promise<readonly SqlRow[]>;
  modify(query: string, params: readonly SqlValue[]): Promise<number>;
}

type Fields = Readonly<Record<string, unknown>>;

const routes: readonly Route[] = ['cloudflare', 'groq', 'replay'];

const specOf = (spec: TableSpec, field: string): ColumnSpec => {
  const found = spec.columns.find((candidate) => candidate.field === field);
  if (found === undefined) throw new Error(`no column for ${spec.name}.${field}`);
  return found;
};

const text = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean') {
    return String(value);
  }
  throw new Error('a text column holds a value that is not text');
};

const encode = (col: ColumnSpec, value: unknown): SqlValue => {
  if (value === null || value === undefined) return null;
  if (col.kind === 'json') return JSON.stringify(value);
  if (col.kind === 'bool') return value === true ? 1 : 0;
  if (col.kind === 'int') return Number(value);
  return text(value);
};

const decode = (col: ColumnSpec, value: unknown): unknown => {
  if (value === null || value === undefined) return null;
  if (col.kind === 'json')
    return typeof value === 'string' ? (JSON.parse(value) as unknown) : value;
  if (col.kind === 'bool') return value === true || Number(value) === 1;
  if (col.kind === 'int') return Number(value);
  return text(value);
};

const flatten = (table: TableKey, entity: Fields): Fields => {
  if (table !== 'collab') return entity;
  const { assignee, ...rest } = entity as Fields & { assignee: Collab['assignee'] };
  return {
    ...rest,
    assigneeAccountId: assignee?.accountId ?? null,
    assigneeDisplayName: assignee?.displayName ?? null,
  };
};

const fromRow = (table: TableKey, row: SqlRow): Fields => {
  const spec = tables[table];
  const fields: Record<string, unknown> = {};
  for (const col of spec.columns) fields[col.field] = decode(col, row[col.column]);
  if (table !== 'collab') return fields;
  const { assigneeAccountId, assigneeDisplayName, ...rest } = fields;
  return {
    ...rest,
    assignee:
      typeof assigneeAccountId === 'string'
        ? {
            accountId: assigneeAccountId,
            displayName: typeof assigneeDisplayName === 'string' ? assigneeDisplayName : '',
          }
        : null,
  };
};

const isOperator = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.keys(value).length === 1 &&
  ['in', 'ne', 'lt', 'gte'].some((op) => op in value);

/** One statement and its values. */
export interface Statement {
  readonly query: string;
  readonly params: readonly SqlValue[];
}

const scalar = (col: ColumnSpec): ColumnSpec => {
  if (col.kind === 'json') throw new Error(`a guard cannot compare the JSON column ${col.column}`);
  return col;
};

const condition = (spec: TableSpec, field: string, value: unknown, params: SqlValue[]): string => {
  const col = scalar(specOf(spec, field));
  const name = quote(col.column);
  if (!isOperator(value)) {
    params.push(encode(col, value));
    return `${name} <=> ?`;
  }
  if ('in' in value) {
    const list = value['in'] as readonly unknown[];
    if (list.length === 0) return 'FALSE';
    for (const item of list) params.push(encode(col, item));
    return `${name} IN (${list.map(() => '?').join(', ')})`;
  }
  if ('ne' in value) {
    params.push(encode(col, value['ne']));
    return `NOT (${name} <=> ?)`;
  }
  const [op, bound] = 'lt' in value ? ['<', value['lt']] : ['>=', value['gte']];
  params.push(encode(col, bound));
  return `${name} ${op} ?`;
};

const whereOf = (spec: TableSpec, where: Fields, params: SqlValue[]): string[] =>
  Object.entries(where).map(([field, value]) => condition(spec, field, value, params));

const resultIn = (result: 'position' | 'review'): string => {
  const t = quote('turn');
  const r = quote(result);
  return `EXISTS (SELECT 1 FROM ${r} WHERE ${t}.${quote('kind')} = '${result}' AND ${r}.${quote('collab_id')} = ${t}.${quote('collab_id')} AND ${r}.${quote('seat')} = ${t}.${quote('seat')})`;
};

const answerIn = (): string => {
  const t = quote('turn');
  const a = quote('ask');
  return `EXISTS (SELECT 1 FROM ${a} WHERE ${t}.${quote('kind')} = 'answer' AND ${a}.${quote('collab_id')} = ${t}.${quote('collab_id')} AND CONCAT(${a}.${quote('id')}, '${answerTurnIdOf('')}') = ${t}.${quote('id')} AND ${a}.${quote('status')} <> 'open')`;
};

/** The `UPDATE` of one conditional statement: every column condition, one of `or` when given, for a collab `noOpenDecision` and for a turn `noStoredResult` or `hasStoredResult`: a stored position or review of the turn's collab and seat, or for an answer turn its ask no longer `open`. It refuses `log_entry`. */
export const updateStatement = (table: TableKey, guard: Fields, patch: Fields): Statement => {
  const spec = tables[refuseLogWrite(table, 'update')];
  const params: SqlValue[] = [];
  const sets = Object.entries(patch).map(([field, value]) => {
    const col = specOf(spec, field);
    const name = quote(col.column);
    if (typeof value === 'object' && value !== null && 'add' in value && col.kind === 'int') {
      params.push(Number(value.add));
      return `${name} = ${name} + ?`;
    }
    params.push(encode(col, value));
    return col.kind === 'json' ? `${name} = CAST(? AS JSON)` : `${name} = ?`;
  });
  if (sets.length === 0) throw new Error(`an update of ${table} sets nothing`);
  const { or, noOpenDecision, noStoredResult, hasStoredResult, ...columns } = guard as Fields & {
    or?: readonly Fields[];
    noOpenDecision?: true;
    noStoredResult?: true;
    hasStoredResult?: true;
  };
  const conditions = whereOf(spec, columns, params);
  if (or !== undefined) {
    conditions.push(
      `(${or.map((alternative) => `(${whereOf(spec, alternative, params).join(' AND ') || 'TRUE'})`).join(' OR ') || 'FALSE'})`,
    );
  }
  if (noOpenDecision === true) {
    if (table !== 'collab') throw new Error('noOpenDecision guards only the collab');
    conditions.push(
      `NOT EXISTS (SELECT 1 FROM ${quote('decision')} WHERE ${quote('decision')}.${quote('collab_id')} = ${quote('collab')}.${quote('id')} AND ${quote('decision')}.${quote('status')} <> 'decided')`,
    );
  }
  if (noStoredResult === true) {
    if (table !== 'turn') throw new Error('noStoredResult guards only a turn');
    conditions.push(
      `NOT ${resultIn('position')}`,
      `NOT ${resultIn('review')}`,
      `NOT ${answerIn()}`,
    );
  }
  if (hasStoredResult === true) {
    if (table !== 'turn') throw new Error('hasStoredResult guards only a turn');
    conditions.push(`(${resultIn('position')} OR ${resultIn('review')} OR ${answerIn()})`);
  }
  return {
    query: `UPDATE ${quote(table)} SET ${sets.join(', ')} WHERE ${conditions.join(' AND ') || 'TRUE'}`,
    params,
  };
};

const valuesOf = (
  table: TableKey,
  rows: readonly Fields[],
): { cols: readonly ColumnSpec[]; params: SqlValue[]; tuples: string[] } => {
  const { columns: cols } = tables[table];
  const params: SqlValue[] = [];
  const tuples = rows.map((row) => {
    const flat = flatten(table, row);
    for (const col of cols) params.push(encode(col, flat[col.field]));
    return `(${cols.map((col) => (col.kind === 'json' ? 'CAST(? AS JSON)' : '?')).join(', ')})`;
  });
  return { cols, params, tuples };
};

/** The `INSERT IGNORE` of rows into one table; a log entry goes through `appendLogStatement` instead. */
export const insertStatement = (table: TableKey, rows: readonly Fields[]): Statement => {
  const { cols, params, tuples } = valuesOf(refuseLogWrite(table, 'insert'), rows);
  return {
    query: `INSERT IGNORE INTO ${quote(table)} (${cols.map((col) => quote(col.column)).join(', ')}) VALUES ${tuples.join(', ')}`,
    params,
  };
};

const insertWhere = (
  table: 'decision' | 'position' | 'review',
  rows: readonly Fields[],
  exists: string,
  existsParams: readonly SqlValue[],
): Statement => {
  const cols = tables[table].columns;
  const params: SqlValue[] = [];
  const selects = rows.map((row) => {
    for (const col of cols) params.push(encode(col, row[col.field]));
    return `SELECT ${cols.map((col, at) => `${col.kind === 'json' ? 'CAST(? AS JSON)' : '?'} AS c${String(at)}`).join(', ')}`;
  });
  params.push(...existsParams);
  return {
    query: `INSERT IGNORE INTO ${quote(table)} (${cols.map((col) => quote(col.column)).join(', ')}) SELECT * FROM (${selects.join(' UNION ALL ')}) AS v WHERE EXISTS (${exists})`,
    params,
  };
};

/** Inserts decisions only while the collab is `reviewing`, in one statement. */
export const decisionsWhileReviewing = (collabId: CollabId, rows: readonly Decision[]): Statement =>
  insertWhere(
    'decision',
    rows as unknown as readonly Fields[],
    `SELECT 1 FROM ${quote('collab')} WHERE ${quote('id')} = ? AND ${quote('phase')} = 'reviewing'`,
    [collabId],
  );

/** Inserts a position only while its turn is `running` under the lease token, in one statement. */
export const positionWhileLeased = (row: Position, leaseToken: string): Statement =>
  insertWhere(
    'position',
    [row as unknown as Fields],
    `SELECT 1 FROM ${quote('turn')} WHERE ${quote('id')} = ? AND ${quote('lease_token')} = ? AND ${quote('status')} = 'running'`,
    [row.turnId, leaseToken],
  );

/** Inserts a position an outside MCP client submitted only while its seat is of kind `mcp` and its collab is `sealing`, in one statement. */
export const externalPosition = (row: Position): Statement => {
  const s = quote('seat');
  const c = quote('collab');
  return insertWhere(
    'position',
    [row as unknown as Fields],
    `SELECT 1 FROM ${s} JOIN ${c} ON ${c}.${quote('id')} = ${s}.${quote('collab_id')} WHERE ${s}.${quote('collab_id')} = ? AND ${s}.${quote('seat')} = ? AND ${s}.${quote('kind')} = 'mcp' AND ${c}.${quote('phase')} = 'sealing'`,
    [row.collabId, row.seat],
  );
};

/** The one `SELECT` of `findSeats`: every seat of the given collabs, or null for an empty list, which reads nothing. */
export const findSeatsStatement = (collabIds: readonly CollabId[]): Statement | null =>
  collabIds.length === 0
    ? null
    : {
        query: `SELECT * FROM ${quote('seat')} WHERE ${quote('collab_id')} IN (${collabIds.map(() => '?').join(', ')})`,
        params: [...collabIds],
      };

/** Which collabs `findCollabs` reads: one key, or the account's seats or owned decisions, optionally narrowed to one work item and to some phases. */
export type CollabQuery =
  | { readonly workItemKey: string }
  | { readonly activeKey: string }
  | ({ readonly participant: string } & CollabQueryNarrowing)
  | ({ readonly decisionOwner: string } & CollabQueryNarrowing)
  | ({ readonly viewer: string } & CollabQueryNarrowing)
  | { readonly phases: readonly Phase[] };

/** The narrowing an account query takes. An empty `phases` finds nothing. */
export interface CollabQueryNarrowing {
  readonly workItemKey?: string;
  readonly phases?: readonly Phase[];
}

/** Selects matching collabs once, oldest first within each group. A viewer's own seats precede decision-only matches. */
export const findCollabsStatement = (filter: CollabQuery): Statement => {
  const c = quote('collab');
  const participant = `EXISTS (SELECT 1 FROM ${quote('seat')} WHERE ${quote('seat')}.${quote('collab_id')} = ${c}.${quote('id')} AND ${quote('seat')}.${quote('account_id')} = ?)`;
  const decisionOwner = `EXISTS (SELECT 1 FROM ${quote('decision')} WHERE ${quote('decision')}.${quote('collab_id')} = ${c}.${quote('id')} AND JSON_UNQUOTE(JSON_EXTRACT(${quote('decision')}.${quote('owner')}, '$.accountId')) = ?)`;
  const clauses: string[] = [];
  const params: SqlValue[] = [];
  const where = (clause: string, values: readonly SqlValue[]): void => {
    clauses.push(clause);
    params.push(...values);
  };
  if ('activeKey' in filter) where(`${c}.${quote('active_key')} = ?`, [filter.activeKey]);
  if ('participant' in filter) where(participant, [filter.participant]);
  if ('decisionOwner' in filter) where(decisionOwner, [filter.decisionOwner]);
  const workItemKey = 'workItemKey' in filter ? filter.workItemKey : undefined;
  if (workItemKey !== undefined) where(`${c}.${quote('work_item_key')} = ?`, [workItemKey]);
  const phases = 'phases' in filter ? filter.phases : undefined;
  if (phases !== undefined) {
    if (phases.length === 0) where('FALSE', []);
    else where(`${c}.${quote('phase')} IN (${phases.map(() => '?').join(', ')})`, phases);
  }
  if ('viewer' in filter) {
    const narrowing = clauses.length === 0 ? '' : ` WHERE ${clauses.join(' AND ')}`;
    const matches = `SELECT ${c}.*, ${participant} AS has_seat, ${decisionOwner} AS owns_decision FROM ${c}${narrowing}`;
    return {
      query: `SELECT * FROM (${matches}) AS visible WHERE has_seat OR owns_decision ORDER BY has_seat DESC, ${quote('created_at')}`,
      params: [filter.viewer, filter.viewer, ...params],
    };
  }
  return {
    query: `SELECT * FROM ${c} WHERE ${clauses.join(' AND ')} ORDER BY ${quote('created_at')}`,
    params,
  };
};

/** Inserts a review only while its turn is `running` under the lease token, in one statement. */
export const reviewWhileLeased = (row: Review, leaseToken: string): Statement =>
  insertWhere(
    'review',
    [row as unknown as Fields],
    `SELECT 1 FROM ${quote('turn')} WHERE ${quote('id')} = ? AND ${quote('lease_token')} = ? AND ${quote('status')} = 'running'`,
    [row.turnId, leaseToken],
  );

/** Adds one call's tokens to the day's totals and its route's entry, in one statement. */
export const usageStatement = (
  day: UtcDay,
  route: Route,
  tokensIn: number,
  tokensOut: number,
): Statement => {
  if (!routes.includes(route)) throw new Error('unknown route');
  const path = `'$.${route}'`;
  const prior = (key: string): string =>
    `COALESCE(JSON_EXTRACT(${quote('by_route')}, '$.${route}.${key}'), 0)`;
  return {
    query: `UPDATE ${quote('site_usage')} SET ${quote('tokens_in')} = ${quote('tokens_in')} + ?, ${quote('tokens_out')} = ${quote('tokens_out')} + ?, ${quote('by_route')} = JSON_SET(${quote('by_route')}, ${path}, JSON_OBJECT('calls', ${prior('calls')} + 1, 'tokensIn', ${prior('tokensIn')} + ?, 'tokensOut', ${prior('tokensOut')} + ?)) WHERE ${quote('day')} = ?`,
    params: [tokensIn, tokensOut, tokensIn, tokensOut, day],
  };
};

const childTables = [
  'seat',
  'evidence',
  'brief_item',
  'turn',
  'position',
  'review',
  'gap',
  'ask',
  'hold',
  'decision',
] as const;

/** `CollabStore` on Forge SQL: every method is one statement, or for `load` one read per table. */
export class SqlCollabStore {
  private readonly sql: SqlExecutor;

  constructor(sql: SqlExecutor) {
    this.sql = sql;
  }

  private modify(build: () => Statement): Promise<number> {
    let statement: Statement;
    try {
      statement = build();
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    return this.sql.modify(statement.query, statement.params);
  }

  async load(collabId: CollabId): Promise<CollabState | null> {
    const log = readLogStatement(collabId);
    const [collabs, ...rest] = await Promise.all([
      this.sql.select(`SELECT * FROM ${quote('collab')} WHERE ${quote('id')} = ?`, [collabId]),
      ...childTables.map((table) =>
        this.sql.select(`SELECT * FROM ${quote(table)} WHERE ${quote('collab_id')} = ?`, [
          collabId,
        ]),
      ),
      this.sql.select(log.query, log.params),
    ]);
    const collab = collabs?.[0];
    if (collab === undefined) return null;
    const rows = (at: number, table: TableKey): unknown[] =>
      (rest[at] ?? []).map((row) => fromRow(table, row));
    return {
      collab: fromRow('collab', collab),
      seats: rows(0, 'seat'),
      evidence: rows(1, 'evidence'),
      briefItems: rows(2, 'brief_item'),
      turns: rows(3, 'turn'),
      positions: rows(4, 'position'),
      reviews: rows(5, 'review'),
      gaps: rows(6, 'gap'),
      asks: rows(7, 'ask'),
      holds: rows(8, 'hold'),
      decisions: rows(9, 'decision'),
      log: rows(10, 'log_entry'),
    } as unknown as CollabState;
  }

  async findCollabs(filter: CollabQuery): Promise<readonly Collab[]> {
    const { query, params } = findCollabsStatement(filter);
    const rows = await this.sql.select(query, params);
    return rows.map((row) => fromRow('collab', row) as unknown as Collab);
  }

  async findSeats(collabIds: readonly CollabId[]): Promise<readonly Seat[]> {
    const statement = findSeatsStatement(collabIds);
    if (statement === null) return [];
    const rows = await this.sql.select(statement.query, statement.params);
    return rows.map((row) => fromRow('seat', row) as unknown as Seat);
  }

  async recentDecisions(owner: MemoryOwner): Promise<readonly Decision[]> {
    const statement = memoryStatement(owner);
    const rows = await this.sql.select(statement.query, statement.params);
    return rows.map((row) => fromRow('decision', row) as unknown as Decision);
  }

  async readUsage(day: UtcDay): Promise<SiteUsage | null> {
    const rows = await this.sql.select(
      `SELECT * FROM ${quote('site_usage')} WHERE ${quote('day')} = ?`,
      [day],
    );
    const row = rows[0];
    return row === undefined ? null : (fromRow('site_usage', row) as unknown as SiteUsage);
  }

  insert(
    table: Exclude<TableKey, 'log_entry' | 'position' | 'review'>,
    rows: readonly object[],
  ): Promise<number> {
    if (rows.length === 0) return Promise.resolve(0);
    return this.modify(() => insertStatement(table, rows as readonly Fields[]));
  }

  insertDecisionsWhileReviewing(collabId: CollabId, rows: readonly Decision[]): Promise<number> {
    const stray = rows.find((row) => row.collabId !== collabId);
    if (stray !== undefined) {
      return Promise.reject(
        new Error(`decision ${stray.id} does not belong to the guarded collab ${collabId}`),
      );
    }
    if (rows.length === 0) return Promise.resolve(0);
    const statement = decisionsWhileReviewing(collabId, rows);
    return this.sql.modify(statement.query, statement.params);
  }

  insertPositionWhileLeased(row: Position, leaseToken: string): Promise<number> {
    const statement = positionWhileLeased(row, leaseToken);
    return this.sql.modify(statement.query, statement.params);
  }

  insertExternalPosition(row: Position): Promise<number> {
    const statement = externalPosition(row);
    return this.sql.modify(statement.query, statement.params);
  }

  insertReviewWhileLeased(row: Review, leaseToken: string): Promise<number> {
    const statement = reviewWhileLeased(row, leaseToken);
    return this.sql.modify(statement.query, statement.params);
  }

  update(table: Exclude<TableKey, 'log_entry'>, guard: object, patch: object): Promise<number> {
    return this.modify(() => updateStatement(table, guard as Fields, patch as Fields));
  }

  async appendLog(entry: NewLogEntry): Promise<boolean> {
    const statement = appendLogStatement(entry);
    return (await this.sql.modify(statement.query, statement.params)) > 0;
  }

  addUsage(
    day: UtcDay,
    route: Route,
    tokens: { readonly tokensIn: number; readonly tokensOut: number },
  ): Promise<number> {
    const statement = usageStatement(day, route, tokens.tokensIn, tokens.tokensOut);
    return this.sql.modify(statement.query, statement.params);
  }
}
