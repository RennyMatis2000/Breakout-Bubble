const appHost = /(^|\.)atlassian-dev\.net$/;
const urlInText = /https?:\/\/[^\s"'()<>]+/g;

/** Whether a URL is served from Forge's app hosts on atlassian-dev.net, where the app's iframes, bundles and the Forge bridge inside them load; the site's own host, as in `example.atlassian.net`, never is. */
export const isAppUrl = (url: string): boolean =>
  URL.canParse(url) && appHost.test(new URL(url).hostname);

/** Whether a console error or page error is the app's own: its source URL, or a URL in its text or stack, is on an app host. */
export const isAppError = (sourceUrl: string, text: string): boolean =>
  [sourceUrl, ...(text.match(urlInText) ?? [])].some(isAppUrl);
