import type { Claim, CollabId, EvidenceKind, ModelTurnKind, ObjectId, SeatId } from './types';

/** One object an agent may see, with the excerpt its prompt may quote. */
export interface VisibleObject {
  readonly objectId: ObjectId;
  readonly kind: EvidenceKind;
  readonly title: string;
  readonly excerpt: string;
}

/** The review mode: devil's-advocate when the sealed positions echo each other. */
export type ReviewMode = 'normal' | 'devils-advocate';

/** What one agent may see at one step, before it is branded. */
export interface VisibleContent {
  readonly collabId: CollabId;
  readonly seat: SeatId;
  readonly kind: ModelTurnKind;
  readonly mode: ReviewMode;
  readonly workItem: VisibleObject;
  /** The approved brief items, removed items excluded. */
  readonly brief: readonly VisibleObject[];
  /** The seat's own lens, ranked, removed brief items excluded. */
  readonly lens: readonly VisibleObject[];
  /** The seat's own sealed position, once sealed. */
  readonly ownPosition: { readonly stance: string; readonly claims: readonly Claim[] } | null;
  /** The other side's claims that cross, after the reveal only. */
  readonly otherClaims: readonly Claim[];
  /** The question an answer turn answers. */
  readonly question: { readonly askId: string; readonly text: string } | null;
}

declare const visibleBrand: unique symbol;

/** Exactly what one agent may see at one step; only `visibleSet()` in this file constructs one. */
export type VisibleView = VisibleContent & { readonly [visibleBrand]: true };
