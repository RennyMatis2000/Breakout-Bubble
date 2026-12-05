import { describe, expect, it } from 'vitest';
import { externalPosition, positionWhileLeased, updateStatement } from './sql-store';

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
