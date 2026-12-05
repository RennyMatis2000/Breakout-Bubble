import { briefCandidates, isBriefKind, rankObjects, workItemIdOf, workItemTarget } from './brief';
import { evidenceLimits, promptBudget } from './budget';
import { crosses, crossing, isShared, otherSeat, sharedReaders } from './sharing';
import type {
  BriefItemStatus,
  Claim,
  CollabId,
  CollabState,
  EvidenceKind,
  EvidenceObject,
  ModelTurnKind,
  ObjectId,
  SeatId,
} from './types';

declare const visibleObjectBrand: unique symbol;

/** One object an agent may see, with the excerpt its prompt may quote; only `visibleSet()` in this file makes one, so a stored `EvidenceObject` is not one. */
export interface VisibleObject {
  readonly objectId: ObjectId;
  readonly kind: EvidenceKind;
  readonly title: string;
  readonly excerpt: string;
  readonly [visibleObjectBrand]: true;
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

/** The turn a view is for: a position or review turn's seat, or an answer turn's seat and the ask it answers. */
export type VisibleStep =
  | { readonly kind: 'position' | 'review'; readonly seat: SeatId }
  | { readonly kind: 'answer'; readonly seat: SeatId; readonly askId: string };

/** Why `visibleSet` built no view: the seat is not one of the collab's, the seat cannot read the work item or it was removed, a review or answer turn comes before the reveal, or the question is unknown, not for this seat or does not cross. */
export type VisibleRefusal =
  'unknown-seat' | 'missing-work-item' | 'not-revealed' | 'question-withheld';

/** A view, or why none could be built. */
export type VisibleResult =
  | { readonly ok: true; readonly view: VisibleView }
  | { readonly ok: false; readonly reason: VisibleRefusal };

/** The longest title a view carries; excerpts are cut to `evidenceLimits` (the brief and work item to `briefExcerptChars`, the card to `cardChars` and short enough that its id, title and excerpt fit the card's share of `promptBudget`, which `budgetPrompt` never trims, the rest of the lens to `lensExcerptChars`). */
export const visibleLimits = { titleChars: 200 } as const;

const keptStatuses: readonly BriefItemStatus[] = ['proposed', 'approved', 'withheld'];
const ownKinds: readonly EvidenceKind[] = ['card', 'memory', 'work_item', 'comment', 'page'];

const refuse = (reason: VisibleRefusal): VisibleResult => ({ ok: false, reason });

const toVisible = (row: EvidenceObject, excerptChars: number): VisibleObject =>
  Object.freeze({
    objectId: row.objectId,
    kind: row.kind,
    title: row.title.slice(0, visibleLimits.titleChars),
    excerpt: row.excerpt.slice(0, excerptChars),
  }) as VisibleObject;

const cardExcerptChars = (row: EvidenceObject): number =>
  Math.max(
    0,
    Math.min(
      evidenceLimits.cardChars,
      promptBudget.card * promptBudget.charsPerToken -
        row.objectId.length -
        Math.min(row.title.length, visibleLimits.titleChars),
    ),
  );

const firstPerObject = (rows: readonly EvidenceObject[]): readonly EvidenceObject[] => {
  const seen = new Set<ObjectId>();
  return rows.filter((row) => {
    if (seen.has(row.objectId)) return false;
    seen.add(row.objectId);
    return true;
  });
};

const freezeClaim = (claim: Claim): Claim =>
  Object.freeze({ id: claim.id, text: claim.text, citations: Object.freeze([...claim.citations]) });

const questionOf = (
  state: CollabState,
  seat: SeatId,
  other: SeatId,
  askId: string,
): VisibleContent['question'] => {
  const collabId = state.collab.id;
  const ask = state.asks.find((row) => row.collabId === collabId && row.id === askId);
  if (ask === undefined || ask.toSeat !== seat || ask.fromSeat !== other) return null;
  if (ask.status !== 'open' && ask.status !== 'answered') return null;
  const asked = crossing(state, { author: other, text: ask.question, citations: [] });
  if (asked.outcome !== 'share') return null;
  if (ask.gapId !== null) {
    const gap = state.gaps.find((row) => row.collabId === collabId && row.id === ask.gapId);
    if (gap === undefined || gap.raisedBy !== other) return null;
    const decision = crossing(state, { author: other, text: gap.text, citations: gap.citations });
    const key = { collabId, itemKind: 'gap', itemId: gap.id, owner: other } as const;
    if (!crosses(decision, state.holds, key)) return null;
  }
  return Object.freeze({ askId: ask.id, text: ask.question });
};

const otherClaimsOf = (state: CollabState, other: SeatId): readonly Claim[] => {
  const collabId = state.collab.id;
  const position = state.positions.find((row) => row.collabId === collabId && row.seat === other);
  if (position === undefined) return [];
  const idCounts = new Map<string, number>();
  for (const claim of position.claims) idCounts.set(claim.id, (idCounts.get(claim.id) ?? 0) + 1);
  return position.claims
    .filter((claim) => {
      const decision = crossing(state, {
        author: other,
        text: claim.text,
        citations: claim.citations,
      });
      const key = { collabId, itemKind: 'claim', itemId: claim.id, owner: other } as const;
      const unique = idCounts.get(claim.id) === 1;
      return (unique || decision.outcome === 'share') && crosses(decision, state.holds, key);
    })
    .map(freezeClaim);
};

/**
 * Builds exactly what one seat's agent may see at one turn, the only way to make a `VisibleView`
 * (architecture.md, Flows 3 to 5). Fails closed on stored state:
 *
 * - The work item comes from the seat's own row, or from another row the seat can read.
 * - The brief is the initiator's `approved` items that both people can read, never an object
 *   either seat holds as its card or memory, at most `evidenceLimits.briefItems`, ranked as
 *   `rankObjects` ranks them.
 * - The lens is the seat's own objects not already in the brief: its card first, then its memory
 *   in stored order (newest first, as the engine stores it), then the other objects ranked best
 *   first, as `budgetPrompt` expects.
 * - An object whose brief item is `removed`, or has a status that is not `proposed`, `approved` or
 *   `withheld`, is dropped from the brief and from both seats' lenses, except a seat's own card
 *   and memory rows, which no brief row touches.
 * - The other side's claims appear only in a review turn after the reveal, each only when
 *   `crosses` says so, and a claim whose id repeats in its position only when `crossing` itself
 *   shares it, so one shared hold row cannot let a second claim through; a position turn never
 *   carries them.
 * - An answer turn's question appears only when the ask is to this seat, open or answered, its
 *   question crosses and its gap, if any, crosses; otherwise there is no view.
 */
export const visibleSet = (state: CollabState, step: VisibleStep): VisibleResult => {
  const { collab } = state;
  const { seat } = step;
  const other = otherSeat(seat);
  if (other === null || !state.seats.some((row) => row.collabId === collab.id && row.seat === seat))
    return refuse('unknown-seat');

  const briefRows = state.briefItems.filter((item) => item.collabId === collab.id);
  const removed = new Set(
    briefRows.filter((item) => !keptStatuses.includes(item.status)).map((item) => item.objectId),
  );
  const workItemId = workItemIdOf(collab.workItemKey);
  const ownTarget = workItemTarget(state, seat);
  if (
    removed.has(workItemId) ||
    ownTarget.row === null ||
    !sharedReaders(state, workItemId)[seat]
  ) {
    return refuse('missing-work-item');
  }
  if (step.kind !== 'position' && collab.revealedAt === null) return refuse('not-revealed');

  let question: VisibleContent['question'] = null;
  if (step.kind === 'answer') {
    question = questionOf(state, seat, other, step.askId);
    if (question === null) return refuse('question-withheld');
  }

  const evidence = state.evidence.filter((row) => row.collabId === collab.id);
  const approved = new Set(
    briefRows.filter((item) => item.status === 'approved').map((item) => item.objectId),
  );
  const shared = briefCandidates(state).filter(
    (row) =>
      approved.has(row.objectId) &&
      !removed.has(row.objectId) &&
      isShared(sharedReaders(state, row.objectId)),
  );
  const brief = rankObjects(workItemTarget(state, collab.initiatorSeat), shared).slice(
    0,
    evidenceLimits.briefItems,
  );
  const inBrief = new Set(brief.map((row) => row.objectId));

  const own = firstPerObject(
    evidence.filter(
      (row) =>
        row.seat === seat &&
        ownKinds.includes(row.kind) &&
        row.objectId !== workItemId &&
        (!isBriefKind(row.kind) || (!removed.has(row.objectId) && !inBrief.has(row.objectId))),
    ),
  );
  const lens = [
    ...own.filter((row) => row.kind === 'card'),
    ...own.filter((row) => row.kind === 'memory'),
    ...rankObjects(
      ownTarget,
      own.filter((row) => isBriefKind(row.kind)),
    ),
  ].map((row) =>
    toVisible(row, row.kind === 'card' ? cardExcerptChars(row) : evidenceLimits.lensExcerptChars),
  );

  const position = state.positions.find((row) => row.collabId === collab.id && row.seat === seat);
  const content: VisibleContent = {
    collabId: collab.id,
    seat,
    kind: step.kind,
    mode: step.kind === 'review' && collab.echo === true ? 'devils-advocate' : 'normal',
    workItem: toVisible(ownTarget.row, evidenceLimits.briefExcerptChars),
    brief: Object.freeze(brief.map((row) => toVisible(row, evidenceLimits.briefExcerptChars))),
    lens: Object.freeze(lens),
    ownPosition:
      position === undefined
        ? null
        : Object.freeze({
            stance: position.stance,
            claims: Object.freeze(position.claims.map(freezeClaim)),
          }),
    otherClaims: Object.freeze(step.kind === 'review' ? otherClaimsOf(state, other) : []),
    question,
  };
  return { ok: true, view: Object.freeze(content) as VisibleView };
};
