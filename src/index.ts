import { createLogger } from './log';
import { createModelRoutes, forgeIo } from './model';
import { createAdminResolver, createPanelResolver } from './resolvers';
import { createRovoActions } from './rovo';
import { requestMigration, runMigrations } from './store';
import { FakeEngine } from './testing';
import { createTurnsConsumer } from './turns';

const logger = createLogger();
const engine = new FakeEngine();
const actions = createRovoActions(engine);

/** The issue panel's resolver, on the scripted engine until the real engine is wired. */
export const panelResolver = createPanelResolver(engine);

/** The admin page's resolver. */
export const adminResolver = createAdminResolver(
  createModelRoutes({ io: forgeIo, logger, recordedRuns: [] }),
);

/** The turns queue consumer. */
export const turnsConsumer = createTurnsConsumer(logger);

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
export const startBreakout = actions.startBreakout;

/** The `get-breakout-phase` Rovo action. */
export const getBreakoutPhase = actions.getBreakoutPhase;

/** The `list-waiting-decisions` Rovo action. */
export const listWaitingDecisions = actions.listWaitingDecisions;
