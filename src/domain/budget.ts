import type { Claim, EvidenceKind } from './types';

/**
 * The token caps of one model call (architecture.md, Flow 10). `budgetPrompt` estimates tokens as
 * characters divided by `charsPerToken`, which overcounts. The own lens holds the agent card, then
 * up to `memoryItems` memory items, then the ranked objects.
 */
export const promptBudget = {
  charsPerToken: 3,
  protocol: 900,
  brief: 1_200,
  ownLens: 1_900,
  card: 500,
  memory: 400,
  revealed: 1_000,
  prompt: 5_000,
  output: 1_500,
  perCall: 6_500,
} as const;

/** The excerpt lengths and counts the caps assume; `cardChars` bounds the card's excerpt and a seeded card page's body, and `memoryItemChars` the id, title and excerpt of one decision in a memory item, a third of the memory share, so the three most recent decisions always fit it. */
export const evidenceLimits = {
  cardChars: 1_500,
  memoryItems: 3,
  memoryItemChars: 400,
  lensExcerptChars: 600,
  briefItems: 8,
  briefExcerptChars: 300,
} as const;

/** The characters a rendered claim line adds to its id and text: its dash, colon, spaces and line break. */
export const claimLineChars = 5;

/** The characters a rendered claim line adds to each citation: its separator and its share of the brackets. */
export const citationChars = 3;

/** The line a review prompt shows under the other side's claims when none of them is shown (all held until their owner shares them, or cut by the budget), so the model is told there is nothing to target; it counts toward the revealed material. */
export const noOtherClaims =
  'None shown: no claim of theirs reached you, so there is no claim to target and gaps must be empty.';

/** The characters one claim counts toward the revealed material's share of `promptBudget`: its line as a prompt renders it, `- <id>: <text> [<citations>]`, counted at `claimLineChars` for the line and `citationChars` more than each citation, so the count is never below the rendered line. */
export const claimChars = (claim: Claim): number =>
  claimLineChars +
  claim.id.length +
  claim.text.length +
  claim.citations.reduce((total, objectId) => total + objectId.length + citationChars, 0);

/** A part of the own lens that `budgetPrompt` may drop. */
export type TrimmedPart = 'ranked' | 'memory';

/** What `budgetPrompt` drops until the prompt fits: the lowest-ranked lens objects first, then the oldest memory items. */
export const trimOrder: readonly TrimmedPart[] = ['ranked', 'memory'];

/** What `budgetPrompt` never trims. */
export const neverTrimmed = ['protocol', 'brief', 'card'] as const;

/** The evidence kinds the brief may hold: never the card or memory, which stay in their own seat's lens. */
export type BriefKind = Exclude<EvidenceKind, 'card' | 'memory'>;

/** Every kind a brief item may have. */
export const briefKinds: readonly BriefKind[] = ['work_item', 'comment', 'page'];
