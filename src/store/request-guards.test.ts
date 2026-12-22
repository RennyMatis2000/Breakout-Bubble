import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequestGuards } from './request-guards';
import type { RequestKind } from './request-budget';
const admitSiteRequest = vi.fn<(kind: RequestKind) => Promise<boolean>>();
const guards = createRequestGuards(admitSiteRequest);
const stubs = {
  panel: vi.fn().mockResolvedValue('panel'),
  admin: vi.fn().mockResolvedValue('setup'),
  action: vi.fn().mockResolvedValue({ message: 'ok' }),
};
const adminResolver = guards.admin(stubs.admin);
const panelResolver = guards.panel(stubs.panel);
describe('site limits at the Forge entry points', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(admitSiteRequest).mockResolvedValue(false);
  });

  it.each([
    ['getPanel', 'read'],
    ['getSubscription', 'read'],
    ['getAgentView', 'read'],
    ['getLog', 'read'],
    ['openCollab', 'change'],
    ['decide', 'change'],
    ['retryTurn', 'change'],
    ['reopen', 'change'],
    ['setUpDemo', 'setup'],
    ['getSetup', 'status'],
  ])('guards %s before any resolver work', async (key, bucket) => {
    const admin = bucket === 'setup' || bucket === 'status';
    const resolver = admin ? adminResolver : panelResolver;
    const downstream = admin ? stubs.admin : stubs.panel;
    const request = { call: { functionKey: key, payload: { kind: 'read' } }, context: {} };
    const context = { principal: { accountId: 'judge' } };
    await expect(resolver(request, context)).rejects.toThrow('00:00 UTC');
    expect(admitSiteRequest).toHaveBeenCalledWith(bucket);
    expect(downstream).not.toHaveBeenCalled();
    vi.mocked(admitSiteRequest).mockResolvedValueOnce(true);
    await expect(resolver(request, context)).resolves.toBe(admin ? 'setup' : 'panel');
    expect(downstream).toHaveBeenCalledExactlyOnceWith(request, context);
  });

  it('protects integration calls without consuming panel slots', async () => {
    const startBreakout = guards.action(stubs.action);
    await expect(startBreakout({}, {})).resolves.toMatchObject({ ok: false, data: null });
    expect(admitSiteRequest).toHaveBeenCalledWith('integration');
    expect(stubs.action).not.toHaveBeenCalled();
    vi.mocked(admitSiteRequest).mockResolvedValueOnce(true);
    await expect(startBreakout({ item: 'test' }, { test: 1 })).resolves.toEqual({ message: 'ok' });
    expect(stubs.action).toHaveBeenCalledExactlyOnceWith({ item: 'test' }, { test: 1 });
  });
});
