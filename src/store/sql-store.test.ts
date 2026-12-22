import { describe, expect, it } from 'vitest';
import {
  externalPosition,
  findCollabsStatement,
  findSeatsStatement,
  positionWhileLeased,
  updateStatement,
} from './sql-store';

describe('externalPosition', () => {
  it('inserts an outside MCP client’s position only while its seat is mcp and its collab is sealing, in one statement', () => {
    const row = {
      collabId: 'c1',
      seat: 'B',
      stance: 'Wait',
      claims: [{ id: 'B:0', text: 'No load test yet', citations: ['confluence:201'] }],
      sealedAt: '2026-12-05T09:05:00.000Z',
      turnId: 'c1:position:B',
    } as const;
    const { query, params } = externalPosition(row);
    expect(query).toBe(
      "INSERT IGNORE INTO `position` (`collab_id`, `seat`, `stance`, `claims`, `sealed_at`, `turn_id`) SELECT * FROM (SELECT ? AS c0, ? AS c1, ? AS c2, CAST(? AS JSON) AS c3, ? AS c4, ? AS c5) AS v WHERE EXISTS (SELECT 1 FROM `seat` JOIN `collab` ON `collab`.`id` = `seat`.`collab_id` WHERE `seat`.`collab_id` = ? AND `seat`.`seat` = ? AND `seat`.`kind` = 'mcp' AND `collab`.`phase` = 'sealing')",
    );
    expect(params).toEqual([
      'c1',
      'B',
      'Wait',
      JSON.stringify(row.claims),
      '2026-12-05T09:05:00.000Z',
      'c1:position:B',
      'c1',
      'B',
    ]);
  });
});

describe('positionWhileLeased', () => {
  it('inserts a position only while its turn is running under the consumer’s lease token', () => {
    const { query, params } = positionWhileLeased(
      {
        collabId: 'c1',
        seat: 'A',
        stance: 'Ship it',
        claims: [{ id: 'A:0', text: 'A flag guards it', citations: ['jira:KAN-1'] }],
        sealedAt: '2026-12-05T09:05:00.000Z',
        turnId: 'c1:position:A',
      },
      'lease-1',
    );
    expect(query).toBe(
      "INSERT IGNORE INTO `position` (`collab_id`, `seat`, `stance`, `claims`, `sealed_at`, `turn_id`) SELECT * FROM (SELECT ? AS c0, ? AS c1, ? AS c2, CAST(? AS JSON) AS c3, ? AS c4, ? AS c5) AS v WHERE EXISTS (SELECT 1 FROM `turn` WHERE `id` = ? AND `lease_token` = ? AND `status` = 'running')",
    );
    expect(params).toEqual([
      'c1',
      'A',
      'Ship it',
      JSON.stringify([{ id: 'A:0', text: 'A flag guards it', citations: ['jira:KAN-1'] }]),
      '2026-12-05T09:05:00.000Z',
      'c1:position:A',
      'c1:position:A',
      'lease-1',
    ]);
  });
});

describe('updateStatement', () => {
  it('guards a turn update on no stored position or review of its collab and seat, and for an answer turn on its ask still open', () => {
    const { query, params } = updateStatement(
      'turn',
      { id: 'c1:position:A', status: 'running', noStoredResult: true },
      { status: 'failed' },
    );
    expect(query).toBe(
      "UPDATE `turn` SET `status` = ? WHERE `id` <=> ? AND `status` <=> ? AND NOT EXISTS (SELECT 1 FROM `position` WHERE `turn`.`kind` = 'position' AND `position`.`collab_id` = `turn`.`collab_id` AND `position`.`seat` = `turn`.`seat`) AND NOT EXISTS (SELECT 1 FROM `review` WHERE `turn`.`kind` = 'review' AND `review`.`collab_id` = `turn`.`collab_id` AND `review`.`seat` = `turn`.`seat`) AND NOT EXISTS (SELECT 1 FROM `ask` WHERE `turn`.`kind` = 'answer' AND `ask`.`collab_id` = `turn`.`collab_id` AND CONCAT(`ask`.`id`, ':answer') = `turn`.`id` AND `ask`.`status` <> 'open')",
    );
    expect(params).toEqual(['failed', 'c1:position:A', 'running']);
  });

  it('guards the repair of a failed turn on its stored position or review, or its ask no longer open', () => {
    const { query, params } = updateStatement(
      'turn',
      { id: 'c1:position:A', status: 'failed', hasStoredResult: true },
      { status: 'done' },
    );
    expect(query).toBe(
      "UPDATE `turn` SET `status` = ? WHERE `id` <=> ? AND `status` <=> ? AND (EXISTS (SELECT 1 FROM `position` WHERE `turn`.`kind` = 'position' AND `position`.`collab_id` = `turn`.`collab_id` AND `position`.`seat` = `turn`.`seat`) OR EXISTS (SELECT 1 FROM `review` WHERE `turn`.`kind` = 'review' AND `review`.`collab_id` = `turn`.`collab_id` AND `review`.`seat` = `turn`.`seat`) OR EXISTS (SELECT 1 FROM `ask` WHERE `turn`.`kind` = 'answer' AND `ask`.`collab_id` = `turn`.`collab_id` AND CONCAT(`ask`.`id`, ':answer') = `turn`.`id` AND `ask`.`status` <> 'open'))",
    );
    expect(params).toEqual(['done', 'c1:position:A', 'failed']);
  });

  it('refuses a no-stored-result guard on any table but the turn', () => {
    expect(() =>
      updateStatement('collab', { id: 'c1', noStoredResult: true }, { phase: 'closed' }),
    ).toThrow('noStoredResult guards only a turn');
  });
});

describe('findSeatsStatement', () => {
  it('reads the seats of every given collab in one SELECT, one parameter each', () => {
    expect(findSeatsStatement(['c1', 'c2', 'c3'])).toEqual({
      query: 'SELECT * FROM `seat` WHERE `collab_id` IN (?, ?, ?)',
      params: ['c1', 'c2', 'c3'],
    });
  });

  it('reads nothing for an empty list', () => {
    expect(findSeatsStatement([])).toBeNull();
  });
});

describe('findCollabsStatement', () => {
  it('checks both ways to see a breakout in one scoped query and lists seat matches first', () => {
    const { query, params } = findCollabsStatement({
      viewer: 'acc-1',
      workItemKey: 'KAN-1',
      phases: ['reviewing', 'escalated'],
    });
    expect(query).toBe(
      "SELECT * FROM (SELECT `collab`.*, EXISTS (SELECT 1 FROM `seat` WHERE `seat`.`collab_id` = `collab`.`id` AND `seat`.`account_id` = ?) AS has_seat, EXISTS (SELECT 1 FROM `decision` WHERE `decision`.`collab_id` = `collab`.`id` AND JSON_UNQUOTE(JSON_EXTRACT(`decision`.`owner`, '$.accountId')) = ?) AS owns_decision FROM `collab` WHERE `collab`.`work_item_key` = ? AND `collab`.`phase` IN (?, ?)) AS visible WHERE has_seat OR owns_decision ORDER BY has_seat DESC, `created_at`",
    );
    expect(params).toEqual(['acc-1', 'acc-1', 'KAN-1', 'reviewing', 'escalated']);
  });

  it('builds one WHERE clause, its one parameter, and ORDER BY created_at for each single filter', () => {
    expect(findCollabsStatement({ workItemKey: 'KAN-1' })).toEqual({
      query: 'SELECT * FROM `collab` WHERE `collab`.`work_item_key` = ? ORDER BY `created_at`',
      params: ['KAN-1'],
    });
    expect(findCollabsStatement({ activeKey: 'KAN-1:real' })).toEqual({
      query: 'SELECT * FROM `collab` WHERE `collab`.`active_key` = ? ORDER BY `created_at`',
      params: ['KAN-1:real'],
    });
    expect(findCollabsStatement({ participant: 'acc-1' })).toEqual({
      query:
        'SELECT * FROM `collab` WHERE EXISTS (SELECT 1 FROM `seat` WHERE `seat`.`collab_id` = `collab`.`id` AND `seat`.`account_id` = ?) ORDER BY `created_at`',
      params: ['acc-1'],
    });
    expect(findCollabsStatement({ decisionOwner: 'acc-1' })).toEqual({
      query:
        "SELECT * FROM `collab` WHERE EXISTS (SELECT 1 FROM `decision` WHERE `decision`.`collab_id` = `collab`.`id` AND JSON_UNQUOTE(JSON_EXTRACT(`decision`.`owner`, '$.accountId')) = ?) ORDER BY `created_at`",
      params: ['acc-1'],
    });
    expect(findCollabsStatement({ phases: ['sealing'] })).toEqual({
      query: 'SELECT * FROM `collab` WHERE `collab`.`phase` IN (?) ORDER BY `created_at`',
      params: ['sealing'],
    });
  });

  it('narrows a participant filter by workItemKey with both parameters in order', () => {
    const { query, params } = findCollabsStatement({
      participant: 'acc-1',
      workItemKey: 'KAN-1',
    });
    expect(query).toBe(
      'SELECT * FROM `collab` WHERE EXISTS (SELECT 1 FROM `seat` WHERE `seat`.`collab_id` = `collab`.`id` AND `seat`.`account_id` = ?) AND `collab`.`work_item_key` = ? ORDER BY `created_at`',
    );
    expect(params).toEqual(['acc-1', 'KAN-1']);
  });

  it('narrows a decisionOwner filter by phases with an IN (?) clause', () => {
    const { query, params } = findCollabsStatement({
      decisionOwner: 'acc-1',
      phases: ['escalated'],
    });
    expect(query).toBe(
      "SELECT * FROM `collab` WHERE EXISTS (SELECT 1 FROM `decision` WHERE `decision`.`collab_id` = `collab`.`id` AND JSON_UNQUOTE(JSON_EXTRACT(`decision`.`owner`, '$.accountId')) = ?) AND `collab`.`phase` IN (?) ORDER BY `created_at`",
    );
    expect(params).toEqual(['acc-1', 'escalated']);
  });

  it('adds FALSE for an empty phases list, standalone or narrowing another filter', () => {
    expect(findCollabsStatement({ phases: [] })).toEqual({
      query: 'SELECT * FROM `collab` WHERE FALSE ORDER BY `created_at`',
      params: [],
    });
    expect(findCollabsStatement({ participant: 'acc-1', phases: [] })).toEqual({
      query:
        'SELECT * FROM `collab` WHERE EXISTS (SELECT 1 FROM `seat` WHERE `seat`.`collab_id` = `collab`.`id` AND `seat`.`account_id` = ?) AND FALSE ORDER BY `created_at`',
      params: ['acc-1'],
    });
  });
});
