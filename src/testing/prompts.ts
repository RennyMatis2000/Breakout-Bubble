import type { CollabState, EvidenceObject, Prompt, SeatId } from '../domain';
import { budgetPrompt, modelTools, visibleSet } from '../domain';

const workItemRow = (seat: SeatId, title: string, excerpt: string): EvidenceObject => ({
  collabId: 'fixture',
  seat,
  objectId: 'jira:KAN-1',
  seedKey: null,
  kind: 'work_item',
  title,
  excerpt,
  sourceUrl: '',
  linkedToWorkItem: false,
  restricted: false,
  parentWorkItemKey: null,
  readers: { A: true, B: true },
  fetchedAt: '2026-12-05T09:00:00.000Z',
});

/**
 * A prompt made as a turn makes one, for tests that send a prompt and care only about its text:
 * `visibleSet` builds seat A's position view of a demo collab on `KAN-1` whose lenses hold only the
 * work item, and `budgetPrompt` renders it under `rules` with the position tool.
 */
export const fixturePrompt = (
  rules: string,
  workItem: { title: string; excerpt: string },
): Prompt => {
  const state: CollabState = {
    collab: {
      id: 'fixture',
      workItemKey: 'KAN-1',
      activeKey: 'KAN-1:A:B',
      kind: 'demo',
      replayed: false,
      scenarioId: null,
      assignee: null,
      initiatorSeat: 'A',
      phase: 'sealing',
      version: 1,
      echo: false,
      revealedAt: null,
      closedAt: null,
      pageId: null,
      pageVersion: null,
      reopenDecisionId: null,
      reopenReason: null,
      createdAt: '2026-12-05T09:00:00.000Z',
    },
    seats: (['A', 'B'] as const).map((seat) => ({
      collabId: 'fixture',
      seat,
      kind: 'persona',
      persona: null,
      accountId: null,
      displayName: seat,
      domain: null,
      cardStatus: 'missing',
    })),
    evidence: (['A', 'B'] as const).map((seat) =>
      workItemRow(seat, workItem.title, workItem.excerpt),
    ),
    briefItems: [],
    turns: [],
    positions: [],
    reviews: [],
    gaps: [],
    asks: [],
    holds: [],
    decisions: [],
    log: [],
  };
  const result = visibleSet(state, { kind: 'position', seat: 'A' });
  if (!result.ok) throw new Error(`the fixture state builds no view: ${result.reason}`);
  return budgetPrompt(result.view, { rules, tool: modelTools.position }).prompt;
};
