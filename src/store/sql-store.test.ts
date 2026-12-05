import { describe, expect, it } from 'vitest';
import { updateStatement } from './sql-store';

describe('updateStatement', () => {
  it('guards a turn update on no stored position or review of its collab and seat', () => {
    const { query, params } = updateStatement(
      'turn',
      { id: 'c1:position:A', status: 'running', noStoredResult: true },
      { status: 'failed' },
    );
    expect(query).toBe(
      "UPDATE `turn` SET `status` = ? WHERE `id` <=> ? AND `status` <=> ? AND NOT EXISTS (SELECT 1 FROM `position` WHERE `turn`.`kind` = 'position' AND `position`.`collab_id` = `turn`.`collab_id` AND `position`.`seat` = `turn`.`seat`) AND NOT EXISTS (SELECT 1 FROM `review` WHERE `turn`.`kind` = 'review' AND `review`.`collab_id` = `turn`.`collab_id` AND `review`.`seat` = `turn`.`seat`)",
    );
    expect(params).toEqual(['failed', 'c1:position:A', 'running']);
  });

  it('refuses a no-stored-result guard on any table but the turn', () => {
    expect(() =>
      updateStatement('collab', { id: 'c1', noStoredResult: true }, { phase: 'closed' }),
    ).toThrow('noStoredResult guards only a turn');
  });
});
