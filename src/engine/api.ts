import type {
  AccountId,
  AgentView,
  CollabId,
  CommandResult,
  DecisionChoice,
  HoldItemRef,
  LensReads,
  LogView,
  ObjectId,
  OtherSeat,
  PanelView,
  PhaseSummary,
  QueryResult,
  SeatId,
  SeededHistory,
  TurnId,
  WaitingDecisionSummary,
} from '../domain';
import type { Ports } from './ports';

/** Who calls: the account from Forge's context, and the seat they act as. */
export interface Actor {
  readonly accountId: AccountId;
  readonly actAs: SeatId | null;
}

/** A call about one breakout. */
export interface CollabInput {
  readonly collabId: CollabId;
  readonly actor: Actor;
}

/**
 * The engine's commands and read queries for the resolvers and the Rovo actions.
 * They run SQL, pure rules and the lens read handed in, never a model call, so each fits a resolver and a Rovo action.
 */
export interface EngineApi {
  /** The panel for one viewer; without a collab id, the breakouts on the work item. */
  panel(input: {
    readonly workItemKey: string;
    readonly collabId: CollabId | null;
    readonly actor: Actor;
  }): Promise<PanelView>;
  /** The objects that went into one turn's prompt, as the viewer may see them. */
  agentView(input: CollabInput & { readonly turnId: TurnId }): Promise<QueryResult<AgentView>>;
  /** The audit log, as the viewer may see it. */
  log(input: CollabInput): Promise<QueryResult<LogView>>;
  /** The breakouts on a work item that the account takes part in. */
  phase(input: {
    readonly workItemKey: string;
    readonly accountId: AccountId;
  }): Promise<readonly PhaseSummary[]>;
  /** The decisions waiting on the account. */
  waitingDecisions(input: {
    readonly accountId: AccountId;
  }): Promise<readonly WaitingDecisionSummary[]>;

  /** Opens a breakout; the initiator's lens is read through `readLenses` as the initiator. */
  openCollab(input: {
    readonly workItemKey: string;
    readonly actor: Actor;
    readonly other: OtherSeat;
    readonly readLenses: LensReads['readForOpen'];
  }): Promise<CommandResult>;
  /** The invitee accepts; their lens is read through `readLenses` as them. */
  acceptInvite(
    input: CollabInput & { readonly readLenses: LensReads['readForAccept'] },
  ): Promise<CommandResult>;
  declineInvite(input: CollabInput): Promise<CommandResult>;
  withdraw(input: CollabInput): Promise<CommandResult>;
  /** The initiator approves the brief without the removed items; the invitee's objects are checked as the initiator. */
  approveBrief(
    input: CollabInput & {
      readonly removedObjectIds: readonly ObjectId[];
      readonly readLenses: LensReads['readForApprove'];
    },
  ): Promise<CommandResult>;
  /** The owner shares a held item; it cannot be recalled. */
  share(input: CollabInput & HoldItemRef): Promise<CommandResult>;
  /** The owner declines to share a held item. */
  decline(input: CollabInput & HoldItemRef): Promise<CommandResult>;
  decide(
    input: CollabInput & {
      readonly decisionId: string;
      readonly choice: DecisionChoice;
      readonly ownText: string | null;
    },
  ): Promise<CommandResult>;
  dismissGap(
    input: CollabInput & { readonly gapId: string; readonly reason: string },
  ): Promise<CommandResult>;
  reassign(input: CollabInput & { readonly decisionId: string }): Promise<CommandResult>;
  /** "I disagree": reopens a decision to its owner. */
  reopen(
    input: CollabInput & { readonly decisionId: string; readonly reason: string },
  ): Promise<CommandResult>;
  /** Reruns a failed turn; takes one of the site's daily starts. */
  retryTurn(input: CollabInput & { readonly turnId: TurnId }): Promise<CommandResult>;
  /** Opens the recorded run of a demo breakout waiting for quota; a second press returns the same replay. */
  openReplay(input: CollabInput): Promise<CommandResult>;
}

/**
 * Builds the engine. The composition root hands in the ports and the scenarios' seeded history, as
 * it hands the recorded replies to the replay route; `openCollab` and `acceptInvite` merge a persona
 * seat's history into its memory. There is no seeding command.
 */
export type CreateEngine = (ports: Ports, seededHistory: SeededHistory) => EngineApi;
