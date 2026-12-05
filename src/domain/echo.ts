import type { Claim, ObjectId } from './types';

/** What the echo check reads of a sealed position: its stance and its claims' citations. */
export interface EchoInput {
  readonly stance: string;
  readonly claims: readonly Pick<Claim, 'citations'>[];
}

/** The citation Jaccard at or above which two positions with the same stance echo each other. */
export const echoThreshold = 0.5;

/** What the echo check found between the two sealed positions. */
export interface EchoCheck {
  readonly echo: boolean;
  readonly sameStance: boolean;
  /** Shared citations over all citations of both positions; 0 when neither cites anything. */
  readonly jaccard: number;
}

/** A stance folded for comparison: case, punctuation and spacing ignored. */
export const stanceKey = (stance: string): string =>
  stance
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const citationSet = (position: EchoInput): ReadonlySet<ObjectId> =>
  new Set(position.claims.flatMap((claim) => claim.citations));

/**
 * The echo check of Flow 4, a pure function of the two sealed positions: they echo when their
 * stances are the same and their citation sets' Jaccard index is at least `echoThreshold`.
 */
export const echo = (a: EchoInput, b: EchoInput): EchoCheck => {
  const left = citationSet(a);
  const right = citationSet(b);
  const shared = [...left].filter((id) => right.has(id)).length;
  const union = left.size + right.size - shared;
  const jaccard = union === 0 ? 0 : shared / union;
  const sameStance = stanceKey(a.stance) === stanceKey(b.stance);
  return { echo: sameStance && jaccard >= echoThreshold, sameStance, jaccard };
};
