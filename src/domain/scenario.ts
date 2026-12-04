import type { IsoTime, LiveRoute, ModelTurnKind, PersonaId, ScenarioId } from './types';

/** A persona as one scenario casts it. */
export interface ScenarioPersona {
  readonly displayName: string;
  readonly role: string;
  /** The area routed to this persona, as in `product` or `backend`. */
  readonly domain: string;
}

/** The Jira work item a scenario's breakout runs on. */
export interface SeedWorkItem {
  readonly seedKey: string;
  readonly summary: string;
  readonly description: string;
  readonly issueType: string;
}

/** Fields every seeded object carries; the seeder writes them as the object's tag. */
export interface SeedObjectBase {
  /** Stable across runs, so the seeder searches before it creates and a second run changes nothing. */
  readonly seedKey: string;
  /** The persona whose lens holds the object. */
  readonly persona: PersonaId;
  /** The personas who can read it; always includes `persona`, and one private object per persona lists only its owner. */
  readonly readers: readonly PersonaId[];
}

/** One seeded Jira work item, Jira comment or Confluence page. */
export type SeedObject =
  | (SeedObjectBase & {
      readonly kind: 'jira-issue';
      readonly summary: string;
      readonly description: string;
      readonly linkedToWorkItem: boolean;
    })
  | (SeedObjectBase & {
      readonly kind: 'jira-comment';
      /** The seed key of the work item or seeded issue the comment is on. */
      readonly onIssue: string;
      readonly body: string;
      /** A role or group visibility restriction: only its own seat reads it. */
      readonly restricted: boolean;
    })
  | (SeedObjectBase & {
      readonly kind: 'confluence-page';
      readonly title: string;
      readonly body: string;
      readonly linkedToWorkItem: boolean;
    });

/** A weakness planted in one persona's evidence; the answer key of the baseline. */
export interface PlantedGap {
  readonly id: string;
  readonly description: string;
  /** Seed keys of the objects that prove it, all in `heldBy`'s lens only. A gap counts as caught when its citations include one. */
  readonly evidence: readonly string[];
  readonly heldBy: PersonaId;
}

/** One seeded scenario, as data. */
export interface Scenario {
  readonly id: ScenarioId;
  readonly title: string;
  /** The decision at stake, in one sentence. */
  readonly question: string;
  readonly personas: Readonly<Record<PersonaId, ScenarioPersona>>;
  readonly workItem: SeedWorkItem;
  readonly objects: readonly SeedObject[];
  readonly plantedGaps: readonly PlantedGap[];
}

/** One recorded model reply, keyed by what the replay route is asked for. */
export interface RecordedReply {
  readonly kind: ModelTurnKind;
  readonly persona: PersonaId;
  /** 0 for a position or review; the ask's index for an answer. */
  readonly index: number;
  /** The tool call's arguments as the model returned them; citations name objects as `seed:<seedKey>`. */
  readonly output: unknown;
}

/** One recorded run of a scenario, replayed by the replay route. */
export interface RecordedRun {
  readonly scenarioId: ScenarioId;
  readonly recordedAt: IsoTime;
  readonly route: LiveRoute;
  readonly model: string;
  readonly replies: readonly RecordedReply[];
}
