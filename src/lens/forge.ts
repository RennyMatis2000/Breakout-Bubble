import api from '@forge/api';
import type { LensRequest } from './rest';

const parsed = (body: string): unknown => {
  if (body === '') return null;
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return null;
  }
};

/**
 * The lens's REST port in a Forge function: `requestJira` and `requestConfluence` as the app with
 * `asApp()`, or as the person whose call this is with `asUser()`, which takes no account id, so the
 * app never acts for anyone but the present user.
 */
export const forgeLensRequest: LensRequest = async ({ product, as, method, route, body }) => {
  const client = as === 'app' ? api.asApp() : api.asUser();
  const init = {
    method,
    headers: {
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
  const response =
    product === 'jira'
      ? await client.requestJira(route, init)
      : await client.requestConfluence(route, init);
  return { status: response.status, body: parsed(await response.text()) };
};
