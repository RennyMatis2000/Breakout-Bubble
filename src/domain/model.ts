import type { SeedObjects } from './replay';
import type { LiveRoute, ModelTurnKind, PersonaId, Route, ScenarioId, TurnId } from './types';
import type { ReviewMode } from './visible';

declare const promptBrand: unique symbol;

/** A prompt rendered from one `VisibleView`, branded so that only `budgetPrompt` in prompt.ts makes one. */
export interface Prompt {
  /** The protocol rules. */
  readonly system: string;
  /** The view, rendered with the own lens the budget kept. */
  readonly user: string;
  readonly [promptBrand]: true;
}

/** The tool the model must answer through, with the JSON schema of its arguments. */
export interface ModelTool {
  readonly name: string;
  readonly description: string;
  readonly parameters: Readonly<Record<string, unknown>>;
}

/** Which recorded reply the replay route returns. */
export interface ReplayKey {
  readonly scenarioId: ScenarioId;
  readonly kind: ModelTurnKind;
  readonly persona: PersonaId;
  /** 0 for a position or review; the ask's index for an answer. */
  readonly index: number;
  /** The mode the turn's prompt was built in, so a turn built in the wrong mode finds no reply. */
  readonly mode: ReviewMode;
}

/** What a recorded reply needs to answer one call of a demo collab: from a replayed collab's recorded run, or from the check set `REPLAY_SET` names. */
export interface ReplayRequest {
  readonly key: ReplayKey;
  /** `seedObjectsOf` over the collab's stored evidence, both seats. The replay route returns `resolveSeedRefs(output, seedObjects)`, so `checkCitations` runs on the collab's own object ids. */
  readonly seedObjects: SeedObjects;
  /** A replayed collab: the call goes to the replay route only and no provider is called. Otherwise the live routes answer, unless `REPLAY_SET` names a check set. */
  readonly replayed: boolean;
}

/** One model call for one turn. */
export interface ModelCall {
  readonly turnId: TurnId;
  /** Set for every call of a demo collab; null for a real collab, which has no recorded replies. */
  readonly replay: ReplayRequest | null;
  /** `budgetPrompt(view, protocol).prompt`, built from the turn's seat's `VisibleView`. */
  readonly prompt: Prompt;
  readonly tool: ModelTool;
  readonly maxCompletionTokens: number;
}

/** What one model call returned; only `output` uses up an attempt. */
export type ModelOutcome =
  | {
      readonly status: 'output';
      readonly route: Route;
      /** The tool call's arguments, unparsed; the domain parses them. */
      readonly output: unknown;
      readonly tokensIn: number;
      readonly tokensOut: number;
    }
  | {
      readonly status: 'rate-limited';
      readonly route: LiveRoute;
      readonly retryAfterSeconds: number;
    }
  | { readonly status: 'quota-spent' }
  | {
      readonly status: 'provider-error';
      readonly route: Route;
      readonly code: string;
      readonly retryAfterSeconds: number;
    };

/** The result of a one-token ping to one live route, for the setup report. */
export interface RoutePing {
  readonly route: LiveRoute;
  readonly ok: boolean;
  readonly latencyMs: number | null;
  readonly error: string | null;
}

/** What the model adapter's ping reports for the setup report: each live route's health, and the check set `REPLAY_SET` names, which then answers every turn whatever the routes' health. */
export interface ModelPing {
  readonly routes: readonly RoutePing[];
  /** The active check set's name, as in `held-answer`; null when `REPLAY_SET` is unset, as it must be where judges install. */
  readonly activeCheckSet: string | null;
}
