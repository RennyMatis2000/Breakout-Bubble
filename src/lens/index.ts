import type { LensReads } from '../domain';
import { createLogger } from '../log';
import { forgeCloudId, forgeLensRequest, forgeTeamworkGraphRequest } from './forge';
import { createLensReads } from './reads';
import { teamworkGraphQueryKeyVariable } from './teamwork-graph';

export { AccountLensSource } from './account';
export { forgeCloudId, forgeLensRequest, forgeTeamworkGraphRequest } from './forge';
export { PersonaLensSource } from './persona';
export { createLensReads } from './reads';
export type { LensDeps, LensScenario } from './reads';
export { LensError } from './rest';
export type { LensActor, LensCall, LensProduct, LensRequest, LensResponse } from './rest';
export {
  teamworkGraphLensCypher,
  TeamworkGraphLensSource,
  teamworkGraphQueryKeyVariable,
} from './teamwork-graph';
export type { TeamworkGraphDeps, TeamworkGraphRequest } from './teamwork-graph';

/**
 * The three lens reads of Flow 2 through Forge. No scenario is cast here, since this module may not
 * import `src/seed`: a demo open fails closed with `scenario-not-cast` until the caller builds its
 * reads with `createLensReads` and the seeded scenarios. A real account's lens adds Teamwork Graph
 * when the environment variable `teamworkGraphQueryKeyVariable` names a registered query.
 */
export const lensReads: LensReads = createLensReads({
  request: forgeLensRequest,
  scenarios: [],
  logger: createLogger(),
  teamworkGraph: {
    request: forgeTeamworkGraphRequest,
    queryKey: process.env[teamworkGraphQueryKeyVariable],
    cloudId: forgeCloudId,
  },
});
