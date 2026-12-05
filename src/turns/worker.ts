import { budgetPrompt, modelTools, promptBudget } from '../domain';
import type { ModelTool, Prompt, PromptTokens } from '../domain';
import type {
  DecisionPublisher,
  DeliveryOutcome,
  ModelAdapter,
  TurnEvent,
  TurnWork,
} from '../engine';
import type { Logger } from '../log';
import { turnProtocol } from './prompt';
import { runPublish } from './publish';

/** What the turns worker drives: the engine's turn steps, the model adapter and the decision publisher. */
export interface TurnsWorkerPorts {
  readonly work: TurnWork;
  readonly model: ModelAdapter;
  readonly publisher: DecisionPublisher;
  readonly logger: Logger;
  /** A fresh lease token per delivery. */
  readonly newLeaseToken: () => string;
}

/** Handles one turn event and says whether the queue should deliver it again. */
export type TurnsWorker = (event: TurnEvent) => Promise<DeliveryOutcome>;

const caps = [
  'protocol',
  'brief',
  'card',
  'memory',
  'ownLens',
  'revealed',
  'prompt',
] as const satisfies readonly (keyof PromptTokens & keyof typeof promptBudget)[];

/** The sections of a budgeted prompt over their cap in `promptBudget`. */
export const overCaps = (tokens: PromptTokens): readonly string[] =>
  caps.filter((part) => tokens[part] > promptBudget[part]);

/** The estimated tokens of one model call as sent: the rendered prompt, the tool and the most the reply may use. */
export const callTokens = (prompt: Prompt, tool: ModelTool): number =>
  Math.ceil(
    (prompt.system.length +
      prompt.user.length +
      tool.name.length +
      tool.description.length +
      JSON.stringify(tool.parameters).length) /
      promptBudget.charsPerToken,
  ) + promptBudget.output;

/**
 * Builds the turns worker (architecture.md, Flow 9): it claims the turn through the engine, renders
 * the prompt from the claim's `VisibleView`, refuses to send a call over the per-call budget or a
 * section cap, calls the model once and hands the outcome back to the engine. A publish turn writes
 * the decision page through the publisher instead.
 */
export const createTurnsWorker =
  ({ work, model, publisher, logger, newLeaseToken }: TurnsWorkerPorts): TurnsWorker =>
  async (event) => {
    const start = await work.begin(event, newLeaseToken());
    if (start.kind === 'settled') return { status: 'done' };
    if (start.kind === 'busy') return { status: 'retry', afterSeconds: start.retryAfterSeconds };
    if (start.kind === 'publish') return runPublish(work, publisher, logger, start.turn);
    const { turn } = start;
    const tool = modelTools[turn.kind];
    const budgeted = budgetPrompt(
      turn.view,
      turnProtocol({
        kind: turn.kind,
        seat: turn.view.seat,
        mode: turn.view.mode,
        tool,
        previousError: turn.previousError,
      }),
    );
    const { prompt } = budgeted;
    const shown = [turn.view.workItem, ...turn.view.brief, ...budgeted.lens];
    const objectIds = [
      ...new Set([
        ...shown.map((object) => object.objectId),
        ...turn.view.otherClaims.flatMap((claim) => claim.citations),
      ]),
    ];
    const over = [
      ...overCaps(budgeted.tokens),
      ...(budgeted.fits ? [] : ['fit']),
      ...(callTokens(prompt, tool) > promptBudget.perCall ? ['perCall'] : []),
    ];
    if (over.length > 0) {
      logger.warn('turn.over-budget', { turnId: event.turnId, errorCode: over.join(',') });
      await work.abandon(turn, 'over-budget');
      return { status: 'done' };
    }
    const outcome = await model.call({
      turnId: event.turnId,
      replay: turn.replay,
      prompt,
      tool,
      maxCompletionTokens: promptBudget.output,
    });
    return work.finish(turn, { outcome, objectIds });
  };
