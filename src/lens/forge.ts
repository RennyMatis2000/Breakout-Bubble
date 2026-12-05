import api, { getAppContext } from '@forge/api';
import type { LensRequest } from './rest';
import type { TeamworkGraphRequest } from './teamwork-graph';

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

/** The Teamwork Graph port in a Forge function: `requestTeamworkGraph` as the person whose call this is, never as the app. */
export const forgeTeamworkGraphRequest: TeamworkGraphRequest = async (query, variables) => {
  const response = await api.asUser().requestTeamworkGraph(query, variables);
  return { status: response.status, body: parsed(await response.text()) };
};

/** This site's cloud id from the installation's contexts, or null when the runtime names none. */
export const forgeCloudId = (): string | null =>
  getAppContext().installation?.contexts.find((context) => context.cloudId !== undefined)
    ?.cloudId ?? null;
