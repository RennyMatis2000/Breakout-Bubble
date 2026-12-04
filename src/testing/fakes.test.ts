import { describe, expect, it } from 'vitest';
import type { EvidenceObject, ReaderCheck } from '../domain';
import { FixtureLensSource } from './fakes';
import { InMemoryStore } from './memory-store';

const comment = (id: string, restricted: boolean): EvidenceObject => ({
  collabId: 'c1',
  seat: 'B',
  objectId: `jira-comment:${id}`,
  seedKey: null,
  kind: 'comment',
  title: `Comment ${id} on KAN-1`,
  excerpt: 'The endpoint has no load test.',
  sourceUrl: `/browse/KAN-1?focusedCommentId=${id}`,
  linkedToWorkItem: true,
  restricted,
  parentWorkItemKey: 'KAN-1',
  readers: { A: false, B: true },
  fetchedAt: '2026-12-05T09:00:00.000Z',
});

describe('the reader check across resolver calls', () => {
  it('lets an ordinary comment on a readable work item cross and keeps a restricted one owner-only', async () => {
    const store = new InMemoryStore();
    await store.insert('evidence', [comment('10', false), comment('11', true)]);
    const stored: readonly ReaderCheck[] = store.rows('evidence', { seat: 'B' });
    const initiator = new FixtureLensSource([], ['jira:KAN-1']);
    expect(await initiator.readableBy(stored)).toEqual(['jira-comment:10']);
  });
});
