import { describe, expect, it } from 'vitest';
import type { AccountId, Collab, CollabId, Decision, Phase, Seat } from '../domain';
import { InMemoryStore } from '../testing';
import { memoryStatement } from './memory';

const head =
  "SELECT `decision`.* FROM `decision` JOIN `collab` ON `collab`.`id` = `decision`.`collab_id` WHERE `decision`.`status` = 'decided' AND `collab`.`phase` = 'closed' AND `collab`.`replayed` = 0";
const tail = 'ORDER BY `decision`.`decided_at` DESC, `decision`.`id` DESC LIMIT 3';
const ownerSeat = "JSON_UNQUOTE(JSON_EXTRACT(`decision`.`owner`, '$.seat'))";

describe('memoryStatement', () => {
  it("reads a person's three newest decided decisions in closed, non-replayed real collabs, owned as an account or through their seat", () => {
    const { query, params } = memoryStatement({ accountId: 'ana-1' });
    expect(query).toBe(
      `${head} AND \`collab\`.\`kind\` = 'real' AND (JSON_UNQUOTE(JSON_EXTRACT(\`decision\`.\`owner\`, '$.accountId')) = ? OR EXISTS (SELECT 1 FROM \`seat\` WHERE \`seat\`.\`collab_id\` = \`decision\`.\`collab_id\` AND \`seat\`.\`seat\` = ${ownerSeat} AND \`seat\`.\`account_id\` = ?)) ${tail}`,
    );
    expect(params).toEqual(['ana-1', 'ana-1']);
  });

  it("reads a persona's three newest decided decisions in closed, non-replayed demo collabs of its scenario, as the same account played it", () => {
    const { query, params } = memoryStatement({
      persona: 'alex',
      scenarioId: 'settings-sync',
      player: 'ana-1',
    });
    expect(query).toBe(
      `${head} AND \`collab\`.\`kind\` = 'demo' AND \`collab\`.\`scenario_id\` = ? AND EXISTS (SELECT 1 FROM \`seat\` WHERE \`seat\`.\`collab_id\` = \`decision\`.\`collab_id\` AND \`seat\`.\`seat\` = ${ownerSeat} AND \`seat\`.\`persona\` = ? AND \`seat\`.\`account_id\` = ?) ${tail}`,
    );
    expect(params).toEqual(['settings-sync', 'alex', 'ana-1']);
  });
});

const collabOf = (id: CollabId, workItemKey: string, phase: Phase, createdAt: string): Collab => ({
  id,
  workItemKey,
  activeKey: `${workItemKey}:${id}`,
  kind: 'real',
  replayed: false,
  scenarioId: null,
  assignee: null,
  initiatorSeat: 'A',
  phase,
  version: 1,
  echo: false,
  revealedAt: phase === 'escalated' ? createdAt : null,
  closedAt: phase === 'closed' ? createdAt : null,
  pageId: null,
  pageVersion: null,
  reopenDecisionId: null,
  reopenReason: null,
  createdAt,
});

const seatOf = (collabId: CollabId, seat: 'A' | 'B', accountId: AccountId): Seat => ({
  collabId,
  seat,
  kind: 'account',
  persona: null,
  accountId,
  displayName: accountId,
  domain: null,
  cardStatus: 'present',
});

const decisionOf = (collabId: CollabId, owner: Decision['owner']): Decision => ({
  id: `${collabId}:decision:stance`,
  collabId,
  title: 'Ship it?',
  owner,
  gapIds: [],
  positions: { A: 'Ship it', B: 'Hold it' },
  status: 'open',
  choice: null,
  ownText: null,
  reassignedFrom: null,
  decidedBy: null,
  decidedAt: null,
  decidedVersion: null,
  reopenReason: null,
});

describe('InMemoryStore.findCollabs', () => {
  it("narrows participant by workItemKey to that account's collabs on that work item", async () => {
    const store = new InMemoryStore();
    await store.insert('collab', [
      collabOf('c-mine-1', 'KAN-1', 'sealing', '2026-12-05T09:10:00.000Z'),
      collabOf('c-mine-2', 'KAN-1', 'escalated', '2026-12-05T09:20:00.000Z'),
      collabOf('c-other-item', 'KAN-2', 'sealing', '2026-12-05T09:15:00.000Z'),
      collabOf('c-stranger', 'KAN-1', 'sealing', '2026-12-05T09:25:00.000Z'),
      collabOf('c-owner-only', 'KAN-1', 'escalated', '2026-12-05T09:30:00.000Z'),
    ]);
    await store.insert('seat', [
      seatOf('c-mine-1', 'A', 'acc-1'),
      seatOf('c-mine-1', 'B', 'acc-2'),
      seatOf('c-mine-2', 'A', 'acc-2'),
      seatOf('c-mine-2', 'B', 'acc-1'),
      seatOf('c-other-item', 'A', 'acc-1'),
      seatOf('c-other-item', 'B', 'acc-2'),
      seatOf('c-stranger', 'A', 'acc-2'),
      seatOf('c-stranger', 'B', 'acc-3'),
      seatOf('c-owner-only', 'A', 'acc-2'),
      seatOf('c-owner-only', 'B', 'acc-3'),
    ]);
    await store.insert('decision', [decisionOf('c-owner-only', { accountId: 'acc-1' })]);

    const found = await store.findCollabs({ participant: 'acc-1', workItemKey: 'KAN-1' });
    expect(found.map((collab) => collab.id)).toEqual(['c-mine-1', 'c-mine-2']);
  });

  it('narrows decisionOwner by escalated phase and matches account ownership only, not seat ownership', async () => {
    const store = new InMemoryStore();
    await store.insert('collab', [
      collabOf('c-escalated-account', 'KAN-1', 'escalated', '2026-12-05T09:10:00.000Z'),
      collabOf('c-escalated-seat', 'KAN-1', 'escalated', '2026-12-05T09:20:00.000Z'),
      collabOf('c-closed-account', 'KAN-1', 'closed', '2026-12-05T09:30:00.000Z'),
      collabOf('c-escalated-other', 'KAN-1', 'escalated', '2026-12-05T09:40:00.000Z'),
    ]);
    await store.insert('seat', [
      seatOf('c-escalated-account', 'A', 'acc-2'),
      seatOf('c-escalated-seat', 'A', 'acc-1'),
      seatOf('c-closed-account', 'A', 'acc-2'),
      seatOf('c-escalated-other', 'A', 'acc-2'),
    ]);
    await store.insert('decision', [
      decisionOf('c-escalated-account', { accountId: 'acc-1' }),
      decisionOf('c-escalated-seat', { seat: 'A' }),
      decisionOf('c-closed-account', { accountId: 'acc-1' }),
      decisionOf('c-escalated-other', { accountId: 'acc-2' }),
    ]);

    const found = await store.findCollabs({ decisionOwner: 'acc-1', phases: ['escalated'] });
    expect(found.map((collab) => collab.id)).toEqual(['c-escalated-account']);
  });

  it('returns matching collabs oldest first by createdAt even when inserted out of order', async () => {
    const store = new InMemoryStore();
    await store.insert('collab', [
      collabOf('c-late', 'KAN-1', 'escalated', '2026-12-05T09:30:00.000Z'),
      collabOf('c-early', 'KAN-1', 'sealing', '2026-12-05T09:10:00.000Z'),
      collabOf('c-mid', 'KAN-1', 'reviewing', '2026-12-05T09:20:00.000Z'),
    ]);
    await store.insert('seat', [
      seatOf('c-late', 'A', 'acc-1'),
      seatOf('c-early', 'A', 'acc-1'),
      seatOf('c-mid', 'A', 'acc-1'),
    ]);

    const byItem = await store.findCollabs({ workItemKey: 'KAN-1' });
    const byParticipant = await store.findCollabs({ participant: 'acc-1', workItemKey: 'KAN-1' });
    expect(byItem.map((collab) => collab.id)).toEqual(['c-early', 'c-mid', 'c-late']);
    expect(byParticipant.map((collab) => collab.id)).toEqual(['c-early', 'c-mid', 'c-late']);
  });
});
