import type { LiveRoute, ModelTurnKind, PersonaId, Route, ScenarioId, TurnId } from './types';

/** A prompt built from a `VisibleView` by the domain's prompt budget. */
export interface Prompt {
  readonly system: string;
  readonly user: string;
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
}

/** One model call for one turn. */
export interface ModelCall {
  readonly turnId: TurnId;
  /** Set for a replayed collab: the call goes to the replay route only and no provider is called. */
  readonly replay: ReplayKey | null;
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
