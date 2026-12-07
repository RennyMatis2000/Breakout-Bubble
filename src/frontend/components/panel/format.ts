import type {
  BreakoutSummary,
  BriefingView,
  CardStatus,
  CollabId,
  CollabNotice,
  CommandError,
  EvidenceKind,
  HoldStatus,
  PanelView,
  Phase,
  SealingView,
  SeatId,
  SeatView,
  SeenObjectView,
  Severity,
  TurnStatus,
  TurnView,
} from '../../../domain';

/** Supported Atlassian UI Kit `Lozenge` appearance tokens used by the panel. */
export type LozengeAppearance =
  | 'default'
  | 'inprogress'
  | 'moved'
  | 'new'
  | 'removed'
  | 'success'
  | 'warning'
  | 'danger'
  | 'information'
  | 'neutral'
  | 'discovery';

/** Stage item shape accepted by UI Kit `ProgressTracker`. */
export interface PhaseStage {
  readonly id: string;
  readonly label: string;
  readonly percentageComplete: number;
  readonly status: 'unvisited' | 'current' | 'visited' | 'disabled';
}

const terminalPhases = new Set<Phase>(['declined', 'withdrawn', 'closed']);
const liveTrackablePhases = new Set<Phase>([
  'invited',
  'briefing',
  'sealing',
  'reviewing',
  'escalated',
  'recording',
  'closed',
]);
const knownPhases = new Set<string>([
  'invited',
  'declined',
  'withdrawn',
  'briefing',
  'sealing',
  'reviewing',
  'escalated',
  'recording',
  'closed',
]);

const mainJourney: readonly { readonly id: Phase; readonly label: string }[] = [
  { id: 'briefing', label: 'Brief' },
  { id: 'sealing', label: 'Seal' },
  { id: 'reviewing', label: 'Review' },
  { id: 'escalated', label: 'Decide' },
  { id: 'recording', label: 'Record' },
  { id: 'closed', label: 'Closed' },
];

/** Semantic lozenge appearance for a breakout phase (including `none`). */
export const phaseAppearance = (phase: Phase | 'none'): LozengeAppearance => {
  switch (phase) {
    case 'none':
      return 'neutral';
    case 'invited':
      return 'new';
    case 'briefing':
      return 'information';
    case 'sealing':
    case 'reviewing':
    case 'recording':
      return 'inprogress';
    case 'escalated':
      return 'warning';
    case 'closed':
      return 'success';
    case 'declined':
    case 'withdrawn':
      return 'removed';
  }
};

/** One-line guidance describing the selected phase. */
export const phaseGuidance = (view: PanelView): string => {
  switch (view.phase) {
    case 'none':
      return view.start.allowed
        ? 'Start a breakout with Alex, Sam or a teammate.'
        : `Daily breakout limit reached. Resets at ${formatUtcTime(view.budget.resetsAt)}.`;
    case 'invited':
      return `${view.seats.B.displayName} is invited.`;
    case 'declined':
      return 'The invitation was declined.';
    case 'withdrawn':
      return 'The breakout was withdrawn.';
    case 'briefing':
      return briefSummaryLine(view);
    case 'sealing':
      return sealedSummaryLine(view);
    case 'reviewing':
      return `Gaps: ${view.gaps.length}. Asks: ${view.asks.length}.`;
    case 'escalated':
      return decisionsSummaryLine(view.decisions);
    case 'recording':
      return 'The decision page is being written.';
    case 'closed':
      return view.page.status === 'published'
        ? `Recorded in Confluence, version ${view.page.version}.`
        : 'Closed without a Confluence page (Confluence not connected).';
  }
};

/** Exact brief summary line shared with smoke and E2E checks. */
export const briefSummaryLine = (view: Pick<BriefingView, 'brief'>): string => {
  const withheld = view.brief.filter((item) => item.status === 'withheld').length;
  return `Brief: ${view.brief.length} items, ${withheld} withheld.`;
};

/** Exact sealed-round status line shared with E2E checks. */
export const sealedSummaryLine = (view: Pick<SealingView, 'seats' | 'sealed'>): string =>
  `Sealed: ${view.seats.A.displayName} ${view.sealed.A ? 'yes' : 'not yet'}, ${view.seats.B.displayName} ${view.sealed.B ? 'yes' : 'not yet'}.`;

/** Exact decisions summary line shared with smoke checks. */
export const decisionsSummaryLine = (decisions: readonly { readonly status: string }[]): string => {
  const open = decisions.filter((decision) => decision.status !== 'decided').length;
  return `Decisions: ${decisions.length}, ${open} open.`;
};

/** Exact agent card status phrase for a seat (`<name>: <cardLine>`). */
export const cardStatusLine = (displayName: string, status: CardStatus | null): string => {
  switch (status) {
    case 'present':
      return `${displayName}: agent card present.`;
    case 'missing':
      return `${displayName}: no agent card.`;
    case 'no_confluence':
      return `${displayName}: no agent card, since Confluence is not connected.`;
    case null:
      return `${displayName}: agent card not read yet.`;
  }
};

/** Status subtitle for an external MCP seat (`null` for persona or built-in account seats). */
export const mcpSeatStatusLine = (
  seat: Pick<SeatView, 'kind' | 'displayName'>,
  sealed: boolean | null,
): string | null => {
  if (seat.kind !== 'mcp') return null;
  if (sealed === false) {
    return `${seat.displayName}: waiting for external MCP client to submit sealed position.`;
  }
  if (sealed === true) {
    return `${seat.displayName}: external MCP position sealed (review runs on app models).`;
  }
  return `${seat.displayName}: external MCP seat (position submitted by outside client; review runs on app models).`;
};

/** Sealing-phase guidance listing any external MCP seats still waiting to submit a position. */
export const mcpSealingNotice = (view: Pick<SealingView, 'seats' | 'sealed'>): string | null => {
  const pending = (['A', 'B'] as const).filter(
    (seatId) => view.seats[seatId].kind === 'mcp' && !view.sealed[seatId],
  );
  if (pending.length === 0) return null;
  const names = pending.map((seatId) => `${view.seats[seatId].displayName} (Seat ${seatId})`);
  return `Waiting for external MCP submission from ${names.join(' and ')}. No built-in position turn runs for an MCP seat; connect your MCP client to call get-seat-visible-view and submit-seat-position.`;
};

/** Semantic lozenge appearance for a turn status. */
export const turnAppearance = (status: TurnStatus): LozengeAppearance => {
  switch (status) {
    case 'queued':
      return 'default';
    case 'running':
      return 'inprogress';
    case 'done':
      return 'success';
    case 'failed':
      return 'danger';
    case 'waiting_quota':
      return 'warning';
  }
};

/** Human-readable turn status label. */
export const turnStatusLabel = (status: TurnStatus): string =>
  status === 'waiting_quota' ? 'waiting quota' : status;

/** Semantic lozenge appearance for gap severity. */
export const severityAppearance = (severity: Severity): LozengeAppearance => {
  switch (severity) {
    case 'high':
      return 'danger';
    case 'medium':
      return 'warning';
    case 'low':
      return 'default';
  }
};

/** Semantic lozenge appearance for a crossing hold status. */
export const holdAppearance = (status: HoldStatus): LozengeAppearance => {
  switch (status) {
    case 'held':
      return 'warning';
    case 'shared':
      return 'information';
    case 'declined':
    case 'expired':
      return 'neutral';
  }
};

/** Semantic lozenge appearance for an evidence kind tag. */
export const evidenceKindAppearance = (kind: EvidenceKind): LozengeAppearance => {
  switch (kind) {
    case 'card':
      return 'discovery';
    case 'memory':
      return 'new';
    case 'work_item':
      return 'inprogress';
    case 'page':
      return 'information';
    case 'comment':
      return 'default';
  }
};

/** Exact line shown inside "What this agent could see", matching E2E assertions. */
export const seenObjectLine = (item: SeenObjectView): string =>
  `${item.kind}: ${item.object.kind === 'object' ? item.object.title : 'private object'}`;

/** Exact button label for inspecting a turn's prompt inputs. */
export const turnInputsButtonLabel = (
  seatNames: Readonly<Record<SeatId, string>>,
  turn: Pick<TurnView, 'seat' | 'kind'>,
): string => {
  const seatName = turn.seat === null ? 'Agent' : seatNames[turn.seat];
  return `What ${seatName} could see (${turn.kind})`;
};

/** Exact label for a breakout selector button. */
export const breakoutButtonLabel = (
  breakout: Pick<BreakoutSummary, 'phase' | 'replayed'>,
): string => `${breakout.phase}${breakout.replayed ? ' (recorded run)' : ''}`;

/** Builds the 6-stage `ProgressTracker` model for non-aborted phases. */
export const buildPhaseStages = (phase: Phase): PhaseStage[] | null => {
  if (phase === 'declined' || phase === 'withdrawn') return null;
  if (phase === 'invited') {
    return [
      { id: 'invited', label: 'Invite', percentageComplete: 0, status: 'current' },
      ...mainJourney.map((stage) => ({
        id: stage.id,
        label: stage.label,
        percentageComplete: 0,
        status: 'unvisited' as const,
      })),
    ];
  }
  const activeIndex = mainJourney.findIndex((stage) => stage.id === phase);
  return mainJourney.map((stage, index) => {
    if (phase === 'closed' || index < activeIndex) {
      return {
        id: stage.id,
        label: stage.label,
        percentageComplete: index < mainJourney.length - 1 ? 100 : 0,
        status: phase === 'closed' && index === activeIndex ? 'current' : 'visited',
      };
    }
    if (index === activeIndex) {
      return { id: stage.id, label: stage.label, percentageComplete: 0, status: 'current' };
    }
    return { id: stage.id, label: stage.label, percentageComplete: 0, status: 'unvisited' };
  });
};

/** Whether the panel should hold a Realtime subscription open for a breakout phase. */
export const shouldSubscribePhase = (phase: Phase | 'none'): boolean =>
  phase !== 'none' && liveTrackablePhases.has(phase);

/** Picks an active breakout to display on first open when no `collabId` is selected yet. */
export const pickInitialCollabId = (breakouts: readonly BreakoutSummary[]): CollabId | null => {
  const active = breakouts.filter((item) => !terminalPhases.has(item.phase));
  const pool = active.length > 0 ? active : [];
  if (pool.length === 0) return null;
  const sorted = [...pool].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  return sorted[0]?.collabId ?? null;
};

/** Returns the default demo seat when opening a demo breakout with `actAs === null`. */
export const resolveDemoSeat = (view: PanelView, currentActAs: SeatId | null): SeatId | null => {
  if (view.phase === 'none' || view.kind !== 'demo') return null;
  if (currentActAs !== null && view.seats[currentActAs].actable) return currentActAs;
  if (view.seats[view.initiatorSeat].actable) return view.initiatorSeat;
  const fallback: SeatId = view.initiatorSeat === 'A' ? 'B' : 'A';
  return view.seats[fallback].actable ? fallback : null;
};

/** Parses an incoming Realtime payload (object or JSON string) into a content-free `CollabNotice`. */
export const parseRealtimeNotice = (raw: unknown): CollabNotice | null => {
  let candidate: unknown = raw;
  if (typeof raw === 'string') {
    try {
      candidate = JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  }
  if (typeof candidate !== 'object' || candidate === null) return null;
  const record = candidate as Record<string, unknown>;
  const { collabId, phase, version } = record;
  if (typeof collabId !== 'string' || collabId.trim() === '') return null;
  if (typeof phase !== 'string' || !knownPhases.has(phase)) return null;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) return null;
  return { collabId: collabId.trim(), phase: phase as Phase, version };
};

/** Computes milliseconds until a Realtime subscribe token should be renewed (60 s lead, 15 s floor). */
export const refreshDelayMs = (expiresAt: string, nowMs: number): number => {
  const expiryMs = Date.parse(expiresAt);
  if (Number.isNaN(expiryMs)) return 60_000;
  return Math.max(15_000, expiryMs - nowMs - 60_000);
};

/** Formats an ISO-8601 UTC timestamp concisely for panel captions. */
export const formatUtcTime = (iso: string): string => {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
};

/** Formats a `CommandError` into a concise user-facing banner message. */
export const formatCommandError = (error: CommandError): string =>
  error.retryAt === null
    ? error.message
    : `${error.message} Available again at ${formatUtcTime(error.retryAt)}.`;

/** Safe error message extraction for caught bridge rejections. */
export const errorTextOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);
