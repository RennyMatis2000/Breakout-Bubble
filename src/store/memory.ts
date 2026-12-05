import { evidenceLimits } from '../domain';
import type { AccountId, PersonaId, ScenarioId } from '../domain';
import { quote } from './schema';

/** Whose decision memory to read: a real person's, or a persona's in one scenario as one account played it. */
export type MemoryOwner =
  | { readonly accountId: AccountId }
  | {
      readonly persona: PersonaId;
      readonly scenarioId: ScenarioId;
      readonly player: AccountId;
    };

/** A memory statement and its values. */
export interface MemoryStatement {
  readonly query: string;
  readonly params: readonly string[];
}

const d = quote('decision');
const c = quote('collab');
const s = quote('seat');

const ownerSeat = `JSON_UNQUOTE(JSON_EXTRACT(${d}.${quote('owner')}, '$.seat'))`;
const ownerAccount = `JSON_UNQUOTE(JSON_EXTRACT(${d}.${quote('owner')}, '$.accountId'))`;

const seatOwns = (match: string): string =>
  `EXISTS (SELECT 1 FROM ${s} WHERE ${s}.${quote('collab_id')} = ${d}.${quote('collab_id')} AND ${s}.${quote('seat')} = ${ownerSeat} AND ${match})`;

/**
 * The memory query (0013): one `SELECT` of the owner's `evidenceLimits.memoryItems` most recent
 * decided decisions in closed, non-replayed collabs, newest first by `decided_at`, then by id. A
 * person's come from real collabs, where they own the decision as an account or hold its owning
 * seat; a persona's from demo collabs of the scenario, where the persona's seat, played by the same
 * account, owns it. A collab reopened and not yet closed again is not closed, so its decisions are
 * left out until it is.
 */
export const memoryStatement = (owner: MemoryOwner): MemoryStatement => {
  const [kind, match, params]: readonly [string, string, readonly string[]] =
    'accountId' in owner
      ? [
          'real',
          `(${ownerAccount} = ? OR ${seatOwns(`${s}.${quote('account_id')} = ?`)})`,
          [owner.accountId, owner.accountId],
        ]
      : [
          'demo',
          `${c}.${quote('scenario_id')} = ? AND ${seatOwns(`${s}.${quote('persona')} = ? AND ${s}.${quote('account_id')} = ?`)}`,
          [owner.scenarioId, owner.persona, owner.player],
        ];
  return {
    query: `SELECT ${d}.* FROM ${d} JOIN ${c} ON ${c}.${quote('id')} = ${d}.${quote('collab_id')} WHERE ${d}.${quote('status')} = 'decided' AND ${c}.${quote('phase')} = 'closed' AND ${c}.${quote('replayed')} = 0 AND ${c}.${quote('kind')} = '${kind}' AND ${match} ORDER BY ${d}.${quote('decided_at')} DESC, ${d}.${quote('id')} DESC LIMIT ${String(evidenceLimits.memoryItems)}`,
    params,
  };
};
