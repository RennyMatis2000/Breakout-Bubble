import { evidenceLimits } from './budget';
import type { IsoTime, LiveRoute, ModelTurnKind, PersonaId, ScenarioId } from './types';
import type { ReviewMode } from './visible';

/** The label of every agent card page, seeded or written by a person. */
export const cardLabel = 'breakout-bubble-card';

/** A persona's agent card: a page the seeder writes through its ordinary page path, labelled `cardLabel` and tagged for that persona only. */
export interface SeedCard {
  readonly seedKey: string;
  readonly title: string;
  /** The persona's role, priorities, constraints and direction; at most `scenarioLimits.cardBodyChars` characters. */
  readonly body: string;
}

/** One decision the persona owned and decided in an earlier breakout, seeded as data; it becomes the memory item `history:<seedKey>`. */
export interface SeedHistoryItem {
  readonly seedKey: string;
  readonly title: string;
  /** The seeded work item the earlier breakout was on. */
  readonly workItemSeedKey: string;
  /** Who took part: persona ids, and the names of people who are not seated. The memory item's readers come from it. */
  readonly participants: readonly string[];
  /** The persona who owned and decided it: always the persona whose history it is. */
  readonly owner: PersonaId;
  /** The chosen stance, or the owner's own text. */
  readonly outcome: string;
  /** The owner's own reason, or the chosen position's first claim that crossed. */
  readonly reason: string;
  readonly decidedAt: IsoTime;
}

/** A persona as one scenario casts it. */
export interface ScenarioPersona {
  readonly displayName: string;
  readonly role: string;
  /** The area routed to this persona, as in `product` or `backend`. */
  readonly domain: string;
  readonly card: SeedCard;
  /** One or two items. */
  readonly history: readonly SeedHistoryItem[];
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
      readonly kind: 'work_item';
      readonly summary: string;
      readonly description: string;
      readonly linkedToWorkItem: boolean;
    })
  | (SeedObjectBase & {
      readonly kind: 'comment';
      /** The seed key of the work item or seeded issue the comment is on. */
      readonly onIssue: string;
      readonly body: string;
      /** A role or group visibility restriction: only its own seat reads it. */
      readonly restricted: boolean;
    })
  | (SeedObjectBase & {
      readonly kind: 'page';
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

/** Each scenario persona's seeded history, which the composition root hands to the engine as it hands the recorded replies to the replay route. */
export type SeededHistory = Readonly<
  Partial<Record<ScenarioId, Readonly<Record<PersonaId, readonly SeedHistoryItem[]>>>>
>;

/** The limits of the scenario format. */
export const scenarioLimits = {
  cardBodyChars: evidenceLimits.cardChars,
  minHistory: 1,
  maxHistory: 2,
} as const;

/** What breaks the scenario format's limits, or repeats a seed key a recorded reply could cite; empty when the scenario keeps them. */
export const scenarioProblems = (scenario: Scenario): readonly string[] => {
  const casts = Object.entries(scenario.personas) as [PersonaId, ScenarioPersona][];
  const seedKeys = [
    scenario.workItem.seedKey,
    ...scenario.objects.map((object) => object.seedKey),
    ...casts.flatMap(([, cast]) => [
      cast.card.seedKey,
      ...cast.history.map((item) => item.seedKey),
    ]),
  ];
  const repeated = [...new Set(seedKeys.filter((key, at) => seedKeys.indexOf(key) !== at))];
  return [
    ...casts.flatMap(([persona, cast]) => [
      ...(cast.card.body.length > scenarioLimits.cardBodyChars
        ? [
            `${scenario.id}: ${persona}'s card body has ${cast.card.body.length} characters, more than ${scenarioLimits.cardBodyChars}.`,
          ]
        : []),
      ...(cast.history.length < scenarioLimits.minHistory ||
      cast.history.length > scenarioLimits.maxHistory
        ? [
            `${scenario.id}: ${persona} has ${cast.history.length} history items, not ${scenarioLimits.minHistory} or ${scenarioLimits.maxHistory}.`,
          ]
        : []),
      ...cast.history.flatMap((item) => [
        ...(item.owner === persona
          ? []
          : [
              `${scenario.id}: ${persona}'s history item ${item.seedKey} is owned by ${item.owner}.`,
            ]),
        ...(item.participants.includes(item.owner)
          ? []
          : [
              `${scenario.id}: history item ${item.seedKey} does not list its owner among its participants.`,
            ]),
      ]),
    ]),
    ...repeated.map(
      (key) =>
        `${scenario.id}: seed key ${key} names more than one object, so a recorded reply citing it is ambiguous.`,
    ),
  ];
};

/** One recorded model reply, keyed by what the replay route is asked for (`ReplayKey` without the scenario, which its run names). */
export interface RecordedReply {
  readonly kind: ModelTurnKind;
  readonly persona: PersonaId;
  /** 0 for a position or review; the ask's index for an answer. */
  readonly index: number;
  readonly mode: ReviewMode;
  /** The tool call's arguments as the model returned them; citations name objects as `seed:<seedKey>`, which the replay route resolves with `resolveSeedRefs`. */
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
