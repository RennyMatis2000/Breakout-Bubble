import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LensReads } from '../domain';
import type { EngineApi } from '../engine';
import { createLogger } from '../log';
import { FakeEngine } from '../testing';
import { createRovoActions, formatWaitAge, panelUrlFor, phaseNextStep } from './index';

const overrideEngine = (base: FakeEngine, overrides: Partial<EngineApi>): EngineApi =>
  Object.assign(Object.create(base) as FakeEngine, overrides);

const stubReads: LensReads = {
  readForOpen: () => Promise.reject(new Error('not expected')),
  readForAccept: () => Promise.reject(new Error('not expected')),
  readForApprove: () => Promise.reject(new Error('not expected')),
};

const rovoContext = (accountId: string, siteUrl?: string) => ({
  principal: { accountId },
  ...(siteUrl === undefined ? {} : { siteUrl }),
});

describe('createRovoActions', () => {
  it('derives accountId strictly from Forge context and returns panel link + next step on startBreakout', async () => {
    const calls: { workItemKey: string; accountId: string; other: unknown; read: unknown }[] = [];
    const logs: string[] = [];
    const engine = overrideEngine(new FakeEngine(), {
      openCollab: (input) => {
        calls.push({
          workItemKey: input.workItemKey,
          accountId: input.actor.accountId,
          other: input.other,
          read: input.readLenses,
        });
        return Promise.resolve({
          ok: true,
          collabId: 'c-demo-1',
          phase: input.other.kind === 'persona' ? 'briefing' : 'invited',
          version: 1,
        });
      },
    });
    let tick = 1_000;
    const actions = createRovoActions(engine, {
      lensReads: stubReads,
      logger: createLogger((_level, line) => logs.push(line)),
      now: () => {
        tick += 25;
        return tick;
      },
    });

    const demo = await actions.startBreakout(
      { workItemKey: ' kan-1 ', invitee: 'Sam', accountId: 'spoofed' },
      rovoContext('acc-real', 'https://bb-jim-dev.atlassian.net'),
    );
    expect(demo.message).toContain('c-demo-1');
    expect(demo.message).toContain('KAN-1');
    expect(demo.message).toContain('approve the brief');
    expect(demo.message).toContain('https://bb-jim-dev.atlassian.net/browse/KAN-1');
    expect(demo.data).toMatchObject({
      collabId: 'c-demo-1',
      phase: 'briefing',
      next: 'approve-brief',
      panelUrl: 'https://bb-jim-dev.atlassian.net/browse/KAN-1',
    });

    const real = await actions.startBreakout(
      { context: { jira: { issueKey: 'KAN-9' } }, invitee: '557058:teammate-1' },
      rovoContext('acc-real', 'https://evil.example.com'),
    );
    expect(real.message).toContain('invited teammate to accept');
    expect(real.data).toMatchObject({
      workItemKey: 'KAN-9',
      phase: 'invited',
      next: 'accept',
      panelUrl: '/browse/KAN-9',
    });

    expect(calls).toEqual([
      {
        workItemKey: 'KAN-1',
        accountId: 'acc-real',
        other: { kind: 'persona', persona: 'sam' },
        read: stubReads.readForOpen,
      },
      {
        workItemKey: 'KAN-9',
        accountId: 'acc-real',
        other: { kind: 'account', accountId: '557058:teammate-1' },
        read: stubReads.readForOpen,
      },
    ]);
    expect(
      logs.some(
        (line) => line.includes('"event":"rovo.action"') && line.includes('"durationMs":25'),
      ),
    ).toBe(true);
  });

  it('handles idempotent retry, missing inputs, invalid keys and budget-spent refusals cleanly', async () => {
    const engine = overrideEngine(new FakeEngine(), {
      openCollab: () =>
        Promise.resolve({
          ok: false,
          error: {
            code: 'budget-spent',
            message: 'No breakout starts left today.',
            retryAt: '2026-12-08T00:00:00.000Z',
          },
        }),
    });
    const actions = createRovoActions(engine, {
      lensReads: stubReads,
      logger: createLogger(() => undefined),
    });

    expect((await actions.startBreakout({}, rovoContext('acc-1'))).message).toContain(
      'Which work item',
    );
    expect(
      (
        await actions.startBreakout(
          { workItemKey: 'bad key', invitee: 'Sam' },
          rovoContext('acc-1'),
        )
      ).message,
    ).toContain('valid Jira work item key');
    expect(
      (
        await actions.startBreakout(
          { workItemKey: 'KAN-1', invitee: 'two words' },
          rovoContext('acc-1'),
        )
      ).message,
    ).toContain('Alex or Sam');

    const refused = await actions.startBreakout(
      { workItemKey: 'KAN-1', invitee: 'alex' },
      rovoContext('acc-1'),
    );
    expect(refused.message).toContain('00:00 UTC');
    expect(refused.data).toMatchObject({ code: 'budget-spent', workItemKey: 'KAN-1' });
    await expect(
      actions.startBreakout({ workItemKey: 'KAN-1', invitee: 'Sam' }, {}),
    ).rejects.toThrow('signed-in account');
  });

  it('returns idempotent existing breakout when startBreakout retries the same active_key', async () => {
    let opens = 0;
    const engine = overrideEngine(new FakeEngine(), {
      openCollab: () => {
        opens += 1;
        return Promise.resolve({ ok: true, collabId: 'c-same', phase: 'sealing', version: 2 });
      },
    });
    const actions = createRovoActions(engine, {
      lensReads: stubReads,
      logger: createLogger(() => undefined),
    });
    const first = await actions.startBreakout(
      { workItemKey: 'KAN-1', invitee: 'Sam' },
      rovoContext('acc-1'),
    );
    const second = await actions.startBreakout(
      { workItemKey: 'KAN-1', invitee: 'Sam' },
      rovoContext('acc-1'),
    );
    expect(opens).toBe(2);
    expect(first.data).toEqual(second.data);
    expect(second.data).toMatchObject({ collabId: 'c-same', phase: 'sealing', next: 'agents' });
  });

  it('reports status-only breakout phases and sorts waiting decisions oldest first with filtering', async () => {
    const fixedNow = Date.parse('2026-12-07T12:00:00.000Z');
    const engine = overrideEngine(new FakeEngine(), {
      phase: () =>
        Promise.resolve([
          {
            collabId: 'c-1',
            workItemKey: 'KAN-1',
            phase: 'escalated',
            version: 4,
            kind: 'demo',
            replayed: true,
            seatNames: { A: 'Alex', B: 'Sam' },
            next: 'decisions',
          },
        ]),
      waitingDecisions: () =>
        Promise.resolve([
          {
            collabId: 'c-2',
            workItemKey: 'KAN-2',
            decisionId: 'd-new',
            title: 'Newer call',
            since: '2026-12-07T11:30:00.000Z',
          },
          {
            collabId: 'c-1',
            workItemKey: 'KAN-1',
            decisionId: 'd-old',
            title: 'Older call',
            since: '2026-12-06T09:00:00.000Z',
          },
        ]),
    });
    const actions = createRovoActions(engine, {
      lensReads: stubReads,
      logger: createLogger(() => undefined),
      now: () => fixedNow,
    });

    const phase = await actions.getBreakoutPhase({ workItemKey: 'KAN-1' }, rovoContext('acc-1'));
    expect(phase.message).toContain('1 breakout(s) on KAN-1');
    expect(phase.message).toContain('(recorded run)');
    expect(phase.message).toContain('escalated');

    const all = await actions.listWaitingDecisions({}, rovoContext('acc-1'));
    const allData = all.data as { readonly decisions: readonly { readonly decisionId: string }[] };
    expect(allData.decisions.map((d) => d.decisionId)).toEqual(['d-old', 'd-new']);
    expect(all.message).toContain('waiting 1d 3h');

    const filtered = await actions.listWaitingDecisions(
      { workItemKey: 'kan-2' },
      rovoContext('acc-1'),
    );
    const filteredData = filtered.data as {
      readonly decisions: readonly { readonly decisionId: string }[];
    };
    expect(filteredData.decisions.map((d) => d.decisionId)).toEqual(['d-new']);

    const badFilter = await actions.listWaitingDecisions(
      { workItemKey: 'not-a-key!' },
      rovoContext('acc-1'),
    );
    expect(badFilter.data).toMatchObject({ code: 'invalid-input' });

    expect(formatWaitAge('2026-12-07T11:59:45.000Z', fixedNow)).toBe('just now');
    expect(panelUrlFor('KAN-1')).toBe('/browse/KAN-1');
    expect(phaseNextStep('closed').next).toBe('none');
  });

  it('keeps skills/breakout-bubble/SKILL.md frontmatter and references Forge-valid', () => {
    const root = resolve(process.cwd(), 'skills/breakout-bubble');
    const skillText = readFileSync(resolve(root, 'SKILL.md'), 'utf8');
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(skillText)?.[1] ?? '';
    expect(frontmatter).toContain('name: breakout-bubble');
    expect(frontmatter).toContain(
      'allowed-tools: start-breakout get-breakout-phase list-waiting-decisions',
    );
    const descLine =
      frontmatter.split(/\r?\n/).find((line) => line.startsWith('description: ')) ?? '';
    expect(descLine.slice('description: '.length)).not.toContain(':');
    expect(existsSync(resolve(root, 'references/protocol.md'))).toBe(true);
    expect(existsSync(resolve(root, 'references/actions.md'))).toBe(true);
  });
});
