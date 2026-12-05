import { describe, expect, it } from 'vitest';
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
