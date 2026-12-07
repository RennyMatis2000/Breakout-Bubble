import type {
  BriefItem,
  Collab,
  CollabState,
  EvidenceObject,
  IsoTime,
  LiveRoute,
  MeasuredComparisonView,
  MeasuredRow,
  ObjectId,
  PersonaId,
  Position,
  RecordedReply,
  RecordedRun,
  Scenario,
  ScenarioId,
  Seat,
  SeatId,
  SeedObjects,
} from '../src/domain';
import {
  buildBrief,
  checkCitations,
  checkTargets,
  parsePosition,
  recordedSeats,
  replyParsers,
  resolveSeedRefs,
  seedObjectsOf,
  seedRefPrefix,
  visibleSet,
} from '../src/domain';

/** Comparison arm identifier matching `MeasuredRow['arm']`. */
export type BaselineArm = 'breakout-bubble' | 'single-agent';

/** One persisted baseline trial record written under `baseline/results/`. */
export interface BaselineRunRecord {
  readonly scenarioId: ScenarioId;
  readonly arm: BaselineArm;
  readonly runIndex: number;
  readonly recordedAt: IsoTime;
  readonly route: LiveRoute;
  readonly model: string;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly plantedGapIds: readonly string[];
  readonly caughtGapIds: readonly string[];
  readonly citedSeedKeys: readonly string[];
  readonly echoDetected: boolean;
  readonly replies?: readonly RecordedReply[];
}

/** Extracts the underlying seed key from either `seed:<key>` or `<prefix>:<key>` fixture object ids. */
export const seedKeyOfId = (id: string, idToSeedKey?: ReadonlyMap<string, string>): string => {
  const mapped = idToSeedKey?.get(id);
  if (mapped !== undefined) return mapped;
  if (id.startsWith(seedRefPrefix)) return id.slice(seedRefPrefix.length);
  const colon = id.indexOf(':');
  return colon === -1 ? id : id.slice(colon + 1);
};

/** Deterministically scores planted gaps caught solely by cited object/seed IDs (never prose matching). */
export const scorePlantedGaps = (
  scenario: Pick<Scenario, 'plantedGaps'>,
  citedIds: readonly string[],
  idToSeedKey?: ReadonlyMap<string, string>,
): {
  readonly plantedGapIds: readonly string[];
  readonly caughtGapIds: readonly string[];
  readonly citedSeedKeys: readonly string[];
} => {
  const citedKeys = new Set(citedIds.map((id) => seedKeyOfId(id, idToSeedKey)));
  const plantedGapIds = scenario.plantedGaps.map((gap) => gap.id);
  const caughtGapIds = scenario.plantedGaps
    .filter((gap) => gap.evidence.some((seedKey) => citedKeys.has(seedKey)))
    .map((gap) => gap.id);
  return {
    plantedGapIds,
    caughtGapIds,
    citedSeedKeys: [...citedKeys].sort(),
  };
};

/** Replaces concrete object ids inside a model reply object with `seed:<seedKey>` references for portable replay. */
export const toSeedRefs = (output: unknown, seedObjects: SeedObjects): unknown => {
  const reverse = new Map<ObjectId, string>();
  for (const [seedKey, objectId] of Object.entries(seedObjects)) {
    reverse.set(objectId, `${seedRefPrefix}${seedKey}`);
  }
  const rewrite = (value: unknown): unknown => {
    if (typeof value === 'string') {
      return reverse.get(value as ObjectId) ?? value;
    }
    if (Array.isArray(value)) return value.map(rewrite);
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewrite(item)]));
    }
    return value;
  };
  return rewrite(output);
};

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** Aggregates completed baseline trial records into the `MeasuredComparisonView` shown on demo breakouts. */
export const aggregateComparison = (
  records: readonly BaselineRunRecord[],
  scenarios: readonly Scenario[],
): MeasuredComparisonView => {
  if (records.length === 0) {
    return { measuredAt: null, rows: [] };
  }
  const scenarioById = new Map(scenarios.map((scenario) => [scenario.id, scenario]));
  const arms: readonly BaselineArm[] = ['breakout-bubble', 'single-agent'];
  const rows: MeasuredRow[] = [];
  let latestAt: IsoTime | null = null;

  for (const record of records) {
    if (latestAt === null || record.recordedAt > latestAt) latestAt = record.recordedAt;
  }

  for (const scenario of scenarios) {
    for (const arm of arms) {
      const matching = records.filter(
        (record) => record.scenarioId === scenario.id && record.arm === arm,
      );
      if (matching.length === 0) continue;
      const totalCaught = matching.reduce((sum, item) => sum + item.caughtGapIds.length, 0);
      const totalTokens = matching.reduce((sum, item) => sum + item.tokensIn + item.tokensOut, 0);
      const representative = matching[matching.length - 1];
      if (representative === undefined) continue;
      const planted = scenarioById.get(scenario.id)?.plantedGaps.length ?? 0;
      rows.push({
        scenarioId: scenario.id,
        arm,
        runs: matching.length,
        plantedGaps: planted,
        meanGapsCaught: round2(totalCaught / matching.length),
        meanTokens: Math.round(totalTokens / matching.length),
        route: representative.route,
        model: representative.model,
      });
    }
  }

  return { measuredAt: latestAt, rows };
};

const scenarioEvidence = (scenario: Scenario): readonly EvidenceObject[] => {
  const at = '2026-12-06T03:00:00.000Z';
  const rows: EvidenceObject[] = [
    {
      collabId: 'c1',
      seat: 'A',
      objectId: `jira:${scenario.workItem.seedKey}`,
      seedKey: scenario.workItem.seedKey,
      kind: 'work_item',
      title: scenario.workItem.summary,
      excerpt: scenario.workItem.description,
      sourceUrl: `/browse/${scenario.workItem.seedKey}`,
      linkedToWorkItem: true,
      restricted: false,
      parentWorkItemKey: null,
      readers: { A: true, B: true },
      fetchedAt: at,
    },
  ];
  for (const persona of ['alex', 'sam'] as const satisfies readonly PersonaId[]) {
    const seat = recordedSeats[persona];
    const card = scenario.personas[persona].card;
    rows.push({
      collabId: 'c1',
      seat,
      objectId: `confluence:${card.seedKey}`,
      seedKey: card.seedKey,
      kind: 'card',
      title: card.title,
      excerpt: card.body,
      sourceUrl: `/wiki/pages/${card.seedKey}`,
      linkedToWorkItem: false,
      restricted: false,
      parentWorkItemKey: null,
      readers: { A: seat === 'A', B: seat === 'B' },
      fetchedAt: at,
    });
    for (const item of scenario.personas[persona].history) {
      rows.push({
        collabId: 'c1',
        seat,
        objectId: `history:${item.seedKey}`,
        seedKey: item.seedKey,
        kind: 'memory',
        title: item.title,
        excerpt: `${item.outcome} — ${item.reason}`,
        sourceUrl: `/history/${item.seedKey}`,
        linkedToWorkItem: false,
        restricted: false,
        parentWorkItemKey: null,
        readers: {
          A: item.participants.includes('alex'),
          B: item.participants.includes('sam'),
        },
        fetchedAt: at,
      });
    }
  }
  for (const object of scenario.objects) {
    const prefix =
      object.kind === 'page' ? 'confluence' : object.kind === 'comment' ? 'jira-comment' : 'jira';
    rows.push({
      collabId: 'c1',
      seat: recordedSeats[object.persona],
      objectId: `${prefix}:${object.seedKey}`,
      seedKey: object.seedKey,
      kind: object.kind,
      title:
        object.kind === 'work_item'
          ? object.summary
          : object.kind === 'page'
            ? object.title
            : 'Comment',
      excerpt:
        object.kind === 'work_item'
          ? object.description
          : object.kind === 'page'
            ? object.body
            : object.body,
      sourceUrl: `/item/${object.seedKey}`,
      linkedToWorkItem: object.kind === 'comment' ? false : object.linkedToWorkItem,
      restricted: object.kind === 'comment' ? object.restricted : false,
      parentWorkItemKey: object.kind === 'comment' ? object.onIssue : null,
      readers: {
        A: object.readers.includes('alex'),
        B: object.readers.includes('sam'),
      },
      fetchedAt: at,
    });
  }
  return rows;
};

const replayWorksForInitiator = (
  scenario: Scenario,
  replies: readonly RecordedReply[],
  initiator: SeatId,
): boolean => {
  const evidence = scenarioEvidence(scenario);
  const seedObjects = seedObjectsOf(evidence);
  const collab: Collab = {
    id: 'c1',
    workItemKey: scenario.workItem.seedKey,
    activeKey: null,
    kind: 'demo',
    replayed: true,
    scenarioId: scenario.id,
    assignee: null,
    initiatorSeat: initiator,
    phase: 'reviewing',
    version: 1,
    echo: false,
    revealedAt: null,
    closedAt: null,
    pageId: null,
    pageVersion: null,
    reopenDecisionId: null,
    reopenReason: null,
    createdAt: '2026-12-06T03:00:00.000Z',
  };
  const seats: readonly Seat[] = [
    {
      collabId: 'c1',
      seat: 'A',
      kind: 'persona',
      accountId: 'acc-1',
      persona: 'alex',
      displayName: 'Alex',
      domain: 'product',
      cardStatus: 'present',
    },
    {
      collabId: 'c1',
      seat: 'B',
      kind: 'persona',
      accountId: 'acc-1',
      persona: 'sam',
      displayName: 'Sam',
      domain: 'backend',
      cardStatus: 'present',
    },
  ];
  const briefItems: readonly BriefItem[] = buildBrief({ collab, evidence }).map((item) => ({
    ...item,
    status: item.status === 'withheld' ? 'withheld' : 'approved',
  }));
  const positions: Position[] = [];
  const stateOf = (revealed: boolean): CollabState => ({
    collab: { ...collab, revealedAt: revealed ? '2026-12-06T03:01:00.000Z' : null },
    seats,
    evidence,
    briefItems,
    positions,
    reviews: [],
    gaps: [],
    asks: [],
    holds: [],
    decisions: [],
    turns: [],
    log: [],
  });
  for (const reply of replies.filter((item) => item.kind === 'position')) {
    const seat = recordedSeats[reply.persona];
    const view = visibleSet(stateOf(false), { kind: 'position', seat });
    const parsed = parsePosition(resolveSeedRefs(reply.output, seedObjects));
    if (!view.ok || !parsed.ok) return false;
    const cited = checkCitations(
      view.view,
      parsed.value.claims.map((claim, index) => ({
        path: `claims[${String(index)}].citations`,
        citations: claim.citations,
      })),
    );
    if (!cited.ok) return false;
    positions.push({
      collabId: 'c1',
      seat,
      stance: parsed.value.stance,
      claims: parsed.value.claims.map((claim, index) => ({
        id: `${seat}:${String(index)}`,
        text: claim.text,
        citations: claim.citations,
      })),
      sealedAt: '2026-12-06T03:00:30.000Z',
      turnId: `c1:pos:${seat}`,
    });
  }
  for (const reply of replies.filter((item) => item.kind === 'review')) {
    const seat = recordedSeats[reply.persona];
    const view = visibleSet(stateOf(true), { kind: 'review', seat });
    const parsed = replyParsers.review(resolveSeedRefs(reply.output, seedObjects));
    if (!view.ok || !parsed.ok) return false;
    const cited = checkCitations(
      view.view,
      parsed.value.gaps.map((gap, index) => ({
        path: `gaps[${String(index)}].citations`,
        citations: gap.citations,
      })),
    );
    const targeted = checkTargets(
      view.view,
      parsed.value.gaps.map((gap) => gap.targetClaim),
    );
    if (!cited.ok || !targeted.ok) return false;
  }
  return positions.length === 2;
};

/** Selects the newest complete Breakout Bubble trial per scenario (preferring runs valid whether Alex or Sam opens when `scenarios` is provided) to export as `RecordedRun[]`. */
export const extractRecordedRuns = (
  records: readonly BaselineRunRecord[],
  fallbackRuns: readonly RecordedRun[],
  scenarios?: readonly Scenario[],
): readonly RecordedRun[] => {
  const scenarioById = new Map((scenarios ?? []).map((scenario) => [scenario.id, scenario]));
  const byScenario = new Map<ScenarioId, RecordedRun>();
  const portableScenario = new Set<ScenarioId>();
  for (const run of fallbackRuns) {
    byScenario.set(run.scenarioId, run);
  }
  const sorted = [...records]
    .filter(
      (record) =>
        record.arm === 'breakout-bubble' &&
        Array.isArray(record.replies) &&
        record.replies.length >= 4,
    )
    .sort((left, right) => left.recordedAt.localeCompare(right.recordedAt));
  for (const record of sorted) {
    if (record.replies === undefined) continue;
    const scenario = scenarioById.get(record.scenarioId);
    const portable =
      scenario === undefined ||
      (replayWorksForInitiator(scenario, record.replies, 'A') &&
        replayWorksForInitiator(scenario, record.replies, 'B'));
    if (!portable && portableScenario.has(record.scenarioId)) continue;
    if (portable) portableScenario.add(record.scenarioId);
    byScenario.set(record.scenarioId, {
      scenarioId: record.scenarioId,
      recordedAt: record.recordedAt,
      route: record.route,
      model: record.model,
      replies: record.replies,
    });
  }
  return [...byScenario.values()];
};

/** Canonical filename for one trial inside `baseline/results/`. */
export const runFileName = (scenarioId: ScenarioId, arm: BaselineArm, runIndex: number): string =>
  `${scenarioId}.${arm}.run-${String(runIndex)}.json`;

/** Runtime shape check for a parsed `RecordedRun` loaded from JSON. */
export const isRecordedRun = (value: unknown): value is RecordedRun => {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (
    record['scenarioId'] !== 'settings-sync' &&
    record['scenarioId'] !== 'api-v1-retirement' &&
    record['scenarioId'] !== 'release-go-no-go'
  ) {
    return false;
  }
  if (record['route'] !== 'cloudflare' && record['route'] !== 'groq') return false;
  if (typeof record['model'] !== 'string' || record['model'].trim() === '') return false;
  if (typeof record['recordedAt'] !== 'string' || Number.isNaN(Date.parse(record['recordedAt']))) {
    return false;
  }
  return Array.isArray(record['replies']) && record['replies'].length > 0;
};
