/** This app's id, the uuid in manifest.yml's `app.id`; `forge-errors.test.ts` fails when the two differ. */
export const appId = '84ef0db4-1683-48c0-92b9-f91c99262da1';

const forgeHost = /(^|\.)atlassian-dev\.net$/;
const frameLine = /^ {4}at /;
const urlInFrame = /https?:\/\/[^\s()]+/g;

/** Whether a URL is one of this app's resources: on Forge's atlassian-dev.net hosts with the app's id as its first path segment, as in `<hash>.cdn.prod.atlassian-dev.net/<app id>/<environment id>/<deployment id>/panel/…`. Another app's resources and Forge's shared files, such as `forge.cdn.prod.atlassian-dev.net/global-bridge.js`, are not. */
export const isAppUrl = (url: string): boolean => {
  if (!URL.canParse(url)) return false;
  const { hostname, pathname } = new URL(url);
  return forgeHost.test(hostname) && pathname.split('/')[1] === appId;
};

/** Whether a console or page error is this app's: its source URL, or the URL in one of its stack's `    at` frames, is one of the app's resources. The message, including a stack's first `Name: message` line, never counts. */
export const isAppError = (sourceUrl: string, stack = ''): boolean =>
  [
    sourceUrl,
    ...stack
      .split('\n')
      .filter((line) => frameLine.test(line))
      .flatMap((line) => line.match(urlInFrame) ?? []),
  ].some(isAppUrl);
