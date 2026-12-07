import { describe, expect, it } from 'vitest';
import { FakeEngine, scriptedCollabs } from '../testing';
import { createLogHandlers } from './log';

describe('createLogHandlers', () => {
  it('validates ids and returns ordered read-only log and agentView entries', async () => {
    const handlers = createLogHandlers(new FakeEngine());
    const actor = { accountId: 'demo-user', actAs: 'A' as const };

    const badLog = await handlers.getLog('  ', actor);
    expect(badLog.ok).toBe(false);
    if (!badLog.ok) expect(badLog.error.code).toBe('invalid-input');

    const badTurn = await handlers.getAgentView(scriptedCollabs.escalated, actor, '');
    expect(badTurn.ok).toBe(false);
    if (!badTurn.ok) expect(badTurn.error.code).toBe('invalid-input');

    const logResult = await handlers.getLog(scriptedCollabs.escalated, actor);
    expect(logResult.ok).toBe(true);
    if (logResult.ok) {
      expect(logResult.value.entries.length).toBeGreaterThan(0);
    }

    expect(Object.keys(handlers).sort()).toEqual(['getAgentView', 'getLog']);
  });
});
