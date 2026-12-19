import { claimChars, evidenceLimits, noOtherClaims, promptBudget, trimOrder } from './budget';
import type { TrimmedPart } from './budget';
import type { Claim, ObjectId } from './types';
import type { VisibleContent, VisibleObject, VisibleView } from './visible';

/** The tool the model must answer through, with the JSON schema of its arguments. */
export interface ModelTool {
  readonly name: string;
  readonly description: string;
  readonly parameters: Readonly<Record<string, unknown>>;
}

class Prompt {
  readonly system: string;
  readonly user: string;

  constructor(system: string, user: string) {
    this.system = system;
    this.user = user;
    this.#brand();
  }

  #brand(): void {
    Object.freeze(this);
  }
}

export type { Prompt };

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

interface Budget {
  readonly lens: readonly VisibleObject[];
  readonly dropped: readonly DroppedObject[];
  readonly tokens: PromptTokens;
  readonly fits: boolean;
}

declare const budgetedBrand: unique symbol;

/** One turn's prompt, what `budgetPrompt` kept of the view's own lens, what it dropped and whether the prompt fits; branded so that only `budgetPrompt` makes one. */
export interface BudgetedPrompt {
  /** The prompt for `ModelCall.prompt`: the protocol rules, and the view rendered with `lens` as its own lens. */
  readonly prompt: Prompt;
  /** The own lens that goes into the prompt: the view's lens less the dropped objects, in the view's order, none of them cut short. */
  readonly lens: readonly VisibleObject[];
  /** The dropped objects in the order dropped: the lowest-ranked lens objects first, then the oldest memory items. */
  readonly dropped: readonly DroppedObject[];
  readonly tokens: PromptTokens;
  /** True when the own lens, its memory and the whole prompt are within `promptBudget`; false only when the parts never trimmed (the protocol, the brief, the card and the revealed material) are too large by themselves. */
  readonly fits: boolean;
  readonly [budgetedBrand]: true;
}

type PromptParts = Pick<
  VisibleContent,
  'kind' | 'workItem' | 'brief' | 'lens' | 'ownPosition' | 'otherClaims' | 'question'
> & { readonly protocol: PromptProtocol };

const capChars = (tokens: number): number => tokens * promptBudget.charsPerToken;

const tokensOf = (chars: number): number => Math.ceil(chars / promptBudget.charsPerToken);

const objectChars = (object: VisibleObject): number =>
  object.objectId.length + object.title.length + object.excerpt.length;

const sum = <T>(items: readonly T[], size: (item: T) => number): number =>
  items.reduce((total, item) => total + size(item), 0);

const partOf = (object: VisibleObject): TrimmedPart | 'card' =>
  object.kind === 'card' ? 'card' : object.kind === 'memory' ? 'memory' : 'ranked';

const budgetParts = (parts: PromptParts): Budget => {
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
    (parts.kind === 'review' && parts.otherClaims.length === 0 ? noOtherClaims.length : 0) +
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

const objectLine = (object: VisibleObject): string =>
  `${object.objectId} (${object.kind}) ${object.title}${object.excerpt === '' ? '' : `: ${object.excerpt}`}`;

const claimLine = (claim: Claim): string =>
  `- ${claim.id}: ${claim.text}${claim.citations.length === 0 ? '' : ` [${claim.citations.join(', ')}]`}`;

const otherClaimLines = (parts: Pick<VisibleContent, 'kind' | 'otherClaims'>): readonly string[] =>
  parts.kind === 'review' && parts.otherClaims.length === 0
    ? [noOtherClaims]
    : parts.otherClaims.map(claimLine);

const section = (heading: string, lines: readonly string[]): readonly string[] =>
  lines.length === 0 ? [] : [[heading, ...lines].join('\n')];

const render = (view: VisibleView, lens: readonly VisibleObject[]): string =>
  [
    ...section('Work item:', [objectLine(view.workItem)]),
    ...section('Brief:', view.brief.map(objectLine)),
    ...section('Your lens:', lens.map(objectLine)),
    ...(view.ownPosition === null
      ? []
      : [
          [
            `Your sealed position: ${view.ownPosition.stance}`,
            ...view.ownPosition.claims.map(claimLine),
          ].join('\n'),
        ]),
    ...section("The other side's claims:", otherClaimLines(view)),
    ...(view.question === null ? [] : [`Question: ${view.question.text}`]),
  ].join('\n\n');

/**
 * Builds one turn's prompt from the seat's `VisibleView`, the only way to make a `Prompt` or a
 * `BudgetedPrompt`, so nothing outside the view reaches a model (guardrails.md, other). It fits the
 * prompt into `promptBudget` (architecture.md, Flow 10), estimating tokens as characters divided by
 * `promptBudget.charsPerToken`, which overcounts. The view's lens lists the card, the memory items
 * newest first and the ranked objects best first; memory beyond `evidenceLimits.memoryItems` or its
 * share is dropped oldest first, then the lowest-ranked lens objects and then the oldest memory
 * items until the prompt fits. It never trims the protocol, the brief or the card, and reports what
 * it dropped.
 *
 * The prompt's `system` is `protocol.rules`. Its `user` renders the view with the kept lens in
 * sections (the work item, the brief, the own lens, the own sealed position, the other side's
 * claims, the question), each object on one line as `<id> (<kind>) <title>: <excerpt>` and each
 * claim as `- <id>: <text> [<citations>]`, so every id appears exactly as a reply must cite it. A
 * review whose view shows none of the other side's claims gets `noOtherClaims` under that heading
 * instead, so its model returns no gaps rather than guessing ids.
 *
 * `Prompt` is a frozen instance of a class this file exports as a type only, so no other module
 * can construct one, and a copy such as `{ ...prompt, user }` lacks the private member `#brand` and
 * is not a `Prompt`.
 */
export const budgetPrompt = (view: VisibleView, protocol: PromptProtocol): BudgetedPrompt => {
  const budget = budgetParts({ ...view, protocol });
  const prompt = new Prompt(protocol.rules, render(view, budget.lens));
  return Object.freeze({ ...budget, prompt }) as BudgetedPrompt;
};
