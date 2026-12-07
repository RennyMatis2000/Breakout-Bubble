import type {
  AcceptLenses,
  AcceptLensRequest,
  ApproveLenses,
  ApproveLensRequest,
  LensReads,
  OpenLenses,
  OpenLensRequest,
  PersonaId,
  PersonaLens,
  ScenarioId,
  ScenarioPersona,
  SeedObject,
} from '../domain';
import type { Logger } from '../log';
import { AccountLensSource, workItemObject } from './account';
import { readDisplayName, readMyself, readWorkItem } from './jira';
import type { ScenarioSnapshot } from './persona';
import { PersonaLensSource, readScenario } from './persona';
import type { LensRequest, Rest } from './rest';
import { isWorkItemKey, LensError } from './rest';
import { isPersona, parseSeedTag } from './tags';
import type { TeamworkGraphDeps } from './teamwork-graph';
import { TeamworkGraphLensSource } from './teamwork-graph';

/** What the persona lens needs of a scenario: each persona's name, routing domain and card seed key, and each seeded object's kind and seed key. */
export interface LensScenario {
  readonly id: ScenarioId;
  readonly personas: Readonly<
    Record<
      PersonaId,
      Pick<ScenarioPersona, 'displayName' | 'domain'> & {
        readonly card: { readonly seedKey: string };
      }
    >
  >;
  readonly objects: readonly Pick<SeedObject, 'kind' | 'seedKey'>[];
}

const pageSeedKeys = (scenario: LensScenario): readonly string[] => [
  ...new Set([
    ...Object.values(scenario.personas).map((persona) => persona.card.seedKey),
    ...scenario.objects.filter((object) => object.kind === 'page').map((object) => object.seedKey),
  ]),
];

/** What the lens reads need: the REST port, the seeded scenarios, the logger and, for a real account's lens, Teamwork Graph when it is set up. */
export interface LensDeps {
  readonly request: LensRequest;
  readonly scenarios: readonly LensScenario[];
  readonly logger: Logger;
  readonly teamworkGraph?: TeamworkGraphDeps;
}

const presentUserLens = (
  rest: Rest,
  deps: LensDeps,
): AccountLensSource | TeamworkGraphLensSource => {
  const account = new AccountLensSource(rest);
  return TeamworkGraphLensSource.over(rest, account, deps.teamworkGraph) ?? account;
};

const run = async <T>(
  deps: LensDeps,
  kind: string,
  workItemKey: string,
  read: (rest: Rest) => Promise<T>,
): Promise<T> => {
  if (!isWorkItemKey(workItemKey)) throw new LensError('invalid-work-item-key');
  let requests = 0;
  const rest: Rest = {
    send: (call) => {
      requests += 1;
      return deps.request(call);
    },
    logger: deps.logger,
  };
  const started = Date.now();
  try {
    return await read(rest);
  } finally {
    deps.logger.info('lens.read', {
      kind,
      workItemKey,
      count: requests,
      durationMs: Date.now() - started,
    });
  }
};

const presentUser = async (rest: Rest, expected: string): Promise<string> => {
  const me = await readMyself(rest);
  if (me.accountId !== expected) throw new LensError('not-the-present-user');
  return me.displayName;
};

const openDemo = async (
  rest: Rest,
  scenarios: readonly LensScenario[],
  request: OpenLensRequest,
  other: PersonaId,
): Promise<OpenLenses> => {
  const { workItemKey } = request;
  const [, workItem] = await Promise.all([
    presentUser(rest, request.initiator),
    readWorkItem(rest, 'user', workItemKey),
  ]);
  const tag = parseSeedTag(workItem.seedTag);
  if (tag?.persona !== null) throw new LensError('not-a-demo-work-item');
  const scenario = scenarios.find((cast) => cast.id === tag.scenarioId);
  if (scenario === undefined) throw new LensError('scenario-not-cast');
  const initiator = (Object.keys(scenario.personas) as PersonaId[]).find(
    (persona) => persona !== other,
  );
  if (!isPersona(other) || initiator === undefined) throw new LensError('unknown-persona');

  let snapshot: Promise<ScenarioSnapshot> | null = null;
  const shared = (): Promise<ScenarioSnapshot> =>
    (snapshot ??= readScenario(rest, workItem, tag.scenarioId, pageSeedKeys(scenario)));
  const sourceOf = (persona: PersonaId): PersonaLensSource =>
    new PersonaLensSource(shared, persona, scenario.personas[persona].card.seedKey);
  const [initiatorSource, otherSource] = [sourceOf(initiator), sourceOf(other)];
  const [initiatorLens, otherLens] = await Promise.all([
    initiatorSource.read(workItemKey),
    otherSource.read(workItemKey),
  ]);
  const [initiatorReadable, otherReadable] = await Promise.all([
    otherSource.readableBy(initiatorLens.objects),
    initiatorSource.readableBy(otherLens.objects),
  ]);
  const personaLens = (
    persona: PersonaId,
    lens: PersonaLens['lens'],
    readable: PersonaLens['readableByOther'],
  ): PersonaLens => ({
    persona,
    displayName: scenario.personas[persona].displayName,
    domain: scenario.personas[persona].domain,
    lens,
    readableByOther: readable,
  });
  return {
    kind: 'demo',
    scenarioId: tag.scenarioId,
    workItem: workItemObject(workItem, tag.seedKey, false),
    assignee: workItem.assignee,
    initiator: personaLens(initiator, initiatorLens, initiatorReadable),
    other: personaLens(other, otherLens, otherReadable),
  };
};

const openReal = async (
  rest: Rest,
  deps: LensDeps,
  request: OpenLensRequest,
  other: string,
): Promise<OpenLenses> => {
  const [displayName, workItem] = await Promise.all([
    presentUser(rest, request.initiator),
    readWorkItem(rest, 'user', request.workItemKey),
  ]);
  const [otherName, lens] = await Promise.all([
    readDisplayName(rest, other),
    presentUserLens(rest, deps).readOn(workItem),
  ]);
  return {
    kind: 'real',
    workItem: workItemObject(workItem, null, false),
    assignee: workItem.assignee,
    initiator: { displayName, lens },
    other: { accountId: other, displayName: otherName },
  };
};

/**
 * The three lens reads of Flow 2. Every read, demo or real, runs while the account the request
 * names is the present user, and refuses otherwise. A demo open reads the work item as the
 * initiator, so nobody opens a breakout on a work item they cannot read, then both persona lenses
 * as the app with readers from the tags, keeping only the objects the initiator can read now, each
 * persona's tagged card page first as its card. A real read runs every lens read and reader check
 * as the present user, and each lens it reads, the initiator's at open and the invitee's at accept,
 * starts with that person's agent card from one CQL search as them, and with `teamworkGraph` set
 * ends with the Teamwork Graph objects the REST lens lacks, read as them too. The approve read
 * reads no lens, so it searches for no card: the initiator's was stored at open.
 */
export const createLensReads = (deps: LensDeps): LensReads => ({
  readForOpen: (request: OpenLensRequest): Promise<OpenLenses> =>
    run(deps, 'open', request.workItemKey, (rest) =>
      request.other.kind === 'persona'
        ? openDemo(rest, deps.scenarios, request, request.other.persona)
        : openReal(rest, deps, request, request.other.accountId),
    ),
  readForAccept: (request: AcceptLensRequest): Promise<AcceptLenses> =>
    run(deps, 'accept', request.workItemKey, async (rest) => {
      const source = presentUserLens(rest, deps);
      const [, workItem] = await Promise.all([
        presentUser(rest, request.invitee),
        readWorkItem(rest, 'user', request.workItemKey),
      ]);
      const [invitee, initiatorReadable] = await Promise.all([
        source.readOn(workItem),
        source.readableBy(request.initiatorObjects),
      ]);
      return { invitee, initiatorReadable };
    }),
  readForApprove: (request: ApproveLensRequest): Promise<ApproveLenses> =>
    run(deps, 'approve', request.workItemKey, async (rest) => {
      await presentUser(rest, request.initiator);
      return {
        inviteeReadable: await new AccountLensSource(rest).readableBy(request.inviteeObjects),
      };
    }),
});

/** Lens reads built before the scenarios are known, and the call that casts them. */
export interface CastLensReads {
  /** Reads that delegate to the reads of the scenarios last cast; before a cast, a demo open fails with `scenario-not-cast`. */
  readonly reads: LensReads;
  /** Replaces the scenarios every later read uses. */
  readonly cast: (scenarios: readonly LensScenario[]) => void;
}

/** Lens reads whose scenarios a composition root casts after this module has built them, since `src/lens` may not import `src/seed`. */
export const createCastLensReads = (deps: Omit<LensDeps, 'scenarios'>): CastLensReads => {
  let current = createLensReads({ ...deps, scenarios: [] });
  return {
    reads: {
      readForOpen: (request) => current.readForOpen(request),
      readForAccept: (request) => current.readForAccept(request),
      readForApprove: (request) => current.readForApprove(request),
    },
    cast: (scenarios) => {
      current = createLensReads({ ...deps, scenarios });
    },
  };
};
