import { evidenceLimits } from '../domain';
import type {
  LensObject,
  LensReads,
  ObjectId,
  OpenLenses,
  PersonaId,
  PersonaLens,
  Scenario,
  SeedObject,
} from '../domain';

const otherOf: Readonly<Record<PersonaId, PersonaId>> = { alex: 'sam', sam: 'alex' };

const idOf = (object: SeedObject): ObjectId =>
  object.kind === 'work_item'
    ? `jira:${object.seedKey}`
    : object.kind === 'comment'
      ? `jira-comment:${object.seedKey}`
      : `confluence:${object.seedKey}`;

const lensObjectOf = (scenario: Scenario, workItemKey: string, object: SeedObject): LensObject => {
  const base = {
    objectId: idOf(object),
    seedKey: object.seedKey,
    sourceUrl: `/fixture/${scenario.id}/${object.seedKey}`,
  };
  if (object.kind === 'comment') {
    const onWorkItem = object.onIssue === scenario.workItem.seedKey;
    return {
      ...base,
      kind: 'comment',
      title: `Comment on ${onWorkItem ? workItemKey : object.onIssue}`,
      excerpt: object.body,
      linkedToWorkItem: onWorkItem,
      restricted: object.restricted,
      parentWorkItemKey: onWorkItem ? workItemKey : object.onIssue,
    };
  }
  return {
    ...base,
    kind: object.kind,
    title: object.kind === 'work_item' ? object.summary : object.title,
    excerpt: object.kind === 'work_item' ? object.description : object.body,
    linkedToWorkItem: object.linkedToWorkItem,
    restricted: false,
    parentWorkItemKey: null,
  };
};

/**
 * One persona's fixture lens of a seeded scenario, as `PersonaLensSource` reads the seeded site:
 * its card first, as kind `card` with an excerpt of at most `evidenceLimits.cardChars`, then every
 * object tagged for the persona that the persona reads, with the objects the other persona reads by
 * their tags. A fixture id is the object's seed key behind its kind's prefix, as `confluence:sync-prd`.
 */
export const scenarioLens = (
  scenario: Scenario,
  workItemKey: string,
  persona: PersonaId,
): PersonaLens => {
  const cast = scenario.personas[persona];
  const other = otherOf[persona];
  const held = scenario.objects.filter(
    (object) => object.persona === persona && object.readers.includes(persona),
  );
  const card: LensObject = {
    objectId: `confluence:${cast.card.seedKey}`,
    seedKey: cast.card.seedKey,
    kind: 'card',
    title: cast.card.title,
    excerpt: cast.card.body.slice(0, evidenceLimits.cardChars),
    sourceUrl: `/fixture/${scenario.id}/${cast.card.seedKey}`,
    linkedToWorkItem: false,
    restricted: false,
    parentWorkItemKey: null,
  };
  return {
    persona,
    displayName: cast.displayName,
    domain: cast.domain,
    lens: {
      objects: [card, ...held.map((object) => lensObjectOf(scenario, workItemKey, object))],
      cardStatus: 'present',
    },
    readableByOther: held
      .filter(
        (object) =>
          object.readers.includes(other) && !(object.kind === 'comment' && object.restricted),
      )
      .map(idOf),
  };
};

/** The fixture lenses of a demo open on a seeded scenario's work item, `other` being the persona invited. */
export const scenarioLenses = (
  scenario: Scenario,
  workItemKey: string,
  other: PersonaId,
): OpenLenses => ({
  kind: 'demo',
  scenarioId: scenario.id,
  workItem: {
    objectId: `jira:${workItemKey}`,
    seedKey: scenario.workItem.seedKey,
    kind: 'work_item',
    title: scenario.workItem.summary,
    excerpt: scenario.workItem.description,
    sourceUrl: `/browse/${workItemKey}`,
    linkedToWorkItem: false,
    restricted: false,
    parentWorkItemKey: null,
  },
  assignee: null,
  initiator: scenarioLens(scenario, workItemKey, otherOf[other]),
  other: scenarioLens(scenario, workItemKey, other),
});

/**
 * Lens reads over seeded scenarios without a site, for the tests and the baseline harness: a demo
 * open on a work item key `scenarios` names returns its `scenarioLenses`; anything else, a real open,
 * an accept or an approve, rejects, since a fixture has no real accounts.
 */
export const fixtureLensReads = (scenarios: Readonly<Record<string, Scenario>>): LensReads => ({
  readForOpen: (request) => {
    const scenario = scenarios[request.workItemKey];
    if (request.other.kind !== 'persona' || scenario === undefined) {
      return Promise.reject(new Error('fixture-demo-only'));
    }
    return Promise.resolve(scenarioLenses(scenario, request.workItemKey, request.other.persona));
  },
  readForAccept: () => Promise.reject(new Error('fixture-demo-only')),
  readForApprove: () => Promise.reject(new Error('fixture-demo-only')),
});
