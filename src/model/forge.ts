import { fetch } from '@forge/api';
import type { ModelIo } from './routes';

/**
 * The routes' outside world in a Forge function: `fetch` from `@forge/api`, the Forge Fetch API
 * through which a function reaches the backends the manifest declares under
 * `permissions.external.fetch.backend`
 * (https://developer.atlassian.com/platform/forge/runtime-reference/fetch-api-basic/), the system
 * clock and the encrypted Forge environment variables in `process.env`.
 */
export const forgeIo: ModelIo = {
  fetch,
  clock: { now: () => new Date() },
  env: process.env,
};
