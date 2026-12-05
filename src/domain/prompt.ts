import { evidenceLimits, promptBudget, trimOrder } from './budget';
import type { TrimmedPart } from './budget';
import type { ModelTool } from './model';
import type { Claim, ObjectId } from './types';
import type { VisibleContent, VisibleObject, VisibleView } from './visible';

/** What a prompt always carries whole: its protocol rules and the tool whose JSON schema the reply follows. */
export interface PromptProtocol {
  readonly rules: string;
  readonly tool: ModelTool;
}

/** One own-lens object the budget dropped, and the part it came from. */
export interface DroppedObject {
  readonly objectId: ObjectId;
  readonly part: TrimmedPart;
}

/** The estimated tokens of each part of a prompt after trimming: characters divided by `promptBudget.charsPerToken`, rounded up. */
export interface PromptTokens {
  readonly protocol: number;
  readonly brief: number;
  readonly card: number;
  readonly memory: number;
  readonly ownLens: number;
  readonly revealed: number;
  readonly prompt: number;
}

/** What `budgetPrompt` keeps of a view's own lens, what it dropped and whether the prompt fits. */
export interface BudgetedPrompt {
  /** The own lens that goes into the prompt: the view's lens less the dropped objects, in the view's order, none of them cut short. */
  readonly lens: readonly VisibleObject[];
  /** The dropped objects in the order dropped: the lowest-ranked lens objects first, then the oldest memory items. */
  readonly dropped: readonly DroppedObject[];
  readonly tokens: PromptTokens;
  /** True when the own lens, its memory and the whole prompt are within `promptBudget`; false only when the parts never trimmed (the protocol, the brief, the card and the revealed material) are too large by themselves. */
  readonly fits: boolean;
}

/** The parts of a prompt the budget measures: the protocol and the content of a `VisibleView`. */
export type PromptParts = Pick<
  VisibleContent,
  'workItem' | 'brief' | 'lens' | 'ownPosition' | 'otherClaims' | 'question'
> & { readonly protocol: PromptProtocol };

const capChars = (tokens: number): number => tokens * promptBudget.charsPerToken;

const tokensOf = (chars: number): number => Math.ceil(chars / promptBudget.charsPerToken);

const objectChars = (object: VisibleObject): number =>
  object.objectId.length + object.title.length + object.excerpt.length;

const claimChars = (claim: Claim): number =>
  claim.id.length + claim.text.length + claim.citations.join('').length;

const sum = <T>(items: readonly T[], size: (item: T) => number): number =>
  items.reduce((total, item) => total + size(item), 0);

const partOf = (object: VisibleObject): TrimmedPart | 'card' =>
  object.kind === 'card' ? 'card' : object.kind === 'memory' ? 'memory' : 'ranked';

/**
 * Fits the parts of one prompt into `promptBudget`, for `budgetPrompt`, which takes them from a
 * `VisibleView` only. The view's lens lists the card, the memory items newest first and the ranked
 * objects best first; memory beyond `evidenceLimits.memoryItems` or its share is dropped oldest
 * first, then the parts in `trimOrder` are dropped from their ends until the own lens and the whole
 * prompt fit.
 */
export const budgetParts = (parts: PromptParts): BudgetedPrompt => {
  const { tool, rules } = parts.protocol;
  const protocolChars =
    rules.length +
    tool.name.length +
    tool.description.length +
    JSON.stringify(tool.parameters).length;
  const briefChars = objectChars(parts.workItem) + sum(parts.brief, objectChars);
  const revealedChars =
    (parts.ownPosition === null
      ? 0
      : parts.ownPosition.stance.length + sum(parts.ownPosition.claims, claimChars)) +
    sum(parts.otherClaims, claimChars) +
    (parts.question === null ? 0 : parts.question.askId.length + parts.question.text.length);
  const fixedChars = protocolChars + briefChars + revealedChars;

  const indexed = parts.lens.map((object, at) => ({ object, at, part: partOf(object) }));
  const cards = indexed.filter((entry) => entry.part === 'card');
  const kept: Record<TrimmedPart, typeof indexed> = {
    ranked: indexed.filter((entry) => entry.part === 'ranked'),
    memory: indexed.filter((entry) => entry.part === 'memory'),
  };
  const dropped: DroppedObject[] = [];
  const dropLast = (part: TrimmedPart): void => {
    const last = kept[part].at(-1);
    if (last === undefined) return;
    kept[part] = kept[part].slice(0, -1);
    dropped.push({ objectId: last.object.objectId, part });
  };

  const cardChars = sum(cards, (entry) => objectChars(entry.object));
  const memoryChars = (): number => sum(kept.memory, (entry) => objectChars(entry.object));
  const lensChars = (): number =>
    cardChars + memoryChars() + sum(kept.ranked, (entry) => objectChars(entry.object));
  const memoryOver = (): boolean =>
    kept.memory.length > evidenceLimits.memoryItems ||
    memoryChars() > capChars(promptBudget.memory);
  const lensOver = (): boolean =>
    lensChars() > capChars(promptBudget.ownLens) ||
    fixedChars + lensChars() > capChars(promptBudget.prompt);

  while (memoryOver()) dropLast('memory');
  for (const part of trimOrder) {
    while (lensOver() && kept[part].length > 0) dropLast(part);
  }

  const keptAt = new Set([...cards, ...kept.ranked, ...kept.memory].map((entry) => entry.at));
  return {
    lens: parts.lens.filter((_, at) => keptAt.has(at)),
    dropped,
    tokens: {
      protocol: tokensOf(protocolChars),
      brief: tokensOf(briefChars),
      card: tokensOf(cardChars),
      memory: tokensOf(memoryChars()),
      ownLens: tokensOf(lensChars()),
      revealed: tokensOf(revealedChars),
      prompt: tokensOf(fixedChars + lensChars()),
    },
    fits: !lensOver(),
  };
};

/**
 * Fits one turn's prompt into `promptBudget` (architecture.md, Flow 10), estimating tokens as
 * characters divided by `promptBudget.charsPerToken`, which overcounts. It drops the lowest-ranked
 * lens objects first and then the oldest memory items until the prompt fits, never trims the
 * protocol, the brief or the card, and reports what it dropped. The prompt builder renders the
 * view with the returned lens in place of the view's own.
 */
export const budgetPrompt = (view: VisibleView, protocol: PromptProtocol): BudgetedPrompt =>
  budgetParts({ ...view, protocol });
