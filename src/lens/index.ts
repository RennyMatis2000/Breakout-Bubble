import type { LensReads } from '../domain';
import { createLogger } from '../log';
import { forgeCloudId, forgeLensRequest, forgeTeamworkGraphRequest } from './forge';
import { createCastLensReads } from './reads';
import type { LensScenario } from './reads';
import { teamworkGraphQueryKeyVariable } from './teamwork-graph';

export { AccountLensSource } from './account';
export { forgeCloudId, forgeLensRequest, forgeTeamworkGraphRequest } from './forge';
export { PersonaLensSource } from './persona';
export { createCastLensReads, createLensReads } from './reads';
export type { CastLensReads, LensDeps, LensScenario } from './reads';
export { LensError } from './rest';
export type { LensActor, LensCall, LensProduct, LensRequest, LensResponse } from './rest';
export {
  teamworkGraphLensCypher,
  TeamworkGraphLensSource,
  teamworkGraphQueryKeyVariable,
} from './teamwork-graph';
export type { TeamworkGraphDeps, TeamworkGraphRequest } from './teamwork-graph';

const forgeLensReads = createCastLensReads({
  request: forgeLensRequest,
  logger: createLogger(),
  teamworkGraph: {
    request: forgeTeamworkGraphRequest,
    queryKey: process.env[teamworkGraphQueryKeyVariable],
    cloudId: forgeCloudId,
  },
});

/**
 * The three lens reads of Flow 2 through Forge, on the scenarios `castLensScenarios` last cast.
 * This module may not import `src/seed`, so until the composition root casts the seeded scenarios
 * a demo open fails closed with `scenario-not-cast`. A real account's lens adds Teamwork Graph
 * when the environment variable `teamworkGraphQueryKeyVariable` names a registered query.
 */
export const lensReads: LensReads = forgeLensReads.reads;

/** Casts the seeded scenarios into `lensReads`; the composition root calls it once at startup. */
export const castLensScenarios = (scenarios: readonly LensScenario[]): void => {
  forgeLensReads.cast(scenarios);
};
