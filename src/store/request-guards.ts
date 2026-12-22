import type { RequestKind } from './request-budget';

const limitMessage =
  'This site has reached its request limit for this action. Try again in a minute. Daily allowances reset at 00:00 UTC.';

/** Check the entry point before invoking a resolver. Already queued work and repairs can finish. */
export const createRequestGuards = (admit: (bucket: RequestKind) => Promise<boolean>) => {
  const resolver =
    (classify: (key: string) => RequestKind) =>
    <Request extends { call: { functionKey: string } }, Args extends unknown[], Reply>(
      resolve: (request: Request, ...args: Args) => Promise<Reply>,
    ) =>
    async (request: Request, ...args: Args) => {
      if (!(await admit(classify(request.call.functionKey)))) throw new Error(limitMessage);
      return resolve(request, ...args);
    };

  const action =
    <Args extends unknown[], Reply>(resolve: (...args: Args) => Promise<Reply>) =>
    async (...args: Args) => {
      if (!(await admit('integration'))) return { ok: false, message: limitMessage, data: null };
      return resolve(...args);
    };

  return {
    panel: resolver((key) => (key.startsWith('get') ? 'read' : 'change')),
    admin: resolver((key) => (key === 'getSetup' ? 'status' : 'setup')),
    action,
  };
};
