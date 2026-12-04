import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildBrief } from './brief';
import { evidenceLimits } from './budget';
import { isShared, sharedReaders } from './sharing';
import type { Collab, EvidenceKind, EvidenceObject, ObjectId, SeatId } from './types';

const collab: Collab = {
  id: 'c1',
  workItemKey: 'KAN-1',
  activeKey: 'KAN-1:A:B',
  kind: 'demo',
  replayed: false,
  scenarioId: null,
  assignee: null,
  initiatorSeat: 'A',
  phase: 'briefing',
  version: 1,
  echo: false,
  revealedAt: null,
  closedAt: null,
  pageId: null,
  pageVersion: null,
  reopenDecisionId: null,
  reopenReason: null,
  createdAt: '2026-12-05T09:00:00.000Z',
};

const both = { A: true, B: true } as const;

const row = (
  seat: SeatId,
  objectId: ObjectId,
  overrides: Partial<EvidenceObject> = {},
): EvidenceObject => ({
  collabId: 'c1',
  seat,
  objectId,
  seedKey: null,
  kind: 'page',
  title: '',
  excerpt: '',
  sourceUrl: '',
  linkedToWorkItem: false,
  restricted: false,
  parentWorkItemKey: null,
  readers: both,
  fetchedAt: '2026-12-05T09:00:00.000Z',
  ...overrides,
});

const workItem = row('A', 'jira:KAN-1', {
  kind: 'work_item',
  title: 'Settings sync across devices',
  excerpt: 'Sync user settings between the web and mobile clients.',
});

describe('buildBrief', () => {
  it('ranks linked objects, then mentions of the key, then shared keywords, and marks the unshared withheld', () => {
    const evidence = [
      workItem,
      row('A', 'confluence:1', { title: 'Mobile client release notes' }),
      row('A', 'confluence:2', { title: 'Unrelated lunch menu' }),
      row('A', 'jira-comment:3', {
        kind: 'comment',
        excerpt: 'Blocked on KAN-1 until the API lands.',
      }),
      row('A', 'jira-comment:4', { kind: 'comment', excerpt: 'See KAN-12.' }),
      row('A', 'jira:KAN-5', {
        kind: 'work_item',
        linkedToWorkItem: true,
        readers: { A: true, B: false },
      }),
      row('A', 'jira-comment:6', {
        kind: 'comment',
        linkedToWorkItem: true,
        restricted: true,
        excerpt: 'Settings sync owner notes',
      }),
      row('A', 'confluence:7', { kind: 'card', linkedToWorkItem: true }),
      row('A', 'history:alex-1', { kind: 'memory', linkedToWorkItem: true }),
      row('B', 'confluence:8', { linkedToWorkItem: true }),
    ];
    expect(buildBrief({ collab, evidence })).toEqual([
      { collabId: 'c1', objectId: 'jira-comment:6', status: 'withheld' },
      { collabId: 'c1', objectId: 'jira:KAN-5', status: 'withheld' },
      { collabId: 'c1', objectId: 'jira-comment:3', status: 'proposed' },
      { collabId: 'c1', objectId: 'confluence:1', status: 'proposed' },
    ]);
  });

  it('proposes nothing for a collab whose initiator is no seat', () => {
    const evidence = [workItem, row('A', 'confluence:1', { linkedToWorkItem: true })];
    expect(buildBrief({ collab: { ...collab, initiatorSeat: 'C' as SeatId }, evidence })).toEqual(
      [],
    );
  });

  it("never proposes the invitee's card or memory through the initiator's page row of the same object", () => {
    const evidence = [
      workItem,
      row('A', 'confluence:77', { linkedToWorkItem: true, title: 'Decision: settings sync' }),
      row('B', 'confluence:77', { kind: 'memory', title: 'Decision: settings sync' }),
      row('A', 'confluence:88', { title: 'Sam breakout card', excerpt: 'Mentions KAN-1.' }),
      row('B', 'confluence:88', { kind: 'card', title: 'Sam breakout card' }),
      row('A', 'confluence:1', { linkedToWorkItem: true }),
    ];
    expect(buildBrief({ collab, evidence })).toEqual([
      { collabId: 'c1', objectId: 'confluence:1', status: 'proposed' },
    ]);
  });

  it('proposes only the best eight when more than eight objects are relevant', () => {
    const pages = Array.from({ length: 12 }, (_, at) =>
      row('A', `confluence:${String(100 + at)}`, {
        linkedToWorkItem: at % 2 === 0,
        excerpt: 'Follows KAN-1.',
      }),
    );
    const brief = buildBrief({ collab, evidence: [workItem, ...pages] });
    expect(brief).toHaveLength(evidenceLimits.briefItems);
    expect(brief.map((item) => item.objectId)).toEqual([
      'confluence:100',
      'confluence:102',
      'confluence:104',
      'confluence:106',
      'confluence:108',
      'confluence:110',
      'confluence:101',
      'confluence:103',
    ]);
  });

  it("proposes at most eight of the initiator's objects, never one either seat holds as card or memory, each withheld unless both can read it", () => {
    const evidenceRow = fc
      .record({
        seat: fc.constantFrom<SeatId>('A', 'B'),
        id: fc.nat({ max: 30 }),
        kind: fc.constantFrom<EvidenceKind>('work_item', 'comment', 'page', 'card', 'memory'),
        linkedToWorkItem: fc.boolean(),
        restricted: fc.boolean(),
        readers: fc.record({ A: fc.boolean(), B: fc.boolean() }),
        title: fc.constantFrom('', 'settings', 'KAN-1 rollout', 'mobile clients', 'lunch'),
      })
      .map(({ seat, id, ...rest }) => row(seat, `confluence:${String(id)}`, rest));
    fc.assert(
      fc.property(fc.array(evidenceRow, { maxLength: 40 }), (rows) => {
        const state = { collab, evidence: [workItem, ...rows] };
        const brief = buildBrief(state);
        expect(brief.length).toBeLessThanOrEqual(evidenceLimits.briefItems);
        expect(new Set(brief.map((item) => item.objectId)).size).toBe(brief.length);
        for (const item of brief) {
          const rows = state.evidence.filter((candidate) => candidate.objectId === item.objectId);
          expect(rows.some((candidate) => candidate.seat === 'A')).toBe(true);
          for (const candidate of rows) {
            expect(candidate.kind).toMatch(/^(work_item|comment|page)$/);
          }
          expect(item.objectId).not.toBe('jira:KAN-1');
          expect(item.status).toBe(
            isShared(sharedReaders(state, item.objectId)) ? 'proposed' : 'withheld',
          );
        }
      }),
    );
  });
});
