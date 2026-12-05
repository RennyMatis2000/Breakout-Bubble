/** How a column's value is stored: text, a number, a 0 or 1 flag, or JSON. */
export type ColumnKind = 'text' | 'int' | 'bool' | 'json';

/** One column of a table: the entity field it holds, its SQL name and type. */
export interface ColumnSpec {
  readonly field: string;
  readonly column: string;
  readonly kind: ColumnKind;
  readonly sqlType: string;
}

/** The tables this module writes; `log_entry` is reached only through the log append. */
export type TableKey =
  | 'collab'
  | 'seat'
  | 'evidence'
  | 'brief_item'
  | 'turn'
  | 'position'
  | 'review'
  | 'gap'
  | 'ask'
  | 'hold'
  | 'decision'
  | 'log_entry'
  | 'site_usage';

/** One table: its columns in order, its primary key, unique keys and other indexes. */
export interface TableSpec {
  readonly name: TableKey;
  readonly columns: readonly ColumnSpec[];
  readonly primaryKey: readonly string[];
  readonly unique: readonly (readonly string[])[];
  readonly index: readonly (readonly string[])[];
}

const snake = (field: string): string =>
  field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

const column = (field: string, kind: ColumnKind, sqlType: string): ColumnSpec => ({
  field,
  column: snake(field),
  kind,
  sqlType,
});

const id = (field: string, nullable = false): ColumnSpec =>
  column(field, 'text', `VARCHAR(255)${nullable ? ' NULL' : ' NOT NULL'}`);
const short = (field: string, nullable = false): ColumnSpec =>
  column(field, 'text', `VARCHAR(32)${nullable ? ' NULL' : ' NOT NULL'}`);
const time = (field: string, nullable = false): ColumnSpec =>
  column(field, 'text', `VARCHAR(32)${nullable ? ' NULL' : ' NOT NULL'}`);
const text = (field: string, nullable = false): ColumnSpec =>
  column(field, 'text', `TEXT${nullable ? ' NULL' : ' NOT NULL'}`);
const int = (field: string, nullable = false): ColumnSpec =>
  column(field, 'int', `BIGINT${nullable ? ' NULL' : ' NOT NULL'}`);
const bool = (field: string): ColumnSpec => column(field, 'bool', 'BOOLEAN NOT NULL');
const json = (field: string, nullable = false): ColumnSpec =>
  column(field, 'json', `JSON${nullable ? ' NULL' : ' NOT NULL'}`);

const collabId = id('collabId');
const seat = short('seat');

/** The 13 tables of architecture.md's data model. Times are ISO-8601 UTC strings, so they order as text. */
export const tables: { readonly [T in TableKey]: TableSpec } = {
  collab: {
    name: 'collab',
    columns: [
      id('id'),
      id('workItemKey'),
      column('activeKey', 'text', 'VARCHAR(512) NULL'),
      short('kind'),
      bool('replayed'),
      short('scenarioId', true),
      id('assigneeAccountId', true),
      id('assigneeDisplayName', true),
      short('initiatorSeat'),
      short('phase'),
      int('version'),
      bool('echo'),
      time('revealedAt', true),
      time('closedAt', true),
      id('pageId', true),
      int('pageVersion', true),
      id('reopenDecisionId', true),
      text('reopenReason', true),
      time('createdAt'),
    ],
    primaryKey: ['id'],
    unique: [['activeKey']],
    index: [['workItemKey']],
  },
  seat: {
    name: 'seat',
    columns: [
      collabId,
      seat,
      short('kind'),
      short('persona', true),
      id('accountId', true),
      id('displayName'),
      id('domain', true),
      short('cardStatus', true),
    ],
    primaryKey: ['collabId', 'seat'],
    unique: [],
    index: [['accountId']],
  },
  evidence: {
    name: 'evidence',
    columns: [
      collabId,
      seat,
      id('objectId'),
      id('seedKey', true),
      short('kind'),
      text('title'),
      text('excerpt'),
      text('sourceUrl'),
      bool('linkedToWorkItem'),
      bool('restricted'),
      id('parentWorkItemKey', true),
      json('readers'),
      time('fetchedAt'),
    ],
    primaryKey: ['collabId', 'seat', 'objectId'],
    unique: [],
    index: [],
  },
  brief_item: {
    name: 'brief_item',
    columns: [collabId, id('objectId'), short('status')],
    primaryKey: ['collabId', 'objectId'],
    unique: [],
    index: [],
  },
  turn: {
    name: 'turn',
    columns: [
      id('id'),
      collabId,
      short('seat', true),
      short('kind'),
      short('status'),
      int('attempts'),
      time('leaseUntil', true),
      id('leaseToken', true),
      short('route', true),
      int('tokensIn'),
      int('tokensOut'),
      json('objectIds'),
      text('errorCode', true),
      time('waitingSince', true),
    ],
    primaryKey: ['id'],
    unique: [],
    index: [['collabId']],
  },
  position: {
    name: 'position',
    columns: [collabId, seat, text('stance'), json('claims'), time('sealedAt'), id('turnId')],
    primaryKey: ['collabId', 'seat'],
    unique: [],
    index: [],
  },
  review: {
    name: 'review',
    columns: [collabId, seat, json('body'), time('submittedAt'), id('turnId')],
    primaryKey: ['collabId', 'seat'],
    unique: [],
    index: [],
  },
  gap: {
    name: 'gap',
    columns: [
      id('id'),
      collabId,
      short('raisedBy'),
      text('targetClaim'),
      text('text'),
      json('citations'),
      short('severity'),
      bool('needsJudgement'),
      short('status'),
      text('dismissedReason', true),
    ],
    primaryKey: ['id'],
    unique: [],
    index: [['collabId']],
  },
  ask: {
    name: 'ask',
    columns: [
      id('id'),
      collabId,
      short('fromSeat'),
      short('toSeat'),
      id('gapId', true),
      text('question'),
      short('status'),
      text('answer', true),
      json('citations'),
    ],
    primaryKey: ['id'],
    unique: [],
    index: [['collabId']],
  },
  hold: {
    name: 'hold',
    columns: [collabId, short('itemKind'), id('itemId'), seat, short('status'), time('changedAt')],
    primaryKey: ['collabId', 'itemKind', 'itemId'],
    unique: [],
    index: [],
  },
  decision: {
    name: 'decision',
    columns: [
      id('id'),
      collabId,
      text('title'),
      json('owner'),
      json('gapIds'),
      json('positions'),
      short('status'),
      short('choice', true),
      text('ownText', true),
      json('reassignedFrom', true),
      id('decidedBy', true),
      time('decidedAt', true),
      int('decidedVersion', true),
      text('reopenReason', true),
    ],
    primaryKey: ['id'],
    unique: [],
    index: [['collabId']],
  },
  log_entry: {
    name: 'log_entry',
    columns: [
      column('id', 'int', 'BIGINT NOT NULL AUTO_INCREMENT'),
      collabId,
      time('at'),
      id('actor'),
      short('effect'),
      json('objectIds'),
      id('refId', true),
      id('effectKey'),
    ],
    primaryKey: ['id'],
    unique: [['collabId', 'effectKey']],
    index: [],
  },
  site_usage: {
    name: 'site_usage',
    columns: [
      column('day', 'text', 'VARCHAR(10) NOT NULL'),
      int('collabsStarted'),
      int('tokensIn'),
      int('tokensOut'),
      json('byRoute'),
    ],
    primaryKey: ['day'],
    unique: [],
    index: [],
  },
};

/** A name quoted for TiDB: backticks, since `position` is reserved. */
export const quote = (name: string): string => `\`${name.replace(/`/g, '``')}\``;

const columnsOf = (spec: TableSpec, fields: readonly string[]): string =>
  fields
    .map((field) => {
      const found = spec.columns.find((candidate) => candidate.field === field);
      if (found === undefined) throw new Error(`no column for ${spec.name}.${field}`);
      return quote(found.column);
    })
    .join(', ');

/** The idempotent `CREATE TABLE IF NOT EXISTS` of one table. */
export const createTable = (spec: TableSpec): string => {
  const lines = [
    ...spec.columns.map((col) => `${quote(col.column)} ${col.sqlType}`),
    `PRIMARY KEY (${columnsOf(spec, spec.primaryKey)})`,
    ...spec.unique.map(
      (key) =>
        `UNIQUE KEY ${quote(`uq_${spec.name}_${key.map(snake).join('_')}`)} (${columnsOf(spec, key)})`,
    ),
    ...spec.index.map(
      (key) =>
        `KEY ${quote(`ix_${spec.name}_${key.map(snake).join('_')}`)} (${columnsOf(spec, key)})`,
    ),
  ];
  return `CREATE TABLE IF NOT EXISTS ${quote(spec.name)} (\n  ${lines.join(',\n  ')}\n)`;
};
