import type {
  AgentView,
  AskView,
  BreakoutSummary,
  BriefItemView,
  ClaimView,
  CollabBase,
  CollabId,
  CommandResult,
  DecisionView,
  EvidenceKind,
  GapView,
  HoldView,
  IsoTime,
  LogView,
  ObjectId,
  ObjectRefView,
  PanelBase,
  PanelView,
  Phase,
  PhaseSummary,
  PositionView,
  QueryResult,
  RevealedBase,
  SeatId,
  SeatView,
  SeenObjectView,
  SetupView,
  TurnView,
  WaitingDecisionSummary,
} from '../domain';
import type { Actor, EngineApi } from '../engine';

/** The scripted breakouts, one per phase, plus a replayed run. */
export const scriptedCollabs = {
  invited: 'fake-invited',
  declined: 'fake-declined',
  withdrawn: 'fake-withdrawn',
  briefing: 'fake-briefing',
  sealing: 'fake-sealing',
  reviewing: 'fake-reviewing',
  escalated: 'fake-escalated',
  recording: 'fake-recording',
  closed: 'fake-closed',
  replay: 'fake-replay',
} as const satisfies Record<Phase | 'replay', CollabId>;

type ScriptedKey = keyof typeof scriptedCollabs;

const phaseOf = (key: ScriptedKey): Phase => (key === 'replay' ? 'reviewing' : key);
const keyOf = (collabId: CollabId): ScriptedKey | undefined =>
  (Object.keys(scriptedCollabs) as ScriptedKey[]).find((key) => scriptedCollabs[key] === collabId);
const isReal = (key: ScriptedKey): boolean =>
  key === 'invited' || key === 'declined' || key === 'withdrawn';
const versionOf = (key: ScriptedKey): number =>
  ({
    invited: 1,
    declined: 2,
    withdrawn: 2,
    briefing: 1,
    sealing: 2,
    reviewing: 3,
    escalated: 4,
    recording: 5,
    closed: 6,
    replay: 3,
  })[key];

const at = (minute: number): IsoTime => new Date(Date.UTC(2026, 11, 5, 9, minute)).toISOString();

const ref = (
  objectId: ObjectId,
  objectKind: EvidenceKind,
  title: string,
  url: string,
): ObjectRefView => ({ kind: 'object', objectId, objectKind, title, url });

const workItemRef = (workItemKey: string): ObjectRefView =>
  ref(
    `jira:${workItemKey}`,
    'work_item',
    'Sync sidebar settings across devices',
    `/browse/${workItemKey}`,
  );

const prd = ref(
  'confluence:1001',
  'page',
  'Settings sync: product requirements',
  '/wiki/pages/1001',
);
const conflictNotes = ref(
  'confluence:1002',
  'page',
  'Sync conflict policy notes',
  '/wiki/pages/1002',
);
const loadTicket = ref('jira:SYNC-7', 'work_item', 'Settings endpoint load test', '/browse/SYNC-7');
const retro = ref('confluence:1003', 'page', 'Sync incidents retro', '/wiki/pages/1003');
const privateObject: ObjectRefView = { kind: 'private' };

const privateTo = (owner: SeatId, actor: Actor): ObjectRefView =>
  actor.actAs === owner ? retro : privateObject;

const heldBy = (owner: SeatId, actor: Actor): HoldView => ({
  status: 'held',
  canShare: actor.actAs === owner,
  canDecline: actor.actAs === owner,
});

const seen = (object: ObjectRefView): SeenObjectView => ({
  kind: object.kind === 'object' ? object.objectKind : 'page',
  object,
});

const personal: Readonly<Record<SeatId, readonly ObjectRefView[]>> = {
  A: [
    ref('confluence:2001', 'card', "Alex's agent card", '/wiki/pages/2001'),
    ref('history:alex-offline-mode', 'memory', 'Ship offline mode behind a flag', '/browse/SYNC-2'),
    ref('history:alex-pricing', 'memory', 'Keep the pricing page this quarter', '/browse/SYNC-3'),
  ],
  B: [
    ref('confluence:2002', 'card', "Sam's agent card", '/wiki/pages/2002'),
    ref('history:sam-rate-limits', 'memory', 'Rate-limit the public API per key', '/browse/SYNC-2'),
    ref(
      'history:sam-db-split',
      'memory',
      'Move settings out of the user database',
      '/browse/SYNC-4',
    ),
  ],
};

const lensOf = (seat: SeatId, workItemKey: string, actor: Actor): readonly SeenObjectView[] =>
  [
    ...personal[seat],
    workItemRef(workItemKey),
    ...(seat === 'A' ? [prd, conflictNotes, privateTo('A', actor)] : [conflictNotes, loadTicket]),
  ].map(seen);

const turn = (
  actor: Actor,
  partial: Partial<TurnView> & Pick<TurnView, 'turnId' | 'kind' | 'status'>,
): TurnView => ({
  seat: null,
  attempts: partial.status === 'queued' ? 0 : 1,
  route: partial.status === 'queued' ? null : 'cloudflare',
  errorCode: null,
  retry: null,
  quota: null,
  canSeeInputs: partial.status === 'done' && actor.actAs !== null,
  ...partial,
});

const sharedClaim = (id: string, text: string, citations: readonly ObjectRefView[]): ClaimView => ({
  id,
  hold: null,
  visibility: 'visible',
  text,
  citations,
});

/** An `EngineApi` that returns a scripted view for every phase, so the screens and resolvers run before the engine exists. */
export class FakeEngine implements EngineApi {
  private readonly startsPerDay: number;

  constructor(startsPerDay = 3) {
    this.startsPerDay = startsPerDay;
  }

  /** The admin page's view after one setup run, with both routes answering and the check set `held-answer` active, so the page shows that every turn runs on it. */
  setup(): Promise<SetupView> {
    return Promise.resolve({
      canSetUp: true,
      lastRun: {
        ranAt: at(0),
        scenarios: [
          {
            scenarioId: 'settings-sync',
            title: 'Settings sync',
            workItemKey: 'KAN-1',
            created: 9,
            unchanged: 0,
          },
          {
            scenarioId: 'api-v1-retirement',
            title: 'Retiring API v1',
            workItemKey: 'KAN-2',
            created: 8,
            unchanged: 0,
          },
          {
            scenarioId: 'release-go-no-go',
            title: 'Release go/no-go',
            workItemKey: 'KAN-3',
            created: 8,
            unchanged: 0,
          },
        ],
      },
      connectivity: {
        confluence: 'connected',
        routes: [
          { route: 'cloudflare', ok: true, latencyMs: 820, error: null },
          { route: 'groq', ok: true, latencyMs: 410, error: null },
        ],
        activeCheckSet: 'held-answer',
        checkedAt: at(1),
      },
    });
  }

  private base(workItemKey: string, actor: Actor): PanelBase {
    const breakouts: BreakoutSummary[] = (Object.keys(scriptedCollabs) as ScriptedKey[]).map(
      (key) => ({
        collabId: scriptedCollabs[key],
        phase: phaseOf(key),
        version: versionOf(key),
        kind: isReal(key) ? 'real' : 'demo',
        replayed: key === 'replay',
        seatNames: isReal(key) ? { A: 'You', B: 'Invited teammate' } : { A: 'Alex', B: 'Sam' },
        createdAt: at(0),
      }),
    );
    return {
      workItemKey,
      viewer: { accountId: actor.accountId, actingAs: actor.actAs },
      breakouts,
      budget: {
        startsPerDay: this.startsPerDay,
        startsLeft: 2,
        resetsAt: '2026-12-06T00:00:00.000Z',
      },
    };
  }

  private seats(key: ScriptedKey, actor: Actor): Readonly<Record<SeatId, SeatView>> {
    if (isReal(key)) {
      return {
        A: {
          seat: 'A',
          kind: 'account',
          displayName: 'You',
          persona: null,
          domain: null,
          actable: actor.actAs !== 'B',
          cardStatus: key === 'invited' ? 'missing' : 'no_confluence',
        },
        B: {
          seat: 'B',
          kind: 'account',
          displayName: 'Invited teammate',
          persona: null,
          domain: null,
          actable: actor.actAs === 'B',
          cardStatus: null,
        },
      };
    }
    return {
      A: {
        seat: 'A',
        kind: 'persona',
        displayName: 'Alex',
        persona: 'alex',
        domain: 'product',
        actable: true,
        cardStatus: 'present',
      },
      B: {
        seat: 'B',
        kind: 'persona',
        displayName: 'Sam',
        persona: 'sam',
        domain: 'backend',
        actable: true,
        cardStatus: 'present',
      },
    };
  }

  private collabBase(
    key: ScriptedKey,
    workItemKey: string,
    actor: Actor,
    turns: readonly TurnView[],
  ): CollabBase {
    return {
      ...this.base(workItemKey, actor),
      collabId: scriptedCollabs[key],
      version: versionOf(key),
      kind: isReal(key) ? 'real' : 'demo',
      replayed: key === 'replay',
      scenarioId: isReal(key) ? null : 'settings-sync',
      initiatorSeat: 'A',
      seats: this.seats(key, actor),
      createdAt: at(0),
      turns,
      canWithdraw: (key === 'invited' || key === 'briefing') && actor.actAs === 'A',
      canWatchReplay: key === 'sealing' && actor.actAs !== null,
      canSeeLog: (!isReal(key) || key === 'invited') && actor.actAs !== null,
    };
  }

  private brief(status: BriefItemView['status'], actor: Actor): readonly BriefItemView[] {
    return [
      { object: prd, status, linkedToWorkItem: true },
      { object: conflictNotes, status, linkedToWorkItem: false },
      { object: loadTicket, status: 'removed', linkedToWorkItem: false },
      { object: privateTo('A', actor), status: 'withheld', linkedToWorkItem: false },
    ];
  }

  private revealed(key: ScriptedKey, workItemKey: string, actor: Actor): RevealedBase {
    const route = key === 'replay' ? 'replay' : 'cloudflare';
    const ownerSees = actor.actAs === 'A';
    const turns: TurnView[] = [
      turn(actor, {
        turnId: `${scriptedCollabs[key]}:position:A`,
        seat: 'A',
        kind: 'position',
        status: 'done',
        route,
      }),
      turn(actor, {
        turnId: `${scriptedCollabs[key]}:position:B`,
        seat: 'B',
        kind: 'position',
        status: 'done',
        route,
      }),
      turn(actor, {
        turnId: `${scriptedCollabs[key]}:review:A`,
        seat: 'A',
        kind: 'review',
        status: 'done',
        route,
      }),
      key === 'reviewing'
        ? turn(actor, {
            turnId: `${scriptedCollabs[key]}:review:B`,
            seat: 'B',
            kind: 'review',
            status: 'failed',
            attempts: 2,
            errorCode: 'invalid-output',
            retry: { allowed: actor.actAs !== null, availableAt: null },
          })
        : turn(actor, {
            turnId: `${scriptedCollabs[key]}:review:B`,
            seat: 'B',
            kind: 'review',
            status: 'done',
            route,
          }),
      turn(actor, {
        turnId: `${scriptedCollabs[key]}:answer:A:0`,
        seat: 'A',
        kind: 'answer',
        status: 'done',
        route,
      }),
    ];
    const positions: Record<SeatId, PositionView> = {
      A: {
        seat: 'A',
        stance: 'Ship settings sync this release behind a flag',
        sealedAt: at(4),
        claims: [
          sharedClaim('A:0', 'The requirements ask for sync in this release.', [prd]),
          ownerSees
            ? {
                id: 'A:1',
                hold: heldBy('A', actor),
                visibility: 'visible',
                text: 'Two sync incidents last quarter came from silent overwrites.',
                citations: [retro],
              }
            : { id: 'A:1', hold: heldBy('A', actor), visibility: 'withheld' },
        ],
      },
      B: {
        seat: 'B',
        stance: 'Hold sync until a conflict policy exists',
        sealedAt: at(5),
        claims: [
          sharedClaim('B:0', 'Two devices editing at once overwrite each other without a policy.', [
            conflictNotes,
          ]),
          sharedClaim('B:1', 'The settings endpoint has no load test yet.', [
            workItemRef(workItemKey),
          ]),
        ],
      },
    };
    const gaps: GapView[] = [
      {
        id: `${scriptedCollabs[key]}:gap:B:0`,
        raisedBy: 'B',
        status: 'open',
        dismissedReason: null,
        canDismiss: key === 'escalated' && actor.actAs === 'B',
        hold: null,
        answers: [
          {
            askId: `${scriptedCollabs[key]}:ask:B:0`,
            hold: null,
            visibility: 'visible',
            text: 'A last-write-wins rule is in the notes, but nobody signed it off.',
            citations: [conflictNotes],
          },
        ],
        visibility: 'visible',
        targetClaimId: 'A:0',
        text: 'The plan says nothing about two devices editing the same setting.',
        citations: [conflictNotes],
        severity: 'high',
        needsJudgement: true,
      },
      {
        id: `${scriptedCollabs[key]}:gap:A:0`,
        raisedBy: 'A',
        status: 'open',
        dismissedReason: null,
        canDismiss: false,
        hold: heldBy('A', actor),
        answers: [],
        ...(ownerSees
          ? {
              visibility: 'visible',
              targetClaimId: 'B:1',
              text: 'The load test plan ignores the peak sync traffic the retro measured.',
              citations: [retro],
              severity: 'medium',
              needsJudgement: false,
            }
          : { visibility: 'withheld' }),
      },
    ];
    const asks: AskView[] = [
      {
        id: `${scriptedCollabs[key]}:ask:B:0`,
        fromSeat: 'B',
        toSeat: 'A',
        gapId: `${scriptedCollabs[key]}:gap:B:0`,
        status: 'answered',
        question: {
          visibility: 'visible',
          text: 'Which conflict rule does the product plan assume?',
        },
      },
      {
        id: `${scriptedCollabs[key]}:ask:A:0`,
        fromSeat: 'A',
        toSeat: 'B',
        gapId: null,
        status: 'withheld',
        question: ownerSees
          ? {
              visibility: 'visible',
              text: 'Was the endpoint load-tested at the peak the retro saw?',
            }
          : { visibility: 'withheld' },
      },
    ];
    return {
      ...this.collabBase(key, workItemKey, actor, turns),
      workItem: workItemRef(workItemKey),
      brief: this.brief('approved', actor),
      revealedAt: at(6),
      echo: { detected: key === 'replay', mode: key === 'replay' ? 'devils-advocate' : 'normal' },
      positions,
      gaps,
      asks,
    };
  }

  private decisions(key: ScriptedKey, actor: Actor): readonly DecisionView[] {
    const decided = key === 'recording' || key === 'closed';
    const stance: DecisionView = {
      id: `${scriptedCollabs[key]}:decision:stance`,
      title: 'Ship settings sync this release?',
      owner: { seat: 'A', displayName: 'Alex', isViewer: actor.actAs === 'A' },
      positions: {
        A: 'Ship settings sync this release behind a flag',
        B: 'Hold sync until a conflict policy exists',
      },
      gapIds: [],
      status: decided ? 'decided' : 'open',
      choice: decided ? 'A' : null,
      ownText: null,
      decidedBy: decided ? 'Alex' : null,
      decidedAt: decided ? at(20) : null,
      reassignedFrom: null,
      reopenReason: null,
      canDecide: !decided && actor.actAs === 'A',
      canReassign: !decided && actor.actAs === 'A',
      canReopen: key === 'closed' && actor.actAs === 'B',
    };
    const conflict: DecisionView = {
      id: `${scriptedCollabs[key]}:decision:${scriptedCollabs[key]}:gap:B:0`,
      title: 'Which conflict rule applies when two devices edit one setting?',
      owner: { seat: 'B', displayName: 'Sam', isViewer: actor.actAs === 'B' },
      positions: { A: 'Last write wins', B: 'Ask the person to pick' },
      gapIds: [`${scriptedCollabs[key]}:gap:B:0`],
      status: 'decided',
      choice: 'own',
      ownText: 'Last write wins, with an undo for one day',
      decidedBy: 'Sam',
      decidedAt: at(18),
      reassignedFrom: null,
      reopenReason: null,
      canDecide: false,
      canReassign: false,
      canReopen: key === 'closed' && actor.actAs === 'A',
    };
    return [stance, conflict];
  }

  private view(key: ScriptedKey, workItemKey: string, actor: Actor): PanelView {
    const id = scriptedCollabs[key];
    switch (key) {
      case 'invited':
        return {
          ...this.collabBase(key, workItemKey, actor, []),
          phase: 'invited',
          canAccept: actor.actAs === 'B',
          canDecline: actor.actAs === 'B',
        };
      case 'declined':
        return { ...this.collabBase(key, workItemKey, actor, []), phase: 'declined' };
      case 'withdrawn':
        return { ...this.collabBase(key, workItemKey, actor, []), phase: 'withdrawn' };
      case 'briefing':
        return {
          ...this.collabBase(key, workItemKey, actor, []),
          workItem: workItemRef(workItemKey),
          brief: this.brief('proposed', actor),
          phase: 'briefing',
          canEditBrief: actor.actAs === 'A',
          canApprove: actor.actAs === 'A',
        };
      case 'sealing':
        return {
          ...this.collabBase(key, workItemKey, actor, [
            turn(actor, {
              turnId: `${id}:position:A`,
              seat: 'A',
              kind: 'position',
              status: 'done',
            }),
            turn(actor, {
              turnId: `${id}:position:B`,
              seat: 'B',
              kind: 'position',
              status: 'waiting_quota',
              attempts: 0,
              route: null,
              quota: { waitingSince: at(3), resumesAt: '2026-12-06T00:00:00.000Z' },
            }),
          ]),
          workItem: workItemRef(workItemKey),
          brief: this.brief('approved', actor),
          phase: 'sealing',
          sealed: { A: true, B: false },
        };
      case 'reviewing':
      case 'replay':
        return { ...this.revealed(key, workItemKey, actor), phase: 'reviewing' };
      case 'escalated':
        return {
          ...this.revealed(key, workItemKey, actor),
          phase: 'escalated',
          decisions: this.decisions(key, actor),
        };
      case 'recording': {
        const revealed = this.revealed(key, workItemKey, actor);
        return {
          ...revealed,
          turns: [
            ...revealed.turns,
            turn(actor, { turnId: `${id}:publish:5`, kind: 'publish', status: 'running' }),
          ],
          phase: 'recording',
          decisions: this.decisions(key, actor),
          page: { status: 'pending' },
        };
      }
      case 'closed':
        return {
          ...this.revealed(key, workItemKey, actor),
          phase: 'closed',
          decisions: this.decisions(key, actor),
          page: { status: 'published', url: '/wiki/pages/9001', version: 1 },
          closedAt: at(25),
        };
    }
  }

  panel(input: {
    workItemKey: string;
    collabId: CollabId | null;
    actor: Actor;
  }): Promise<PanelView> {
    const key = input.collabId === null ? undefined : keyOf(input.collabId);
    if (key === undefined) {
      return Promise.resolve({
        ...this.base(input.workItemKey, input.actor),
        phase: 'none',
        start: {
          allowed: true,
          blockedBy: null,
          personas: [
            { persona: 'alex', displayName: 'Alex' },
            { persona: 'sam', displayName: 'Sam' },
          ],
        },
      });
    }
    return Promise.resolve(this.view(key, input.workItemKey, input.actor));
  }

  agentView(input: {
    collabId: CollabId;
    turnId: string;
    actor: Actor;
  }): Promise<QueryResult<AgentView>> {
    if (keyOf(input.collabId) === undefined) return Promise.resolve(notFound());
    const seat: SeatId = input.turnId.includes(':B') ? 'B' : 'A';
    return Promise.resolve({
      ok: true,
      value: {
        collabId: input.collabId,
        turnId: input.turnId,
        seat,
        kind: 'position',
        route: input.collabId === scriptedCollabs.replay ? 'replay' : 'cloudflare',
        tokensIn: 3120,
        tokensOut: 640,
        objects: lensOf(seat, 'KAN-1', input.actor),
      },
    });
  }

  log(input: { collabId: CollabId; actor: Actor }): Promise<QueryResult<LogView>> {
    if (keyOf(input.collabId) === undefined) return Promise.resolve(notFound());
    return Promise.resolve({
      ok: true,
      value: {
        collabId: input.collabId,
        entries: [
          {
            id: 1,
            at: at(0),
            actor: 'Alex',
            effect: 'read',
            objects: [prd, conflictNotes],
            refId: null,
          },
          {
            id: 2,
            at: at(6),
            actor: 'Breakout Bubble',
            effect: 'reveal',
            objects: [],
            refId: null,
          },
          {
            id: 3,
            at: at(8),
            actor: 'Agent A',
            effect: 'hold',
            objects: [privateTo('A', input.actor)],
            refId: 'A:1',
          },
          { id: 4, at: at(9), actor: 'Agent B', effect: 'ask', objects: [], refId: 'ask:B:0' },
        ],
      },
    });
  }

  phase(input: { workItemKey: string; accountId: string }): Promise<readonly PhaseSummary[]> {
    return Promise.resolve([
      {
        collabId: scriptedCollabs.escalated,
        workItemKey: input.workItemKey,
        phase: 'escalated',
        version: versionOf('escalated'),
        kind: 'demo',
        replayed: false,
        seatNames: { A: 'Alex', B: 'Sam' },
        next: 'decisions',
      },
    ]);
  }

  waitingDecisions(): Promise<readonly WaitingDecisionSummary[]> {
    return Promise.resolve([
      {
        collabId: scriptedCollabs.escalated,
        workItemKey: 'KAN-1',
        decisionId: `${scriptedCollabs.escalated}:decision:stance`,
        title: 'Ship settings sync this release?',
        since: at(12),
      },
    ]);
  }

  openCollab(input: { other: { kind: 'persona' | 'account' } }): Promise<CommandResult> {
    return moved(input.other.kind === 'persona' ? 'briefing' : 'invited');
  }

  acceptInvite(): Promise<CommandResult> {
    return moved('briefing');
  }

  declineInvite(): Promise<CommandResult> {
    return moved('declined');
  }

  withdraw(): Promise<CommandResult> {
    return moved('withdrawn');
  }

  approveBrief(): Promise<CommandResult> {
    return moved('sealing');
  }

  share(): Promise<CommandResult> {
    return moved('reviewing');
  }

  decline(): Promise<CommandResult> {
    return moved('reviewing');
  }

  decide(): Promise<CommandResult> {
    return moved('recording');
  }

  dismissGap(): Promise<CommandResult> {
    return moved('escalated');
  }

  reassign(): Promise<CommandResult> {
    return moved('escalated');
  }

  reopen(): Promise<CommandResult> {
    return moved('escalated');
  }

  retryTurn(): Promise<CommandResult> {
    return moved('reviewing');
  }

  openReplay(): Promise<CommandResult> {
    return moved('replay');
  }
}

const moved = (key: ScriptedKey): Promise<CommandResult> =>
  Promise.resolve({
    ok: true,
    collabId: scriptedCollabs[key],
    phase: phaseOf(key),
    version: versionOf(key),
  });

const notFound = <T>(): QueryResult<T> => ({
  ok: false,
  error: { code: 'not-found', message: 'No scripted breakout has this id.', retryAt: null },
});
