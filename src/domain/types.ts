/** One side of a collab. */
export type SeatId = 'A' | 'B';

/** A demo collab seats two personas; a real collab seats two Atlassian accounts. */
export type CollabKind = 'demo' | 'real';

/**
 * How a seat reads its lens and who writes its position: a seeded persona, or a real account read
 * as that person, each with a model turn for its position; or `mcp`, an account seat whose position
 * an outside MCP client acting as that account submits, with no position turn.
 */
export type SeatKind = 'persona' | 'account' | 'mcp';

/** The two demo personas: Alex is the product manager, Sam the back-end lead. */
export type PersonaId = 'alex' | 'sam';

/** The three seeded scenarios (0011). */
export type ScenarioId = 'settings-sync' | 'api-v1-retirement' | 'release-go-no-go';

/** Every phase of a collab; declined, withdrawn and closed are end states. */
export type Phase =
  | 'invited'
  | 'declined'
  | 'withdrawn'
  | 'briefing'
  | 'sealing'
  | 'reviewing'
  | 'escalated'
  | 'recording'
  | 'closed';

/** An ISO-8601 instant in UTC, as in `2026-12-05T09:30:00.000Z`. */
export type IsoTime = string;

/** A UTC day, as in `2026-12-05`. */
export type UtcDay = string;

/** An Atlassian account id. */
export type AccountId = string;

/** A collab id. */
export type CollabId = string;

/** A deterministic turn id, as in `c42:review:B` or `c42:publish:7`. */
export type TurnId = string;

/**
 * A Jira work item, a Jira comment or a Confluence page; for a memory item without a decision page,
 * the earlier collab's decision (`decision:ID`) or a scenario's seeded history (`history:KEY`).
 */
export type ObjectId =
  | `jira:${string}`
  | `jira-comment:${string}`
  | `confluence:${string}`
  | `decision:${string}`
  | `history:${string}`;

/**
 * The kind of one piece of evidence: a Jira work item, a Jira comment, a Confluence page, the
 * person's agent card, or a decision memory item. A memory item and a linked page with the same id
 * are stored once, as memory.
 */
export type EvidenceKind = 'work_item' | 'comment' | 'page' | 'card' | 'memory';

/** Whether a seat's lens found its person's agent card, or why not. */
export type CardStatus = 'present' | 'missing' | 'no_confluence';

/** Whether each seat can read an object: the owner always, the other seat as checked while that person was present. */
export type Readers = Readonly<Record<SeatId, boolean>>;

/** The work item's assignee, whom `routeOwner` falls back to for a real seat with no matching domain. */
export interface Assignee {
  readonly accountId: AccountId;
  readonly displayName: string;
}

/** One breakout. */
export interface Collab {
  readonly id: CollabId;
  readonly workItemKey: string;
  /** The work item plus the sorted pair of seats from open to the first close, then null; unique. */
  readonly activeKey: string | null;
  readonly kind: CollabKind;
  readonly replayed: boolean;
  /** The seeded scenario of a demo collab, so a replay finds its recorded replies; null for a real collab. */
  readonly scenarioId: ScenarioId | null;
  /** The work item's assignee as the open read found it; null when it had none. */
  readonly assignee: Assignee | null;
  readonly initiatorSeat: SeatId;
  readonly phase: Phase;
  /** Rises by one on every phase change; notices carry it. */
  readonly version: number;
  readonly echo: boolean;
  readonly revealedAt: IsoTime | null;
  readonly closedAt: IsoTime | null;
  readonly pageId: string | null;
  readonly pageVersion: number | null;
  readonly reopenDecisionId: string | null;
  readonly reopenReason: string | null;
  readonly createdAt: IsoTime;
}

/** One seat of a collab. */
export interface Seat {
  readonly collabId: CollabId;
  readonly seat: SeatId;
  readonly kind: SeatKind;
  readonly persona: PersonaId | null;
  readonly accountId: AccountId | null;
  readonly displayName: string;
  /** The seat's area for routing decisions, as in `product` or `backend`. */
  readonly domain: string | null;
  /** Set when the seat's lens is read; null for an invitee who has not accepted. */
  readonly cardStatus: CardStatus | null;
}

/** One object of a seat's lens, as stored for the collab. */
export interface EvidenceObject {
  readonly collabId: CollabId;
  readonly seat: SeatId;
  readonly objectId: ObjectId;
  /** The lens object's seed key, or for seeded history the item's seed key (its id is `history:<seedKey>`); null for a real collab's objects and for memory from the store. */
  readonly seedKey: string | null;
  readonly kind: EvidenceKind;
  readonly title: string;
  readonly excerpt: string;
  readonly sourceUrl: string;
  /** The lens object's `linkedToWorkItem`, kept so the brief ranks linked objects first and `panel()` fills `BriefItemView.linkedToWorkItem` from stored state alone. */
  readonly linkedToWorkItem: boolean;
  /** The lens object's `restricted`: a comment with a role or group visibility restriction stays readable by its own seat only. */
  readonly restricted: boolean;
  /** The lens object's `parentWorkItemKey`, kept so the accept and approve reader checks, which run in later resolver calls, check a comment through its work item. Null for every other kind. */
  readonly parentWorkItemKey: string | null;
  readonly readers: Readers;
  readonly fetchedAt: IsoTime;
}

/** The status of one brief item. */
export type BriefItemStatus = 'proposed' | 'removed' | 'approved' | 'withheld';

/** One item of the brief, built in code from the initiator's lens. */
export interface BriefItem {
  readonly collabId: CollabId;
  readonly objectId: ObjectId;
  readonly status: BriefItemStatus;
}

/** The four kinds of turn. */
export type TurnKind = 'position' | 'review' | 'answer' | 'publish';

/** The kinds of turn that call a model. */
export type ModelTurnKind = Exclude<TurnKind, 'publish'>;

/** The status of one turn. */
export type TurnStatus = 'queued' | 'running' | 'done' | 'failed' | 'waiting_quota';

/** One way to reach a model. */
export type Route = 'cloudflare' | 'groq' | 'replay';

/** The two live model routes. */
export type LiveRoute = Exclude<Route, 'replay'>;

/** One unit of work, run as one queue event; the turn table is the outbox. */
export interface Turn {
  readonly id: TurnId;
  readonly collabId: CollabId;
  /** Null for the publish turn, which belongs to the collab. */
  readonly seat: SeatId | null;
  readonly kind: TurnKind;
  readonly status: TurnStatus;
  /** Model calls that returned output, valid or not. */
  readonly attempts: number;
  readonly leaseUntil: IsoTime | null;
  readonly leaseToken: string | null;
  readonly route: Route | null;
  readonly tokensIn: number;
  readonly tokensOut: number;
  /** The evidence that went into the prompt after trimming. */
  readonly objectIds: readonly ObjectId[];
  readonly errorCode: string | null;
  readonly waitingSince: IsoTime | null;
}

/** One claim of a sealed position. */
export interface Claim {
  readonly id: string;
  readonly text: string;
  readonly citations: readonly ObjectId[];
}

/** A seat's sealed position; insert only. */
export interface Position {
  readonly collabId: CollabId;
  readonly seat: SeatId;
  readonly stance: string;
  readonly claims: readonly Claim[];
  readonly sealedAt: IsoTime;
  readonly turnId: TurnId;
}

/** How much a gap matters. */
export type Severity = 'low' | 'medium' | 'high';

/** One gap as the model returned it in a review. */
export interface ReviewGap {
  readonly targetClaim: string;
  readonly text: string;
  readonly citations: readonly ObjectId[];
  readonly severity: Severity;
  readonly needsJudgement: boolean;
  /** The area the judgement belongs to, for routing, as in `product`. */
  readonly domain: string | null;
}

/** One ask as the model returned it in a review. */
export interface ReviewAsk {
  /** The index of the gap in the same review that the ask is about, or null. */
  readonly gapIndex: number | null;
  readonly question: string;
}

/** The parsed reply of one review turn. */
export interface ReviewBody {
  readonly gaps: readonly ReviewGap[];
  readonly asks: readonly ReviewAsk[];
}

/** A seat's review, the only source of its gaps and asks; insert only. */
export interface Review {
  readonly collabId: CollabId;
  readonly seat: SeatId;
  readonly body: ReviewBody;
  readonly submittedAt: IsoTime;
  readonly turnId: TurnId;
}

/** The status of a gap. */
export type GapStatus = 'open' | 'agreed' | 'dismissed';

/** A weakness one agent found in the other's position; the id is the review plus the index, as in `c42:gap:A:0`. */
export interface Gap {
  readonly id: string;
  readonly collabId: CollabId;
  readonly raisedBy: SeatId;
  readonly targetClaim: string;
  readonly text: string;
  readonly citations: readonly ObjectId[];
  readonly severity: Severity;
  readonly needsJudgement: boolean;
  readonly status: GapStatus;
  readonly dismissedReason: string | null;
}

/** The status of an ask. */
export type AskStatus = 'open' | 'answered' | 'expired' | 'withheld';

/** One agent's question to the other after the reveal; at most two per side. */
export interface Ask {
  readonly id: string;
  readonly collabId: CollabId;
  readonly fromSeat: SeatId;
  readonly toSeat: SeatId;
  readonly gapId: string | null;
  readonly question: string;
  readonly status: AskStatus;
  readonly answer: string | null;
  readonly citations: readonly ObjectId[];
}

/** The kinds of item that crossing can hold. */
export type HoldItemKind = 'claim' | 'gap' | 'answer';

/** The status of a hold. */
export type HoldStatus = 'held' | 'shared' | 'declined' | 'expired';

/** One item that crossing held; its owner's seat decides. */
export interface Hold {
  readonly collabId: CollabId;
  readonly itemKind: HoldItemKind;
  readonly itemId: string;
  readonly seat: SeatId;
  readonly status: HoldStatus;
  readonly changedAt: IsoTime;
}

/** Who owns a decision: a seat, or an account that holds no seat, such as the work item's assignee. */
export type DecisionOwner = { readonly seat: SeatId } | { readonly accountId: AccountId };

/** The status of a decision. */
export type DecisionStatus = 'open' | 'decided' | 'reopened';

/** What the owner chose. */
export type DecisionChoice = 'A' | 'B' | 'own';

/** A judgement call routed to its owner. */
export interface Decision {
  readonly id: string;
  readonly collabId: CollabId;
  readonly title: string;
  readonly owner: DecisionOwner;
  readonly gapIds: readonly string[];
  readonly positions: Readonly<Record<SeatId, string>>;
  readonly status: DecisionStatus;
  readonly choice: DecisionChoice | null;
  readonly ownText: string | null;
  readonly reassignedFrom: DecisionOwner | null;
  readonly decidedBy: AccountId | null;
  readonly decidedAt: IsoTime | null;
  readonly decidedVersion: number | null;
  readonly reopenReason: string | null;
}

/** The effects the log records. */
export type LogEffect =
  | 'invite'
  | 'accept'
  | 'decline'
  | 'withdraw'
  | 'read'
  | 'share'
  | 'hold'
  | 'expire'
  | 'ask'
  | 'answer'
  | 'decide'
  | 'reassign'
  | 'reopen'
  | 'reveal'
  | 'echo'
  | 'turn';

/** A log entry before the store gives it an id. */
export interface NewLogEntry {
  readonly collabId: CollabId;
  readonly at: IsoTime;
  /** An account id, `agent:A`, `agent:B` or `app`. */
  readonly actor: string;
  readonly effect: LogEffect;
  readonly objectIds: readonly ObjectId[];
  readonly refId: string | null;
  /** Unique per collab, so a repeated effect is appended once. */
  readonly effectKey: string;
}

/** One append-only log entry; listed in order of `at`, then `id`. */
export interface LogEntry extends NewLogEntry {
  readonly id: number;
}

/** Usage of one route on one day. */
export interface RouteUsage {
  readonly calls: number;
  readonly tokensIn: number;
  readonly tokensOut: number;
}

/** The per-site daily budget. */
export interface SiteUsage {
  readonly day: UtcDay;
  readonly collabsStarted: number;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly byRoute: Readonly<Partial<Record<Route, RouteUsage>>>;
}

/** Everything stored for one collab, as the engine and `plan(state)` read it. */
export interface CollabState {
  readonly collab: Collab;
  readonly seats: readonly Seat[];
  readonly evidence: readonly EvidenceObject[];
  readonly briefItems: readonly BriefItem[];
  readonly turns: readonly Turn[];
  readonly positions: readonly Position[];
  readonly reviews: readonly Review[];
  readonly gaps: readonly Gap[];
  readonly asks: readonly Ask[];
  readonly holds: readonly Hold[];
  readonly decisions: readonly Decision[];
  readonly log: readonly LogEntry[];
}
