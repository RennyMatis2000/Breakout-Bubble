import type { OtherSeat } from './lens';
import type {
  AgentView,
  HoldItemRef,
  LogView,
  MeasuredComparisonView,
  PanelView,
  RealtimeSubscription,
  SetupView,
} from './panel';
import type { CollabId, DecisionChoice, ObjectId, Phase, SeatId, TurnId } from './types';

/** Why a command or query was refused. */
export interface CommandError {
  readonly code:
    | 'not-found'
    | 'not-allowed'
    | 'wrong-phase'
    | 'budget-spent'
    | 'invalid-input'
    | 'conflict'
    | 'unavailable';
  readonly message: string;
  /** When a refusal for the day's budget or quota lifts. */
  readonly retryAt: string | null;
}

/** The outcome of one command: the collab's phase and version after it, or why it was refused. */
export type CommandResult =
  | {
      readonly ok: true;
      readonly collabId: CollabId;
      readonly phase: Phase;
      readonly version: number;
    }
  | { readonly ok: false; readonly error: CommandError };

/** A read that may be refused. */
export type QueryResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: CommandError };

/** Names a breakout and the seat the viewer acts as. */
export interface CollabCall {
  readonly collabId: CollabId;
  readonly actAs: SeatId | null;
}

/** The issue panel's resolver calls; the work item and the account always come from Forge's context. */
export type PanelCalls = {
  getPanel: (input: {
    readonly collabId: CollabId | null;
    readonly actAs: SeatId | null;
  }) => PanelView;
  getAgentView: (input: CollabCall & { readonly turnId: TurnId }) => QueryResult<AgentView>;
  getLog: (input: CollabCall) => QueryResult<LogView>;
  getSubscription: (input: CollabCall) => QueryResult<RealtimeSubscription>;
  getMeasuredComparison: () => MeasuredComparisonView;
  openCollab: (input: { readonly other: OtherSeat }) => CommandResult;
  acceptInvite: (input: CollabCall) => CommandResult;
  declineInvite: (input: CollabCall) => CommandResult;
  withdraw: (input: CollabCall) => CommandResult;
  approveBrief: (
    input: CollabCall & { readonly removedObjectIds: readonly ObjectId[] },
  ) => CommandResult;
  share: (input: CollabCall & HoldItemRef) => CommandResult;
  decline: (input: CollabCall & HoldItemRef) => CommandResult;
  decide: (
    input: CollabCall & {
      readonly decisionId: string;
      readonly choice: DecisionChoice;
      readonly ownText: string | null;
    },
  ) => CommandResult;
  dismissGap: (
    input: CollabCall & { readonly gapId: string; readonly reason: string },
  ) => CommandResult;
  reassign: (input: CollabCall & { readonly decisionId: string }) => CommandResult;
  reopen: (
    input: CollabCall & { readonly decisionId: string; readonly reason: string },
  ) => CommandResult;
  retryTurn: (input: CollabCall & { readonly turnId: TurnId }) => CommandResult;
  openReplay: (input: CollabCall) => CommandResult;
};

/** The admin page's resolver calls. */
export type AdminCalls = {
  getSetup: () => SetupView;
  setUpDemo: () => SetupView;
};
