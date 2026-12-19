import type { AnswerView, AskStatus, AskView, DecisionView, GapView } from '../../../domain';
import type { LozengeAppearance } from '../panel/format';

/** One ask paired with its attached answer when answered. */
export interface AttachedAskAnswer {
  readonly ask: AskView | null;
  readonly answer: AnswerView;
}

/** Semantic lozenge appearance for an ask status. */
export const askStatusAppearance = (status: AskStatus): LozengeAppearance => {
  switch (status) {
    case 'open':
      return 'inprogress';
    case 'answered':
      return 'success';
    case 'withheld':
      return 'warning';
    case 'expired':
      return 'neutral';
  }
};

/** Collects answers attached to one gap, paired with their originating ask when visible/listed. */
export const answersForGap = (
  gap: Pick<GapView, 'answers'>,
  asks: readonly AskView[],
): readonly AttachedAskAnswer[] => {
  const byId = new Map(asks.map((ask) => [ask.id, ask]));
  return gap.answers.map((answer) => ({ ask: byId.get(answer.askId) ?? null, answer }));
};

/** Collects all answers attached to the gaps referenced by one decision card. */
export const answersForDecision = (
  decision: Pick<DecisionView, 'gapIds'>,
  gaps: readonly GapView[],
  asks: readonly AskView[],
): readonly AttachedAskAnswer[] => {
  if (decision.gapIds.length === 0) return [];
  const wanted = new Set(decision.gapIds);
  const byId = new Map(asks.map((ask) => [ask.id, ask]));
  const items: AttachedAskAnswer[] = [];
  for (const gap of gaps) {
    if (!wanted.has(gap.id)) continue;
    for (const answer of gap.answers) {
      items.push({ ask: byId.get(answer.askId) ?? null, answer });
    }
  }
  return items;
};

/** Counts how many answers on a breakout are currently held and actionable by the viewer. */
export const actionableHeldAnswers = (gaps: readonly GapView[]): number =>
  gaps.reduce(
    (sum, gap) =>
      sum + gap.answers.filter((answer) => answer.hold?.canShare || answer.hold?.canDecline).length,
    0,
  );

const tableRule = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

/** A model's text as plain sentences for the panel, which shows no markdown: drops headings' hashes, emphasis, code ticks, line breaks and table rules, and turns table cells into a run separated by semicolons. */
export const plainText = (text: string): string =>
  text
    .replace(/<br\s*\/?>/gi, ' ')
    .split('\n')
    .filter((line) => !tableRule.test(line))
    .map((line) =>
      line
        .replace(/^\s*#{1,6}\s+/, '')
        .replace(/^\s*\|(.*)\|\s*$/, '$1')
        .replace(/\s*\|\s*/g, '; ')
        .replace(/\*\*|__|`/g, ''),
    )
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
