import { makeResolver } from '@forge/resolver';
import type { AdminCalls, Scenario, SetupView } from '../domain';
import { createLogger } from '../log';
import type { Logger } from '../log';
import type { ModelRoutes } from '../model';
import {
  checkCanSetUp,
  checkConfluence,
  forgeSeedRequest,
  scenarios as defaultScenarios,
  seedDemo,
  setupView,
} from '../seed';
import type { SeedRegistry, SeedRequest } from '../seed';

/** Optional dependencies for `createAdminResolver`, injected in unit tests. */
export interface AdminResolverDeps {
  readonly request?: SeedRequest;
  readonly scenarios?: readonly Scenario[];
  readonly logger?: Logger;
  readonly now?: () => string;
  readonly preferredProjectKey?: string;
  readonly registry?: SeedRegistry;
}

const contextString = (context: unknown, key: string): string | undefined => {
  if (typeof context !== 'object' || context === null) return undefined;
  const value = (context as Record<string, unknown>)[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
};

const accountFromContext = (context: unknown): string => {
  const accountId = contextString(context, 'accountId');
  if (accountId === undefined) {
    throw new Error('The call carries no signed-in account.');
  }
  return accountId;
};

/** The untyped handler functions behind `createAdminResolver`, exposed for direct unit testing. */
export const createAdminHandlers = (routes: ModelRoutes, deps: AdminResolverDeps = {}) => {
  const request = deps.request ?? forgeSeedRequest;
  const targetScenarios = deps.scenarios ?? defaultScenarios;
  const logger = deps.logger ?? createLogger();
  const now = deps.now ?? (() => new Date().toISOString());

  return {
    getSetup: async (context: unknown): Promise<SetupView> => {
      accountFromContext(context);
      const [canSetUp, confluence, ping] = await Promise.all([
        checkCanSetUp(request, logger),
        checkConfluence(request, logger),
        routes.ping(),
      ]);
      return setupView(ping, now(), {
        canSetUp,
        confluence: confluence.status,
        lastRun: null,
      });
    },
    setUpDemo: async (context: unknown): Promise<SetupView> => {
      accountFromContext(context);
      const canSetUp = await checkCanSetUp(request, logger);
      if (!canSetUp) {
        const [confluence, ping] = await Promise.all([
          checkConfluence(request, logger),
          routes.ping(),
        ]);
        return setupView(ping, now(), {
          canSetUp: false,
          confluence: confluence.status,
          lastRun: null,
        });
      }
      const ranAt = now();
      const siteUrl = contextString(context, 'siteUrl');
      const installationId =
        contextString(context, 'installContext') ?? contextString(context, 'cloudId');
      const [result, ping] = await Promise.all([
        seedDemo({
          request,
          scenarios: targetScenarios,
          logger,
          now: ranAt,
          ...(deps.preferredProjectKey === undefined
            ? {}
            : { preferredProjectKey: deps.preferredProjectKey }),
          ...(siteUrl === undefined ? {} : { siteUrl }),
          ...(installationId === undefined ? {} : { installationId }),
          ...(deps.registry === undefined ? {} : { registry: deps.registry }),
        }),
        routes.ping(),
      ]);
      return setupView(ping, ranAt, {
        canSetUp: true,
        confluence: result.confluence,
        lastRun: { ranAt: result.ranAt, scenarios: result.scenarios },
      });
    },
  };
};

/** The admin page's resolver: checks admin access from Forge context, reports connectivity and runs idempotent demo seeding. */
export const createAdminResolver = (routes: ModelRoutes, deps: AdminResolverDeps = {}) => {
  const handlers = createAdminHandlers(routes, deps);
  return makeResolver<AdminCalls>({
    getSetup: ({ context }) => handlers.getSetup(context),
    setUpDemo: ({ context }) => handlers.setUpDemo(context),
  });
};
