import { randomUUID } from 'node:crypto';
import { Queue } from '@forge/events';
import { createDecisionPublisher } from './confluence';
import type { ScenarioId, SeededHistory } from './domain';
import { createEngine, createTurnWork } from './engine/ports';
import type { EngineOptions, Ports } from './engine/ports';
import { castLensScenarios } from './lens';
import { createLogger } from './log';
import { createModelRoutes, forgeIo } from './model';
import { createNotifier } from './notify';
import { createAdminResolver, createPanelResolver } from './resolvers';
import { createMcpActions, createRovoActions } from './rovo';
import { recordedRuns, scenarios } from './seed';
import {
  admitSiteRequest,
  createRequestGuards,
  createForgeSeedRegistry,
  createForgeStore,
  requestMigration,
  runMigrations,
} from './store';

import {
  createForgeTurnQueue,
  createForgeTurnsConsumer,
  createTurnsWorker,
  turnsQueue,
} from './turns';

/** The environment variable that sets how many breakouts the site may start per UTC day. */
export const startsPerDayVariable = 'BREAKOUT_STARTS_PER_DAY';

/** The day's starts the variable sets, or undefined for the engine's default when it is unset or not a positive whole number. */
export const startsPerDayOf = (value: string | undefined): number | undefined => {
  const parsed = Number(value?.trim() ?? '');
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
};

const logger = createLogger();
const model = createModelRoutes({ io: forgeIo, logger, recordedRuns });
const publisher = createDecisionPublisher();
const ports: Ports = {
  store: createForgeStore(),
  queue: createForgeTurnQueue(new Queue({ key: turnsQueue })),
  notifier: createNotifier(),
  clock: { now: () => new Date() },
  model,
  publisher,
};
const startsPerDay = startsPerDayOf(process.env[startsPerDayVariable]);
const options: EngineOptions = { logger, ...(startsPerDay === undefined ? {} : { startsPerDay }) };
const seededHistory: SeededHistory = Object.fromEntries(
  scenarios.map((scenario): [ScenarioId, SeededHistory[ScenarioId]] => [
    scenario.id,
    { alex: scenario.personas.alex.history, sam: scenario.personas.sam.history },
  ]),
);
const engine = createEngine(ports, seededHistory, options);
const work = createTurnWork(ports, options);
castLensScenarios(scenarios);
const actions = createRovoActions(engine);
const mcpActions = createMcpActions(engine);

const guards = createRequestGuards(admitSiteRequest);

/** The issue panel's resolver, on the real engine. */
export const panelResolver = guards.panel(createPanelResolver(engine));

/** The admin page's resolver. */
export const adminResolver = guards.admin(
  createAdminResolver(model, { registry: createForgeSeedRegistry({ logger }) }),
);

/** The turns queue consumer: one turn per event, on the real engine, model routes and decision publisher. */
export const turnsConsumer = createForgeTurnsConsumer(
  createTurnsWorker({ work, model, publisher, logger, newLeaseToken: randomUUID }),
  logger,
);

/** The hourly sweep that pushes again any turn whose push was lost while nobody read its panel (Flow 9, step 6). */
export const sweepTurns = async (): Promise<void> => {
  const swept = await work.sweep();
  logger.info('turns.swept', { count: swept });
};

/** The migrations queue consumer; a failure throws, so the queue delivers the event again. */
export const migrationConsumer = async (): Promise<void> => {
  const applied = await runMigrations();
  logger.info('migrations.applied', { count: applied.length });
};

/** Pushes one migration event on install, on a major upgrade and every hour. */
export const enqueueMigration = async (event: unknown): Promise<void> => {
  const fromLifecycle = typeof event === 'object' && event !== null && 'eventType' in event;
  await requestMigration(fromLifecycle ? 'lifecycle' : 'hourly');
};

/** The `start-breakout` Rovo action. */
export const startBreakout = guards.action(actions.startBreakout);

/** The `get-breakout-phase` Rovo action. */
export const getBreakoutPhase = guards.action(actions.getBreakoutPhase);

/** The `list-waiting-decisions` Rovo action. */
export const listWaitingDecisions = guards.action(actions.listWaitingDecisions);

/** The `open-mcp-breakout` MCP tool: opens a real breakout with the caller's own seat as an `mcp` seat. */
export const openMcpBreakout = guards.action(mcpActions.openMcpBreakout);

/** The `accept-mcp-invite` MCP tool: accepts an invitation with the caller's seat as an `mcp` seat. */
export const acceptMcpInvite = guards.action(mcpActions.acceptMcpInvite);

/** The `get-seat-visible-view` MCP tool: what the caller's own `mcp` seat may cite while sealing. */
export const getSeatVisibleView = guards.action(mcpActions.getSeatVisibleView);

/** The `submit-seat-position` MCP tool: seals the caller's own `mcp` seat's position. */
export const submitSeatPosition = guards.action(mcpActions.submitSeatPosition);
