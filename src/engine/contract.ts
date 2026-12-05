import type {
  AccountId,
  Ask,
  BriefItem,
  Collab,
  CollabId,
  CollabNotice,
  CollabState,
  Decision,
  DecisionPage,
  EvidenceObject,
  Gap,
  Hold,
  ModelCall,
  ModelOutcome,
  ModelPing,
  NewLogEntry,
  ObjectId,
  Position,
  PublishOutcome,
  ReaderCheck,
  Review,
  Seat,
  SeatLens,
  SeededHistory,
  SiteUsage,
  Turn,
  TurnId,
  UtcDay,
} from '../domain';
import type { EngineApi } from './api';

/** The rows of each collab table, by table name. */
export type Tables = {
  collab: Collab;
  seat: Seat;
  evidence: EvidenceObject;
  brief_item: BriefItem;
  turn: Turn;
  position: Position;
  review: Review;
  gap: Gap;
  ask: Ask;
  hold: Hold;
  decision: Decision;
  site_usage: SiteUsage;
};

/** A collab table; `log_entry` is reached only through `appendLog`. */
export type TableName = keyof Tables;

/** Tables whose rows never change once inserted. */
export type InsertOnlyTable = 'position' | 'review';

/** Tables the store may update. */
export type UpdatableTable = Exclude<TableName, InsertOnlyTable>;

/** The unique keys `INSERT IGNORE` honours, per table; every adapter enforces the same ones. */
export const uniqueKeys: { readonly [T in TableName]: readonly (readonly (keyof Tables[T])[])[] } =
  {
    collab: [['id'], ['activeKey']],
    seat: [['collabId', 'seat']],
    evidence: [['collabId', 'seat', 'objectId']],
    brief_item: [['collabId', 'objectId']],
    turn: [['id']],
    position: [['collabId', 'seat']],
    review: [['collabId', 'seat']],
    gap: [['id']],
    ask: [['id']],
    hold: [['collabId', 'itemKind', 'itemId']],
    decision: [['id']],
    site_usage: [['day']],
  };

/** One column condition: equal, one of, not equal, or an ordered bound. */
export type Condition<V> =
  | V
  | { readonly in: readonly V[] }
  | { readonly ne: V }
  | (V extends number | string ? { readonly lt: V } | { readonly gte: V } : never);

/** Column conditions, all of which must hold. */
export type Where<R> = { readonly [K in keyof R]?: Condition<R[K]> };

/** The guard of a conditional statement: every column condition, and one of `or` when given. */
export type Guard<R> = Where<R> & { readonly or?: readonly Where<R>[] };

/** A collab guard may also require that no decision of the collab is open. */
export type CollabGuard = Guard<Collab> & { readonly noOpenDecision?: true };

/** The guard for one table. */
export type GuardFor<T extends UpdatableTable> = T extends 'collab'
  ? CollabGuard
  : Guard<Tables[T]>;

/** Column changes: a value, or `{ add }` on a numeric column. */
export type Patch<R> = {
  readonly [K in keyof R]?: R[K] | (R[K] extends number ? { readonly add: number } : never);
};

/** Which collabs to find: `participant`, where the account holds a seat; `decisionOwner`, where a decision is owned by the account itself, not by a seat, as when `routeOwner` falls back to the assignee or a decision is reassigned to a teammate. `waitingDecisions` reads both. */
export type CollabFilter =
  | { readonly workItemKey: string }
  | { readonly activeKey: string }
  | { readonly participant: AccountId }
  | { readonly decisionOwner: AccountId };

/**
 * Forge SQL behind single statements, each safe to repeat. Only the engine calls the write methods.
 */
export interface CollabStore {
  load(collabId: CollabId): Promise<CollabState | null>;
  findCollabs(filter: CollabFilter): Promise<readonly Collab[]>;
  readUsage(day: UtcDay): Promise<SiteUsage | null>;
  /** `INSERT IGNORE`: rows whose unique key exists are skipped; returns the rows inserted. */
  insert<T extends TableName>(table: T, rows: readonly Tables[T][]): Promise<number>;
  /** Inserts decisions only while the collab is `reviewing`; returns the rows inserted. Every row must name that collab: a batch with a row of another collab is rejected and inserts nothing. */
  insertDecisionsWhileReviewing(collabId: CollabId, rows: readonly Decision[]): Promise<number>;
  /** One conditional `UPDATE`; returns the rows whose values changed, as MySQL's affected rows. An update that would repeat a unique key changes nothing and fails with Forge SQL's duplicate-key error (`SQL_EXECUTION_ERROR`). */
  update<T extends UpdatableTable>(
    table: T,
    guard: GuardFor<T>,
    patch: Patch<Tables[T]>,
  ): Promise<number>;
  /** Appends once per `(collabId, effectKey)`; returns whether a row was added. There is no update or delete. */
  appendLog(entry: NewLogEntry): Promise<boolean>;
}

/** One queue event: the collab and the turn, nothing else. */
export interface TurnEvent {
  readonly collabId: CollabId;
  readonly turnId: TurnId;
}

/** Pushes turn events; the Forge adapter uses one concurrency key per install at limit 2. */
export interface TurnQueue {
  push(events: readonly TurnEvent[]): Promise<void>;
}

/** What the consumer tells the queue: done, or deliver again after a delay. */
export type DeliveryOutcome =
  { readonly status: 'done' } | { readonly status: 'retry'; readonly afterSeconds: number };

/** Publishes content-free notices. */
export interface Notifier {
  notify(notice: CollabNotice): Promise<void>;
}

/** The time; the domain never reads a clock of its own. */
export interface Clock {
  now(): Date;
}

/** One lens source: seeded personas, a present account, or fixtures. */
export interface LensSource {
  read(workItemKey: string): Promise<SeatLens>;
  /** Which of the other seat's objects the present reader can read: a comment through its work item, a restricted comment never. */
  readableBy(objects: readonly ReaderCheck[]): Promise<readonly ObjectId[]>;
}

/** The only way to a model: Cloudflare, Groq or replay. */
export interface ModelAdapter {
  call(call: ModelCall): Promise<ModelOutcome>;
  /** A one-token ping per live route, and the active check set, for the setup report. */
  ping(): Promise<ModelPing>;
}

/** Creates or updates the decision page and links it from the work item. */
export interface DecisionPublisher {
  publish(page: DecisionPage): Promise<PublishOutcome>;
}

/** Every port the engine sees; only the engine holds the store, so only the engine writes collab tables. */
export interface Ports {
  readonly store: CollabStore;
  readonly queue: TurnQueue;
  readonly notifier: Notifier;
  readonly clock: Clock;
  readonly model: ModelAdapter;
  readonly publisher: DecisionPublisher;
}

/**
 * Builds the engine. The composition root hands in the ports and the scenarios' seeded history, as
 * it hands the recorded replies to the replay route; `openCollab` and `acceptInvite` merge a persona
 * seat's history into its memory. There is no seeding command.
 */
export type CreateEngine = (ports: Ports, seededHistory: SeededHistory) => EngineApi;
