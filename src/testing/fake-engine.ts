import type {
  AccountId,
  AgentView,
  AnswerView,
  AskView,
  BreakoutSummary,
  BriefItemView,
  ClaimView,
  CollabBase,
  CollabId,
  CommandError,
  CommandResult,
  CrossingView,
  DecisionView,
  EvidenceKind,
  GapView,
  HoldItemRef,
  HoldView,
  IsoTime,
  LogEffect,
  LogEntryView,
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
  StanceView,
  TurnId,
  TurnView,
  VisibleView,
  WaitingDecisionSummary,
} from '../domain';
import type { Actor, CollabInput, EngineApi } from '../engine';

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

/** The accounts holding the real scripts' seats: the initiator in A and the invitee in B. */
export const scriptedAccounts = {
  A: 'account-initiator',
  B: 'account-invitee',
} as const satisfies Record<SeatId, AccountId>;

type ScriptedKey = keyof typeof scriptedCollabs;

const phaseOf = (key: ScriptedKey): Phase => (key === 'replay' ? 'reviewing' : key);
const keyOf = (collabId: CollabId): ScriptedKey | undefined =>
  (Object.keys(scriptedCollabs) as ScriptedKey[]).find((key) => scriptedCollabs[key] === collabId);
const isReal = (key: ScriptedKey): boolean =>
  key === 'invited' || key === 'declined' || key === 'withdrawn';
const actingSeat = (key: ScriptedKey, actor: Actor): SeatId | null =>
  isReal(key)
    ? ((['A', 'B'] as const).find((seat) => scriptedAccounts[seat] === actor.accountId) ?? null)
    : actor.actAs;
const realSeatNames = { A: 'Initiating teammate', B: 'Invited teammate' } as const satisfies Record<
  SeatId,
  string
>;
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

type ObjectRef = Extract<ObjectRefView, { kind: 'object' }>;

const ref = (
  objectId: ObjectId,
  objectKind: EvidenceKind,
  title: string,
  url: string,
): ObjectRef => ({
  kind: 'object',
  objectId,
  objectKind,
  title,
  url,
});

const workItemRef = (workItemKey: string): ObjectRef =>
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

const holdOn = (owner: SeatId, acting: SeatId | null, open: boolean): HoldView => ({
  status: open ? 'held' : 'expired',
  canShare: open && acting === owner,
  canDecline: open && acting === owner,
});

const ownerOnly = <T extends object>(
  owner: SeatId,
  acting: SeatId | null,
  content: T,
): CrossingView<T> =>
  acting === owner ? { visibility: 'visible', ...content } : { visibility: 'withheld' };

const sharedStance = 'Ship settings sync this release behind a flag';

const personal: Readonly<Record<SeatId, readonly ObjectRef[]>> = {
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

const ownLens: Readonly<Record<SeatId, readonly ObjectRef[]>> = {
  A: [prd, conflictNotes, loadTicket, retro],
  B: [conflictNotes, loadTicket],
};
const approvedBrief: readonly ObjectRef[] = [prd, conflictNotes];
const removedFromBrief: readonly ObjectRef[] = [loadTicket];

const onlyReader: ReadonlyMap<ObjectId, SeatId> = new Map<ObjectId, SeatId>([
  ['confluence:2001', 'A'],
  ['history:alex-pricing', 'A'],
  ['confluence:1003', 'A'],
  ['confluence:2002', 'B'],
  ['history:sam-db-split', 'B'],
]);

const shown = (object: ObjectRef, acting: SeatId | null): ObjectRefView => {
  const reader = onlyReader.get(object.objectId);
  return reader === undefined || reader === acting ? object : privateObject;
};

const promptOf = (
  seat: SeatId,
  workItemKey: string,
  acting: SeatId | null,
): readonly SeenObjectView[] => {
  const objects = [...personal[seat], workItemRef(workItemKey), ...ownLens[seat], ...approvedBrief];
  return objects
    .filter(
      (object, index) =>
        !removedFromBrief.some((removed) => removed.objectId === object.objectId) &&
        objects.findIndex((other) => other.objectId === object.objectId) === index,
    )
    .map((object) => ({ kind: object.objectKind, object: shown(object, acting) }));
};

const turn = (
  acting: SeatId | null,
  partial: Partial<TurnView> & Pick<TurnView, 'turnId' | 'kind' | 'status'>,
): TurnView => ({
  seat: null,
  attempts: partial.status === 'queued' ? 0 : 1,
  route: partial.status === 'queued' ? null : 'cloudflare',
  errorCode: null,
  retry: null,
  quota: null,
  canSeeInputs: partial.status === 'done' && acting !== null,
  ...partial,
});

const sharedClaim = (id: string, text: string, citations: readonly ObjectRefView[]): ClaimView => ({
  id,
  hold: null,
  visibility: 'visible',
  text,
  citations,
});

const stanceOf = (seat: SeatId, text: string): StanceView => ({
  id: `${seat}:stance`,
  hold: null,
  visibility: 'visible',
  text,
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

  private base(workItemKey: string, actor: Actor, acting: SeatId | null): PanelBase {
    const breakouts: BreakoutSummary[] = (Object.keys(scriptedCollabs) as ScriptedKey[]).map(
      (key) => ({
        collabId: scriptedCollabs[key],
        phase: phaseOf(key),
        version: versionOf(key),
        kind: isReal(key) ? 'real' : 'demo',
        replayed: key === 'replay',
        seatNames: isReal(key) ? realSeatNames : { A: 'Alex', B: 'Sam' },
        createdAt: at(0),
      }),
    );
    return {
      workItemKey,
      viewer: { accountId: actor.accountId, actingAs: acting },
      breakouts,
      budget: {
        startsPerDay: this.startsPerDay,
        startsLeft: 2,
        resetsAt: '2026-12-06T00:00:00.000Z',
      },
    };
  }

  private seats(key: ScriptedKey, acting: SeatId | null): Readonly<Record<SeatId, SeatView>> {
    if (isReal(key)) {
      return {
        A: {
          seat: 'A',
          kind: 'account',
          displayName: realSeatNames.A,
          persona: null,
          domain: null,
          actable: acting === 'A',
          cardStatus: key === 'invited' ? 'missing' : 'no_confluence',
        },
        B: {
          seat: 'B',
          kind: 'account',
          displayName: realSeatNames.B,
          persona: null,
          domain: null,
          actable: acting === 'B',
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
    const acting = actingSeat(key, actor);
    return {
      ...this.base(workItemKey, actor, acting),
      collabId: scriptedCollabs[key],
      version: versionOf(key),
      kind: isReal(key) ? 'real' : 'demo',
      replayed: key === 'replay',
      scenarioId: isReal(key) ? null : 'settings-sync',
      initiatorSeat: 'A',
      seats: this.seats(key, acting),
      createdAt: at(0),
      turns,
      canWithdraw: (key === 'invited' || key === 'briefing') && acting === 'A',
      canWatchReplay: key === 'sealing' && acting !== null,
      canSeeLog: (!isReal(key) || key === 'invited') && acting !== null,
    };
  }

  private brief(status: BriefItemView['status'], acting: SeatId | null): readonly BriefItemView[] {
    return [
      { object: prd, status, linkedToWorkItem: true },
      { object: conflictNotes, status, linkedToWorkItem: false },
      { object: loadTicket, status: 'removed', linkedToWorkItem: false },
      { object: shown(retro, acting), status: 'withheld', linkedToWorkItem: false },
    ];
  }

  private revealed(key: ScriptedKey, workItemKey: string, actor: Actor): RevealedBase {
    const acting = actingSeat(key, actor);
    const id = scriptedCollabs[key];
    const route = key === 'replay' ? 'replay' : 'cloudflare';
    const echoed = key === 'replay';
    const bReviewed = key !== 'reviewing';
    const hold = holdOn('A', acting, key !== 'closed');
    const done = (seat: SeatId, kind: 'position' | 'review' | 'answer', suffix: string) =>
      turn(acting, {
        turnId: `${id}:${workItemKey}:${kind}:${suffix}`,
        seat,
        kind,
        status: 'done',
        route,
      });
    const workItem = workItemRef(workItemKey);

    const positions: Record<SeatId, PositionView> = echoed
      ? {
          A: {
            seat: 'A',
            stance: stanceOf('A', sharedStance),
            sealedAt: at(4),
            claims: [
              sharedClaim('A:0', 'The requirements ask for sync in this release.', [prd]),
              sharedClaim('A:1', 'The conflict notes already settle on last write wins.', [
                conflictNotes,
              ]),
            ],
          },
          B: {
            seat: 'B',
            stance: stanceOf('B', sharedStance),
            sealedAt: at(5),
            claims: [
              sharedClaim('B:0', 'A last-write-wins rule covers two devices editing at once.', [
                conflictNotes,
              ]),
              sharedClaim('B:1', 'The requirements put sync in this release.', [prd]),
            ],
          },
        }
      : {
          A: {
            seat: 'A',
            stance: stanceOf('A', sharedStance),
            sealedAt: at(4),
            claims: [
              sharedClaim('A:0', 'The requirements ask for sync in this release.', [prd]),
              {
                id: 'A:1',
                hold,
                ...ownerOnly('A', acting, {
                  text: 'Two sync incidents last quarter came from silent overwrites.',
                  citations: [retro],
                }),
              },
            ],
          },
          B: {
            seat: 'B',
            stance: stanceOf('B', 'Hold sync until a conflict policy exists'),
            sealedAt: at(5),
            claims: [
              sharedClaim(
                'B:0',
                'Two devices editing at once overwrite each other without a policy.',
                [conflictNotes],
              ),
              sharedClaim('B:1', 'The settings endpoint has no load test yet.', [workItem]),
            ],
          },
        };

    const gapA: GapView = {
      id: `${id}:gap:A:0`,
      raisedBy: 'A',
      status: 'open',
      dismissedReason: null,
      canDismiss: false,
      hold,
      answers: [],
      ...ownerOnly('A', acting, {
        targetClaimId: 'B:1',
        text: 'The load test plan ignores the peak sync traffic the retro measured.',
        citations: [retro],
        severity: 'medium' as const,
        needsJudgement: false,
      }),
    };
    const askA: AskView = {
      id: `${id}:ask:A:0`,
      fromSeat: 'A',
      toSeat: 'B',
      gapId: gapA.id,
      status: 'withheld',
      question: ownerOnly('A', acting, {
        text: 'Was the endpoint load-tested at the peak the retro saw?',
      }),
    };
    const askB = (index: number, text: string): AskView => ({
      id: `${id}:ask:B:${index}`,
      fromSeat: 'B',
      toSeat: 'A',
      gapId: `${id}:gap:B:0`,
      status: 'answered',
      question: { visibility: 'visible', text },
    });
    const gapB = (
      fields: Pick<GapView & { visibility: 'visible' }, 'targetClaimId' | 'text' | 'citations'>,
      answers: readonly AnswerView[],
    ): GapView => ({
      id: `${id}:gap:B:0`,
      raisedBy: 'B',
      status: 'open',
      dismissedReason: null,
      canDismiss: key === 'escalated' && acting === 'B',
      hold: null,
      answers,
      visibility: 'visible',
      severity: 'high',
      needsJudgement: true,
      ...fields,
    });

    const fromB: { gaps: GapView[]; asks: AskView[]; answerTurns: TurnView[] } = !bReviewed
      ? { gaps: [], asks: [], answerTurns: [] }
      : echoed
        ? {
            gaps: [
              gapB(
                {
                  targetClaimId: 'A:0',
                  text: 'Shipping this release skips the load test the work item still lists.',
                  citations: [workItem],
                },
                [
                  {
                    askId: `${id}:ask:B:0`,
                    hold: null,
                    visibility: 'visible',
                    text: 'The work item plans the load test before the flag is turned on.',
                    citations: [workItem],
                  },
                ],
              ),
            ],
            asks: [askB(0, 'Is the load test planned before the flag is turned on?')],
            answerTurns: [done('A', 'answer', 'A:0')],
          }
        : {
            gaps: [
              gapB(
                {
                  targetClaimId: 'A:0',
                  text: 'The plan says nothing about two devices editing the same setting.',
                  citations: [conflictNotes],
                },
                [
                  {
                    askId: `${id}:ask:B:0`,
                    hold: null,
                    visibility: 'visible',
                    text: 'A last-write-wins rule is in the notes, but nobody signed it off.',
                    citations: [conflictNotes],
                  },
                  {
                    askId: `${id}:ask:B:1`,
                    hold,
                    ...ownerOnly('A', acting, {
                      text: 'Both incidents were two devices overwriting one setting.',
                      citations: [retro],
                    }),
                  },
                ],
              ),
            ],
            asks: [
              askB(0, 'Which conflict rule does the product plan assume?'),
              askB(1, 'Did either sync incident come from two devices editing one setting?'),
            ],
            answerTurns: [done('A', 'answer', 'A:0'), done('A', 'answer', 'A:1')],
          };

    const turns: TurnView[] = [
      done('A', 'position', 'A'),
      done('B', 'position', 'B'),
      done('A', 'review', 'A'),
      bReviewed
        ? done('B', 'review', 'B')
        : turn(acting, {
            turnId: `${id}:${workItemKey}:review:B`,
            seat: 'B',
            kind: 'review',
            status: 'failed',
            attempts: 2,
            errorCode: 'invalid-output',
            retry: { allowed: acting !== null, availableAt: null },
          }),
      ...fromB.answerTurns,
    ];
    return {
      ...this.collabBase(key, workItemKey, actor, turns),
      workItem,
      brief: this.brief('approved', acting),
      revealedAt: at(6),
      echo: echoed
        ? { detected: true, mode: 'devils-advocate' }
        : { detected: false, mode: 'normal' },
      positions,
      gaps: [...fromB.gaps, gapA],
      asks: [...fromB.asks, askA],
    };
  }

  private decisions(key: ScriptedKey, acting: SeatId | null): readonly DecisionView[] {
    const decided = key === 'recording' || key === 'closed';
    const stance: DecisionView = {
      id: `${scriptedCollabs[key]}:decision:stance`,
      title: 'Ship settings sync this release?',
      owner: { seat: 'A', displayName: 'Alex', isViewer: acting === 'A' },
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
      canDecide: !decided && acting === 'A',
      canReassign: !decided && acting === 'A',
      canReopen: key === 'closed' && acting === 'B',
    };
    const conflict: DecisionView = {
      id: `${scriptedCollabs[key]}:decision:${scriptedCollabs[key]}:gap:B:0`,
      title: 'Which conflict rule applies when two devices edit one setting?',
      owner: { seat: 'B', displayName: 'Sam', isViewer: acting === 'B' },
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
      canReopen: key === 'closed' && acting === 'A',
    };
    return [stance, conflict];
  }

  private view(key: ScriptedKey, workItemKey: string, actor: Actor): PanelView {
    const id = scriptedCollabs[key];
    const acting = actingSeat(key, actor);
    switch (key) {
      case 'invited':
        return {
          ...this.collabBase(key, workItemKey, actor, []),
          phase: 'invited',
          canAccept: acting === 'B',
          canDecline: acting === 'B',
        };
      case 'declined':
        return { ...this.collabBase(key, workItemKey, actor, []), phase: 'declined' };
      case 'withdrawn':
        return { ...this.collabBase(key, workItemKey, actor, []), phase: 'withdrawn' };
      case 'briefing':
        return {
          ...this.collabBase(key, workItemKey, actor, []),
          workItem: workItemRef(workItemKey),
          brief: this.brief('proposed', acting),
          phase: 'briefing',
          canEditBrief: acting === 'A',
          canApprove: acting === 'A',
        };
      case 'sealing':
        return {
          ...this.collabBase(key, workItemKey, actor, [
            turn(acting, {
              turnId: `${id}:${workItemKey}:position:A`,
              seat: 'A',
              kind: 'position',
              status: 'done',
            }),
            turn(acting, {
              turnId: `${id}:${workItemKey}:position:B`,
              seat: 'B',
              kind: 'position',
              status: 'waiting_quota',
              attempts: 0,
              route: null,
              quota: { waitingSince: at(3), resumesAt: '2026-12-06T00:00:00.000Z' },
            }),
          ]),
          workItem: workItemRef(workItemKey),
          brief: this.brief('approved', acting),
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
          decisions: this.decisions(key, acting),
        };
      case 'recording': {
        const revealed = this.revealed(key, workItemKey, actor);
        return {
          ...revealed,
          turns: [
            ...revealed.turns,
            turn(acting, {
              turnId: `${id}:${workItemKey}:publish`,
              kind: 'publish',
              status: 'running',
            }),
          ],
          phase: 'recording',
          decisions: this.decisions(key, acting),
          page: { status: 'pending' },
        };
      }
      case 'closed':
        return {
          ...this.revealed(key, workItemKey, actor),
          phase: 'closed',
          decisions: this.decisions(key, acting),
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
        ...this.base(input.workItemKey, input.actor, input.actor.actAs),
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

  agentView(input: CollabInput & { readonly turnId: TurnId }): Promise<QueryResult<AgentView>> {
    const key = keyOf(input.collabId);
    const workItemKey = workItemOfTurn(input.collabId, input.turnId);
    if (key === undefined || workItemKey === undefined) return Promise.resolve(notFound());
    const view = this.view(key, workItemKey, input.actor);
    const target =
      view.phase === 'none'
        ? undefined
        : view.turns.find((candidate) => candidate.turnId === input.turnId);
    if (target === undefined || target.seat === null) return Promise.resolve(notFound());
    if (!target.canSeeInputs) return Promise.resolve(refused('not-allowed'));
    return Promise.resolve({
      ok: true,
      value: {
        collabId: input.collabId,
        turnId: input.turnId,
        seat: target.seat,
        kind: target.kind,
        route: target.route,
        tokensIn: 3120,
        tokensOut: 640,
        objects: promptOf(target.seat, workItemKey, actingSeat(key, input.actor)),
      },
    });
  }

  log(input: CollabInput): Promise<QueryResult<LogView>> {
    const key = keyOf(input.collabId);
    if (key === undefined) return Promise.resolve(notFound());
    const view = this.view(key, anyWorkItem, input.actor);
    if (view.phase === 'none' || !view.canSeeLog) return Promise.resolve(refused('not-allowed'));
    return Promise.resolve({
      ok: true,
      value: { collabId: input.collabId, entries: logOf(view, actingSeat(key, input.actor)) },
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
    return Promise.resolve(moved(input.other.kind === 'persona' ? 'briefing' : 'invited'));
  }

  private command(
    input: CollabInput,
    offers: (view: PanelView) => Verdict,
    next?: ScriptedKey,
    workItemKey: string = anyWorkItem,
  ): Promise<CommandResult> {
    const key = keyOf(input.collabId);
    if (key === undefined) return Promise.resolve(refused('not-found'));
    const verdict = offers(this.view(key, workItemKey, input.actor));
    return Promise.resolve(
      verdict === true ? moved(next ?? key) : refused(verdict === false ? 'not-allowed' : verdict),
    );
  }

  acceptInvite(input: CollabInput): Promise<CommandResult> {
    return this.command(
      input,
      (view) => (view.phase === 'invited' ? view.canAccept : 'wrong-phase'),
      'briefing',
    );
  }

  declineInvite(input: CollabInput): Promise<CommandResult> {
    return this.command(
      input,
      (view) => (view.phase === 'invited' ? view.canDecline : 'wrong-phase'),
      'declined',
    );
  }

  withdraw(input: CollabInput): Promise<CommandResult> {
    return this.command(
      input,
      (view) =>
        view.phase === 'invited' || view.phase === 'briefing' ? view.canWithdraw : 'wrong-phase',
      'withdrawn',
    );
  }

  approveBrief(input: CollabInput): Promise<CommandResult> {
    return this.command(
      input,
      (view) => (view.phase === 'briefing' ? view.canApprove : 'wrong-phase'),
      'sealing',
    );
  }

  share(input: CollabInput & HoldItemRef): Promise<CommandResult> {
    return this.command(input, (view) => holdVerdict(view, input, 'canShare'));
  }

  decline(input: CollabInput & HoldItemRef): Promise<CommandResult> {
    return this.command(input, (view) => holdVerdict(view, input, 'canDecline'));
  }

  decide(input: CollabInput & { readonly decisionId: string }): Promise<CommandResult> {
    return this.command(
      input,
      (view) =>
        'decisions' in view
          ? (view.decisions.find((decision) => decision.id === input.decisionId)?.canDecide ??
            'not-found')
          : 'wrong-phase',
      'recording',
    );
  }

  dismissGap(input: CollabInput & { readonly gapId: string }): Promise<CommandResult> {
    return this.command(input, (view) =>
      'gaps' in view
        ? (view.gaps.find((gap) => gap.id === input.gapId)?.canDismiss ?? 'not-found')
        : 'wrong-phase',
    );
  }

  reassign(input: CollabInput & { readonly decisionId: string }): Promise<CommandResult> {
    return this.command(input, (view) =>
      'decisions' in view
        ? (view.decisions.find((decision) => decision.id === input.decisionId)?.canReassign ??
          'not-found')
        : 'wrong-phase',
    );
  }

  reopen(input: CollabInput & { readonly decisionId: string }): Promise<CommandResult> {
    return this.command(
      input,
      (view) =>
        'decisions' in view
          ? (view.decisions.find((decision) => decision.id === input.decisionId)?.canReopen ??
            'not-found')
          : 'wrong-phase',
      'escalated',
    );
  }

  retryTurn(input: CollabInput & { readonly turnId: TurnId }): Promise<CommandResult> {
    return this.command(
      input,
      (view) => {
        if (view.phase === 'none') return 'wrong-phase';
        const failed = view.turns.find((candidate) => candidate.turnId === input.turnId);
        return failed === undefined ? 'not-found' : (failed.retry?.allowed ?? false);
      },
      undefined,
      workItemOfTurn(input.collabId, input.turnId),
    );
  }

  openReplay(input: CollabInput): Promise<CommandResult> {
    return this.command(
      input,
      (view) => (view.phase === 'sealing' ? view.canWatchReplay : 'wrong-phase'),
      'replay',
    );
  }

  /** No scripted breakout has an `mcp` seat, so a known breakout refuses with `not-allowed`. */
  getSeatVisibleView(input: CollabInput): Promise<QueryResult<VisibleView>> {
    return Promise.resolve(
      keyOf(input.collabId) === undefined ? notFound() : refused('not-allowed'),
    );
  }

  /** No scripted breakout has an `mcp` seat, so a known breakout refuses with `not-allowed`. */
  submitPosition(input: CollabInput): Promise<CommandResult> {
    return Promise.resolve(
      refused(keyOf(input.collabId) === undefined ? 'not-found' : 'not-allowed'),
    );
  }
}

type Verdict = boolean | 'wrong-phase' | 'not-found';

const anyWorkItem = 'KAN-1';

const workItemOfTurn = (collabId: CollabId, turnId: TurnId): string | undefined =>
  turnId.startsWith(`${collabId}:`) ? turnId.slice(collabId.length + 1).split(':')[0] : undefined;

const otherSeat = (seat: SeatId): SeatId => (seat === 'A' ? 'B' : 'A');

const logOf = (
  view: Exclude<PanelView, { readonly phase: 'none' }>,
  acting: SeatId | null,
): readonly LogEntryView[] => {
  const app = 'Breakout Bubble';
  const agent = (seat: SeatId) => `Agent ${seat}`;
  const entries: Omit<LogEntryView, 'id'>[] = [];
  const add = (
    time: IsoTime,
    actor: string,
    effect: LogEffect,
    objects: readonly ObjectRefView[],
    refId: string | null,
  ): void => {
    entries.push({ at: time, actor, effect, objects, refId });
  };

  if (view.kind === 'real') {
    add(at(0), view.seats.A.displayName, 'read', [prd, conflictNotes], null);
    add(at(0), view.seats.A.displayName, 'invite', [], null);
  } else {
    for (const seat of ['A', 'B'] as const) {
      const read = ownLens[seat].map((object) => shown(object, acting));
      add(at(0), view.seats[seat].displayName, 'read', read, null);
    }
  }

  if ('gaps' in view) {
    const cited = (item: CrossingView<{ readonly citations: readonly ObjectRefView[] }>) =>
      item.visibility === 'visible' ? item.citations : [privateObject];
    const holds = [
      ...(['A', 'B'] as const).flatMap((seat) =>
        view.positions[seat].claims.map((claim) => ({ seat, item: claim, refId: claim.id, at: 6 })),
      ),
      ...view.gaps.map((gap) => ({ seat: gap.raisedBy, item: gap, refId: gap.id, at: 8 })),
      ...view.gaps.flatMap((gap) =>
        gap.answers.map((answer) => ({
          seat: otherSeat(gap.raisedBy),
          item: answer,
          refId: answer.askId,
          at: 10,
        })),
      ),
    ];
    add(view.revealedAt, app, 'reveal', [], null);
    if (view.echo.detected) add(view.revealedAt, app, 'echo', [], null);
    for (const ask of view.asks) {
      add(at(8), agent(ask.fromSeat), ask.status === 'withheld' ? 'hold' : 'ask', [], ask.id);
    }
    for (const held of holds) {
      if (held.at === 10) add(at(10), agent(held.seat), 'answer', [], held.refId);
      if (held.item.hold !== null) {
        add(at(held.at), agent(held.seat), 'hold', cited(held.item), held.refId);
      }
    }
    if (view.phase === 'closed') {
      for (const held of holds) {
        if (held.item.hold?.status === 'expired') add(view.closedAt, app, 'expire', [], held.refId);
      }
    }
  }

  if ('decisions' in view) {
    for (const decision of view.decisions) {
      if (decision.decidedAt !== null) {
        const by = decision.decidedBy ?? decision.owner.displayName;
        add(decision.decidedAt, by, 'decide', [], decision.id);
      }
    }
  }

  return entries
    .sort((first, second) => first.at.localeCompare(second.at))
    .map((entry, index) => ({ id: index + 1, ...entry }));
};

const holdOf = (view: RevealedBase, item: HoldItemRef): HoldView | null | undefined => {
  switch (item.itemKind) {
    case 'claim':
      return [...view.positions.A.claims, ...view.positions.B.claims].find(
        (claim) => claim.id === item.itemId,
      )?.hold;
    case 'gap':
      return view.gaps.find((gap) => gap.id === item.itemId)?.hold;
    case 'answer':
      return view.gaps.flatMap((gap) => gap.answers).find((answer) => answer.askId === item.itemId)
        ?.hold;
  }
};

const holdVerdict = (
  view: PanelView,
  item: HoldItemRef,
  action: 'canShare' | 'canDecline',
): Verdict => {
  if (!('gaps' in view)) return 'wrong-phase';
  const hold = holdOf(view, item);
  return hold === undefined ? 'not-found' : (hold?.[action] ?? false);
};

const moved = (key: ScriptedKey): CommandResult => ({
  ok: true,
  collabId: scriptedCollabs[key],
  phase: phaseOf(key),
  version: versionOf(key),
});

const refusals: Readonly<Record<'not-allowed' | 'wrong-phase' | 'not-found', string>> = {
  'not-allowed': "The viewer's seat may not take this action.",
  'wrong-phase': 'The breakout is in a phase without this action.',
  'not-found': 'No scripted breakout or item has this id.',
};

const refused = (
  code: keyof typeof refusals,
): { readonly ok: false; readonly error: CommandError } => ({
  ok: false,
  error: { code, message: refusals[code], retryAt: null },
});

const notFound = <T>(): QueryResult<T> => refused('not-found');
