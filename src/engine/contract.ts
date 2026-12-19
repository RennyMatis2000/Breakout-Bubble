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
  ModelTurnKind,
  NewLogEntry,
  ObjectId,
  PersonaId,
  Phase,
  Position,
  PublishOutcome,
  ReaderCheck,
  ReplayRequest,
  Review,
  Route,
  ScenarioId,
  Seat,
  SeatLens,
  SeededHistory,
  SiteUsage,
  Turn,
  TurnId,
  UtcDay,
  VisibleView,
} from '../domain';
import type { Logger } from '../log';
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

/** A turn guard may also require that the turn's result is not stored (`noStoredResult`: no `position` row of a position turn's collab and seat, no `review` row of a review turn's) or that it is (`hasStoredResult`). Either reads another table, which READ COMMITTED does not lock: the row may change before the update commits. */
export type TurnGuard = Guard<Turn> & {
  readonly noStoredResult?: true;
  readonly hasStoredResult?: true;
};

/** The guard for one table. */
export type GuardFor<T extends UpdatableTable> = T extends 'collab'
  ? CollabGuard
  : T extends 'turn'
    ? TurnGuard
    : Guard<Tables[T]>;

/** Column changes: a value, or `{ add }` on a numeric column. */
export type Patch<R> = {
  readonly [K in keyof R]?: R[K] | (R[K] extends number ? { readonly add: number } : never);
};

/** Narrows a `participant` or `decisionOwner` filter in the same query: to one work item, and to collabs in any of the listed phases (none listed finds none). */
export interface CollabNarrowing {
  readonly workItemKey?: string;
  readonly phases?: readonly Phase[];
}

/** Which collabs to find, oldest first by `createdAt`: `participant`, where the account holds a seat; `decisionOwner`, where a decision is owned by the account itself, not by a seat, as when `routeOwner` falls back to the assignee or a decision is reassigned to a teammate. The panel reads both narrowed to its work item, and `waitingDecisions` both narrowed to `escalated`. `phases`, the collabs in any of those phases, which the lost-push sweep reads. */
export type CollabFilter =
  | { readonly workItemKey: string }
  | { readonly activeKey: string }
  | ({ readonly participant: AccountId } & CollabNarrowing)
  | ({ readonly decisionOwner: AccountId } & CollabNarrowing)
  | { readonly phases: readonly Phase[] };

/**
 * Whose decision memory to read (0013): a real person's, from real collabs, as the account that owns
 * the decision or holds its owning seat; or a persona's, from demo collabs of one scenario that the
 * same account played, as the persona's seat.
 */
export type MemoryOwner =
  | { readonly accountId: AccountId }
  | {
      readonly persona: PersonaId;
      readonly scenarioId: ScenarioId;
      readonly player: AccountId;
    };

/**
 * Forge SQL behind single statements, each safe to repeat. Only the engine calls the write methods.
 */
export interface CollabStore {
  load(collabId: CollabId): Promise<CollabState | null>;
  findCollabs(filter: CollabFilter): Promise<readonly Collab[]>;
  /** The seats of the given collabs in one statement, so a list of breakouts needs no full `load` of each; an empty list reads nothing. */
  findSeats(collabIds: readonly CollabId[]): Promise<readonly Seat[]>;
  readUsage(day: UtcDay): Promise<SiteUsage | null>;
  /** The memory query: the owner's `evidenceLimits.memoryItems` most recent `decided` decisions in `closed`, non-replayed collabs of the owner's kind, newest first by `decidedAt`, then by id. */
  recentDecisions(owner: MemoryOwner): Promise<readonly Decision[]>;
  /** `INSERT IGNORE`: rows whose unique key exists are skipped; returns the rows inserted. A position is stored only through `insertPositionWhileLeased` or `insertExternalPosition` and a review only through `insertReviewWhileLeased`. */
  insert<T extends Exclude<TableName, 'position' | 'review'>>(
    table: T,
    rows: readonly Tables[T][],
  ): Promise<number>;
  /** `INSERT IGNORE` of a position only while its turn (`row.turnId`) is `running` under `leaseToken`, in one statement, so a consumer whose lease expired or was taken stores nothing; returns the rows inserted. */
  insertPositionWhileLeased(row: Position, leaseToken: string): Promise<number>;
  /** `INSERT IGNORE` of a position submitted by an outside MCP client, in one statement, only while the row's seat is of kind `mcp` and its collab is `sealing`: no turn exists for that seat. Returns the rows inserted. */
  insertExternalPosition(row: Position): Promise<number>;
  /** `INSERT IGNORE` of a review only while its turn (`row.turnId`) is `running` under `leaseToken`, in one statement, as `insertPositionWhileLeased` stores a position; returns the rows inserted. */
  insertReviewWhileLeased(row: Review, leaseToken: string): Promise<number>;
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
  /** Adds one model call's tokens to the day's totals and to its route's `byRoute` entry in one statement; returns the rows changed, 0 when the day has no row. */
  addUsage(day: UtcDay, route: Route, tokens: TokenCount): Promise<number>;
}

/** The tokens one model call spent. */
export interface TokenCount {
  readonly tokensIn: number;
  readonly tokensOut: number;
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
export type CreateEngine = (
  ports: Ports,
  seededHistory: SeededHistory,
  options?: EngineOptions,
) => EngineApi;

/** Builds the turn steps the turns worker drives; they share the engine's store, rules and follow-ups. */
export type CreateTurnWork = (ports: Ports, options?: EngineOptions) => TurnWork;

/** What the composition root may set; each has a default. */
export interface EngineOptions {
  /** Breakouts the site may start per UTC day; a Retry takes one too. The composition root reads it from an environment variable; 3 by default. */
  readonly startsPerDay?: number;
  /** A new collab id; `crypto.randomUUID` by default. */
  readonly newId?: () => string;
  readonly logger?: Logger;
}

/** A turn the worker claimed: what its prompt may hold, and the lease token every later write carries. */
export interface ClaimedTurn {
  readonly event: TurnEvent;
  readonly leaseToken: string;
  readonly kind: ModelTurnKind;
  /** The attempt this claim spends, 1 or 2. */
  readonly attempt: number;
  readonly view: VisibleView;
  /** Set for every call of a demo collab. */
  readonly replay: ReplayRequest | null;
  /** Why the first attempt's reply was rejected, carried back to the model on the second; null on a first attempt. */
  readonly previousError: string | null;
}

/** A publish turn the worker claimed: the decision page to write, and the lease token every later write carries. */
export interface ClaimedPublish {
  readonly event: TurnEvent;
  readonly leaseToken: string;
  /** The attempt this claim spends, 1 to `publishAttempts`. */
  readonly attempt: number;
  /** The page at the version at which recording began; its title is fixed per collab, so the publisher adopts a page it already made. */
  readonly page: DecisionPage;
}

/** What `TurnWork.begin` found: nothing to do, another delivery holding the lease, a claimed model turn, or a claimed publish turn. */
export type TurnStart =
  | { readonly kind: 'settled' }
  | { readonly kind: 'busy'; readonly retryAfterSeconds: number }
  | { readonly kind: 'claimed'; readonly turn: ClaimedTurn }
  | { readonly kind: 'publish'; readonly turn: ClaimedPublish };

/** What one model call of a claimed turn returned, and the evidence that went into its prompt. */
export interface TurnCall {
  readonly outcome: ModelOutcome;
  readonly objectIds: readonly ObjectId[];
}

/**
 * The turn steps of Flow 9, each a short series of fenced statements: only the engine writes the
 * turn table, and every write after a claim carries the claim's lease token.
 */
export interface TurnWork {
  /** Loads the turn; a settled turn only runs `ensureFollowUps`. Otherwise claims it, takes over a stored result without an attempt, or marks it failed after its last attempt's lease expired (the second for a model turn, `publishAttempts` for a publish). */
  begin(event: TurnEvent, leaseToken: string): Promise<TurnStart>;
  /** Hands a model call's outcome to the engine: a reply is parsed, checked and stored or fails the attempt; a rate limit or provider error gives the attempt back; a spent quota waits for 00:00 UTC. */
  finish(turn: ClaimedTurn, call: TurnCall): Promise<DeliveryOutcome>;
  /** Fails the turn without a model call, as when its prompt cannot fit the budget; a turn whose result is stored is marked done instead, since no write fails a turn with a stored result. */
  abandon(turn: ClaimedTurn, code: string): Promise<void>;
  /** Hands a publish's outcome to the engine (`recordPublished`): a page written or skipped closes the collab, still in `recording` at the turn's version with no decision open, and marks the turn done; a rate limit (an HTTP 429) gives the attempt back, and any other error retries until the turn's last attempt fails it. */
  recordPublished(turn: ClaimedPublish, outcome: PublishOutcome): Promise<DeliveryOutcome>;
  ensureFollowUps(collabId: CollabId): Promise<void>;
  /** Runs `ensureFollowUps` on every breakout whose stored state plans a step, so a push lost while nobody reads the panel is sent again; returns how many it ran. */
  sweep(): Promise<number>;
}
