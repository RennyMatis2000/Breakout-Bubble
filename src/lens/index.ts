import type { LensReads } from '../domain';
import { createLogger } from '../log';
import { forgeLensRequest } from './forge';
import { createLensReads } from './reads';

export { AccountLensSource } from './account';
export { forgeLensRequest } from './forge';
export { PersonaLensSource } from './persona';
export { createLensReads } from './reads';
export type { LensDeps, LensScenario } from './reads';
export { LensError } from './rest';
export type { LensActor, LensCall, LensProduct, LensRequest, LensResponse } from './rest';

/**
 * The three lens reads of Flow 2 through Forge. No scenario is cast here, since this module may not
 * import `src/seed`: a demo open fails closed with `scenario-not-cast` until the caller builds its
 * reads with `createLensReads` and the seeded scenarios.
 */
export const lensReads: LensReads = createLensReads({
  request: forgeLensRequest,
  scenarios: [],
  logger: createLogger(),
});
