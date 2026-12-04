import type {
  AccountId,
  Assignee,
  CardStatus,
  EvidenceKind,
  ObjectId,
  PersonaId,
  ScenarioId,
} from './types';

/** One object a lens read returned, before it is stored as evidence. */
export interface LensObject {
  readonly objectId: ObjectId;
  /** The seed key from the object's `SeedTag`, so a recorded reply's `seed:<seedKey>` resolves to `objectId`; null for a real collab's objects. */
  readonly seedKey: string | null;
  readonly kind: EvidenceKind;
  readonly title: string;
  readonly excerpt: string;
  readonly sourceUrl: string;
  /** Linked to the work item, which ranks it first in the brief. */
  readonly linkedToWorkItem: boolean;
  /** A comment with a role or group visibility restriction: only its own seat reads it, so it never crosses. */
  readonly restricted: boolean;
  /** A comment's work item key, as in `KAN-1`: an unrestricted comment is readable by whoever can read that work item. Null for every other kind. */
  readonly parentWorkItemKey: string | null;
}

/** What the batch reader check needs of one of the other seat's objects: one JQL `key in (...)` over its work items and comments' parents, one CQL `id in (...)` over its pages, and a restricted comment never readable by the other seat. */
export type ReaderCheck = Pick<LensObject, 'objectId' | 'restricted' | 'parentWorkItemKey'>;

/** One seat's lens: the objects that seat's agent may read, its agent card first when it has one. */
export interface SeatLens {
  readonly objects: readonly LensObject[];
  /** Whether the read found the person's agent card, or why not; the panel says which. */
  readonly cardStatus: CardStatus;
}

/** The seat the initiator picks: a persona for a demo collab, an account for a real one. */
export type OtherSeat =
  | { readonly kind: 'persona'; readonly persona: PersonaId }
  | { readonly kind: 'account'; readonly accountId: AccountId };

/** What `readForOpen` reads: the work item and the initiator's lens, as the initiator. */
export interface OpenLensRequest {
  readonly workItemKey: string;
  readonly initiator: AccountId;
  readonly other: OtherSeat;
}

/** One persona's lens, with the objects the other persona can read, from the seeded tags. */
export interface PersonaLens {
  readonly persona: PersonaId;
  readonly displayName: string;
  readonly domain: string;
  readonly lens: SeatLens;
  readonly readableByOther: readonly ObjectId[];
}

/** The reads for opening a collab: both persona lenses for a demo, the initiator's lens for a real collab, and in both the work item with its assignee, which `openCollab` stores on the collab. */
export type OpenLenses =
  | {
      readonly kind: 'demo';
      readonly scenarioId: ScenarioId;
      readonly workItem: LensObject;
      readonly assignee: Assignee | null;
      readonly initiator: PersonaLens;
      readonly other: PersonaLens;
    }
  | {
      readonly kind: 'real';
      readonly workItem: LensObject;
      readonly assignee: Assignee | null;
      readonly initiator: { readonly displayName: string; readonly lens: SeatLens };
      readonly other: { readonly accountId: AccountId; readonly displayName: string };
    };

/** What `readForAccept` reads, as the invitee: the initiator's stored objects as the reader check needs them. */
export interface AcceptLensRequest {
  readonly workItemKey: string;
  readonly invitee: AccountId;
  readonly initiatorObjects: readonly ReaderCheck[];
}

/** The invitee's lens and which of the initiator's objects the invitee can read. */
export interface AcceptLenses {
  readonly invitee: SeatLens;
  readonly initiatorReadable: readonly ObjectId[];
}

/** What `readForApprove` reads, as the initiator: the invitee's stored objects as the reader check needs them. */
export interface ApproveLensRequest {
  readonly workItemKey: string;
  readonly initiator: AccountId;
  readonly inviteeObjects: readonly ReaderCheck[];
}

/** Which of the invitee's objects the initiator can read. */
export interface ApproveLenses {
  readonly inviteeReadable: readonly ObjectId[];
}

/** The three lens reads of Flow 2, each run while its person is present, as them. */
export interface LensReads {
  readonly readForOpen: (request: OpenLensRequest) => Promise<OpenLenses>;
  readonly readForAccept: (request: AcceptLensRequest) => Promise<AcceptLenses>;
  readonly readForApprove: (request: ApproveLensRequest) => Promise<ApproveLenses>;
}
