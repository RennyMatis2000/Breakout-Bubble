import type { RoutePing } from './model';
import type { ReviewMode } from './visible';
import type {
  AskStatus,
  CardStatus,
  CollabId,
  CollabKind,
  DecisionChoice,
  DecisionStatus,
  EvidenceKind,
  GapStatus,
  HoldItemKind,
  HoldStatus,
  IsoTime,
  LiveRoute,
  LogEffect,
  ObjectId,
  PersonaId,
  Phase,
  Route,
  ScenarioId,
  SeatId,
  SeatKind,
  Severity,
  TurnId,
  TurnKind,
  TurnStatus,
} from './types';

/** An object as one viewer may see it: its title and link only when the viewer can read it. */
export type ObjectRefView =
  | {
      readonly kind: 'object';
      readonly objectId: ObjectId;
      readonly objectKind: EvidenceKind;
      readonly title: string;
      readonly url: string;
    }
  | { readonly kind: 'private' };

/** The signed-in person looking at the panel. */
export interface ViewerView {
  readonly accountId: string;
  /** The seat the viewer acts as; a demo initiator switches between both personas. */
  readonly actingAs: SeatId | null;
}

/** One seat as the panel shows it. */
export interface SeatView {
  readonly seat: SeatId;
  readonly kind: SeatKind;
  readonly displayName: string;
  readonly persona: PersonaId | null;
  readonly domain: string | null;
  /** The viewer may act as this seat. */
  readonly actable: boolean;
  /** Whether the seat's agent has its person's card; the panel says when it has none and why. Null until the seat's lens is read. */
  readonly cardStatus: CardStatus | null;
}

/** One breakout on the work item, for the panel's list. */
export interface BreakoutSummary {
  readonly collabId: CollabId;
  readonly phase: Phase;
  readonly version: number;
  readonly kind: CollabKind;
  readonly replayed: boolean;
  readonly seatNames: Readonly<Record<SeatId, string>>;
  readonly createdAt: IsoTime;
}

/** The site's daily breakout starts; a Retry takes one too. */
export interface BudgetView {
  readonly startsPerDay: number;
  readonly startsLeft: number;
  /** The next 00:00 UTC. */
  readonly resetsAt: IsoTime;
}

/** One turn as the panel shows it. */
export interface TurnView {
  readonly turnId: TurnId;
  readonly seat: SeatId | null;
  readonly kind: TurnKind;
  readonly status: TurnStatus;
  readonly attempts: number;
  readonly route: Route | null;
  readonly errorCode: string | null;
  /** Set on a failed turn: Retry is allowed now, or from `availableAt` when the day's starts are spent. */
  readonly retry: { readonly allowed: boolean; readonly availableAt: IsoTime | null } | null;
  /** Set while the turn waits for the free quota, which resets at 00:00 UTC. */
  readonly quota: { readonly waitingSince: IsoTime; readonly resumesAt: IsoTime } | null;
  /** The viewer may open "What this agent could see" for this turn. */
  readonly canSeeInputs: boolean;
}

/** The hold on an item and what its owner may do. */
export interface HoldView {
  readonly status: HoldStatus;
  /** Shown to the owner only; a share cannot be recalled. */
  readonly canShare: boolean;
  readonly canDecline: boolean;
}

/** Content that crosses: shown only when the viewer may see it, otherwise only as withheld. */
export type CrossingView<T> =
  ({ readonly visibility: 'visible' } & T) | { readonly visibility: 'withheld' };

/** One claim of a revealed position. */
export type ClaimView = { readonly id: string; readonly hold: HoldView | null } & CrossingView<{
  readonly text: string;
  readonly citations: readonly ObjectRefView[];
}>;

/** A revealed position's stance: it crosses like a claim, and its `id` (as in `A:stance`) is its `hold` row's claim item id. */
export type StanceView = { readonly id: string; readonly hold: HoldView | null } & CrossingView<{
  readonly text: string;
}>;

/** One revealed position. */
export interface PositionView {
  readonly seat: SeatId;
  readonly stance: StanceView;
  readonly claims: readonly ClaimView[];
  readonly sealedAt: IsoTime;
}

/** One answer to an ask, attached to the gap that asked it. */
export type AnswerView = { readonly askId: string; readonly hold: HoldView | null } & CrossingView<{
  readonly text: string;
  readonly citations: readonly ObjectRefView[];
}>;

/** One gap; `raisedBy` is its "caught by" badge. */
export type GapView = {
  readonly id: string;
  readonly raisedBy: SeatId;
  readonly status: GapStatus;
  readonly dismissedReason: string | null;
  readonly canDismiss: boolean;
  readonly hold: HoldView | null;
  readonly answers: readonly AnswerView[];
} & CrossingView<{
  readonly targetClaimId: string;
  readonly text: string;
  readonly citations: readonly ObjectRefView[];
  readonly severity: Severity;
  readonly needsJudgement: boolean;
}>;

/** One ask between the agents. */
export interface AskView {
  readonly id: string;
  readonly fromSeat: SeatId;
  readonly toSeat: SeatId;
  readonly gapId: string | null;
  readonly status: AskStatus;
  readonly question: CrossingView<{ readonly text: string }>;
}

/** One decision card. */
export interface DecisionView {
  readonly id: string;
  readonly title: string;
  readonly owner: {
    readonly seat: SeatId | null;
    readonly displayName: string;
    readonly isViewer: boolean;
  };
  readonly positions: Readonly<Record<SeatId, string>>;
  readonly gapIds: readonly string[];
  readonly status: DecisionStatus;
  readonly choice: DecisionChoice | null;
  readonly ownText: string | null;
  readonly decidedBy: string | null;
  readonly decidedAt: IsoTime | null;
  readonly reassignedFrom: string | null;
  readonly reopenReason: string | null;
  readonly canDecide: boolean;
  readonly canReassign: boolean;
  /** The participant who did not decide may press "I disagree" on a closed breakout. */
  readonly canReopen: boolean;
}

/** One brief item; a withheld item's readers do not include both people. */
export interface BriefItemView {
  readonly object: ObjectRefView;
  readonly status: 'proposed' | 'removed' | 'approved' | 'withheld';
  readonly linkedToWorkItem: boolean;
}

/** The echo check at the reveal. */
export interface EchoView {
  readonly detected: boolean;
  readonly mode: ReviewMode;
}

/** The Confluence decision page. */
export type PageView =
  | { readonly status: 'pending' }
  | { readonly status: 'published'; readonly url: string; readonly version: number }
  | { readonly status: 'skipped' };

/** What every panel view carries. */
export interface PanelBase {
  readonly workItemKey: string;
  readonly viewer: ViewerView;
  readonly breakouts: readonly BreakoutSummary[];
  readonly budget: BudgetView;
}

/** The panel when no breakout is selected. */
export interface NoBreakoutView extends PanelBase {
  readonly phase: 'none';
  readonly start: {
    readonly allowed: boolean;
    readonly blockedBy: 'budget-spent' | null;
    readonly personas: readonly { readonly persona: PersonaId; readonly displayName: string }[];
  };
}

/** What every view of one breakout carries. */
export interface CollabBase extends PanelBase {
  readonly collabId: CollabId;
  readonly version: number;
  readonly kind: CollabKind;
  readonly replayed: boolean;
  readonly scenarioId: ScenarioId | null;
  readonly initiatorSeat: SeatId;
  readonly seats: Readonly<Record<SeatId, SeatView>>;
  readonly createdAt: IsoTime;
  readonly turns: readonly TurnView[];
  readonly canWithdraw: boolean;
  /** Offered on a demo breakout while a turn waits for the free quota. */
  readonly canWatchReplay: boolean;
  readonly canSeeLog: boolean;
}

/** A real breakout waiting for the invitee. */
export interface InvitedView extends CollabBase {
  readonly phase: 'invited';
  readonly canAccept: boolean;
  readonly canDecline: boolean;
}

/** The invitee declined; an end state. */
export interface DeclinedView extends CollabBase {
  readonly phase: 'declined';
}

/** The initiator withdrew; an end state. */
export interface WithdrawnView extends CollabBase {
  readonly phase: 'withdrawn';
}

/** What every view from the brief on carries. */
export interface BriefedBase extends CollabBase {
  readonly workItem: ObjectRefView;
  readonly brief: readonly BriefItemView[];
}

/** The initiator removes items and approves the brief. */
export interface BriefingView extends BriefedBase {
  readonly phase: 'briefing';
  readonly canEditBrief: boolean;
  readonly canApprove: boolean;
}

/** Both agents write sealed positions; nobody sees one before the reveal. */
export interface SealingView extends BriefedBase {
  readonly phase: 'sealing';
  readonly sealed: Readonly<Record<SeatId, boolean>>;
}

/** What every view from the reveal on carries. */
export interface RevealedBase extends BriefedBase {
  readonly revealedAt: IsoTime;
  readonly echo: EchoView;
  readonly positions: Readonly<Record<SeatId, PositionView>>;
  readonly gaps: readonly GapView[];
  readonly asks: readonly AskView[];
}

/** The agents review each other and ask. */
export interface ReviewingView extends RevealedBase {
  readonly phase: 'reviewing';
}

/** Decisions wait on their owners. */
export interface EscalatedView extends RevealedBase {
  readonly phase: 'escalated';
  readonly decisions: readonly DecisionView[];
}

/** The decision page is being written. */
export interface RecordingView extends RevealedBase {
  readonly phase: 'recording';
  readonly decisions: readonly DecisionView[];
  readonly page: PageView;
}

/** The breakout is recorded. */
export interface ClosedView extends RevealedBase {
  readonly phase: 'closed';
  readonly decisions: readonly DecisionView[];
  readonly page: PageView;
  readonly closedAt: IsoTime;
}

/** The issue panel's view model for one viewer, one per phase. */
export type PanelView =
  | NoBreakoutView
  | InvitedView
  | DeclinedView
  | WithdrawnView
  | BriefingView
  | SealingView
  | ReviewingView
  | EscalatedView
  | RecordingView
  | ClosedView;

/** One object that went into a turn's prompt: its kind always, so card and memory items are labelled, and its title and link only when the viewer can read it. */
export interface SeenObjectView {
  readonly kind: EvidenceKind;
  readonly object: ObjectRefView;
}

/** "What this agent could see": the objects that went into one turn's prompt after trimming, the card and memory first. */
export interface AgentView {
  readonly collabId: CollabId;
  readonly turnId: TurnId;
  readonly seat: SeatId | null;
  readonly kind: TurnKind;
  readonly route: Route | null;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly objects: readonly SeenObjectView[];
}

/** One audit log entry as one viewer may see it. */
export interface LogEntryView {
  readonly id: number;
  readonly at: IsoTime;
  readonly actor: string;
  readonly effect: LogEffect;
  readonly objects: readonly ObjectRefView[];
  readonly refId: string | null;
}

/** The audit log in `(at, id)` order. */
export interface LogView {
  readonly collabId: CollabId;
  readonly entries: readonly LogEntryView[];
}

/** What a breakout waits for next. */
export type NextStep = 'accept' | 'approve-brief' | 'agents' | 'decisions' | 'recording' | 'none';

/** A breakout's phase, for the Rovo action that reads it. */
export interface PhaseSummary {
  readonly collabId: CollabId;
  readonly workItemKey: string;
  readonly phase: Phase;
  readonly version: number;
  readonly kind: CollabKind;
  readonly replayed: boolean;
  readonly seatNames: Readonly<Record<SeatId, string>>;
  readonly next: NextStep;
}

/** A decision waiting on one account, for the Rovo action that lists them. */
export interface WaitingDecisionSummary {
  readonly collabId: CollabId;
  readonly workItemKey: string;
  readonly decisionId: string;
  readonly title: string;
  readonly since: IsoTime;
}

/** A content-free notice; the panel re-reads through a resolver. */
export interface CollabNotice {
  readonly collabId: CollabId;
  readonly phase: Phase;
  readonly version: number;
}

/** A subscribe-only Realtime token for one collab's channel. */
export interface RealtimeSubscription {
  readonly channel: string;
  readonly token: string;
  readonly expiresAt: IsoTime;
}

/** Confluence and model-route connectivity, for the admin page. */
export interface ConnectivityView {
  readonly confluence: 'connected' | 'not-installed' | 'error';
  readonly routes: readonly RoutePing[];
  /** The check set every turn runs on, from the model adapter's ping; the page names it, and null means the live routes answer. */
  readonly activeCheckSet: string | null;
  readonly checkedAt: IsoTime;
}

/** What one setup run did for one scenario. */
export interface ScenarioSetupView {
  readonly scenarioId: ScenarioId;
  readonly title: string;
  readonly workItemKey: string | null;
  readonly created: number;
  readonly unchanged: number;
}

/** The admin page's view model. */
export interface SetupView {
  readonly canSetUp: boolean;
  readonly lastRun: {
    readonly ranAt: IsoTime;
    readonly scenarios: readonly ScenarioSetupView[];
  } | null;
  readonly connectivity: ConnectivityView | null;
}

/** One row of the measured baseline comparison. */
export interface MeasuredRow {
  readonly scenarioId: ScenarioId;
  readonly arm: 'breakout-bubble' | 'single-agent';
  readonly runs: number;
  readonly plantedGaps: number;
  readonly meanGapsCaught: number;
  readonly meanTokens: number;
  readonly route: LiveRoute;
  readonly model: string;
}

/** The measured comparison shown on demo breakouts. */
export interface MeasuredComparisonView {
  readonly measuredAt: IsoTime | null;
  readonly rows: readonly MeasuredRow[];
}

/** An item a hold covers, as a command names it. */
export interface HoldItemRef {
  readonly itemKind: HoldItemKind;
  readonly itemId: string;
}
