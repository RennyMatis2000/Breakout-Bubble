import { isMcpSeat, resultKeyOf, turnIdOf, visibleSet } from '../domain';
import type {
  CollabState,
  CommandError,
  CommandResult,
  QueryResult,
  SeatId,
  VisibleView,
} from '../domain';
import type { CollabInput, EngineApi } from './api';
import { refused, succeeded } from './core';
import type { Core } from './core';
import { checkPosition, positionRowOf } from './position';
import { actingSeat } from './seats';

/** The external MCP seat's calls (`mcp-seat`): read the seat's view, and seal its position. */
export type McpCommands = Pick<EngineApi, 'getSeatVisibleView' | 'submitPosition'>;

const errorOf = (code: CommandError['code'], message: string): CommandError => ({
  code,
  message,
  retryAt: null,
});

const sealedOf = (state: CollabState, seat: SeatId): boolean =>
  state.positions.some((row) => row.collabId === state.collab.id && row.seat === seat);

type McpSeat = { readonly state: CollabState; readonly seat: SeatId } | CommandError;

const alreadySealed = "This seat's position is already sealed.";

/** Builds the external MCP seat's calls over the shared core. */
export const createMcpCommands = (core: Core): McpCommands => {
  const { store } = core;

  const mcpSeatOf = async (input: CollabInput): Promise<McpSeat> => {
    const state = await store.load(input.collabId);
    if (state === null) return errorOf('not-found', 'No such breakout.');
    if (state.collab.kind !== 'real') {
      return errorOf('not-allowed', 'Only a real breakout seats an outside MCP client.');
    }
    const seat = actingSeat(state, input.actor);
    if (seat === null || !isMcpSeat(state, seat)) {
      return errorOf('not-allowed', 'Only your own MCP seat of this breakout can do this.');
    }
    return { state, seat };
  };

  const getSeatVisibleView: McpCommands['getSeatVisibleView'] = async (
    input,
  ): Promise<QueryResult<VisibleView>> => {
    const found = await mcpSeatOf(input);
    if ('code' in found) return { ok: false, error: found };
    const { state, seat } = found;
    if (state.collab.phase !== 'sealing' || sealedOf(state, seat)) {
      return {
        ok: false,
        error: errorOf('wrong-phase', 'This seat has no position left to write.'),
      };
    }
    const visible = visibleSet(state, { kind: 'position', seat });
    if (!visible.ok) {
      return { ok: false, error: errorOf('unavailable', `view:${visible.reason}`) };
    }
    return { ok: true, value: visible.view };
  };

  const conflict = async (collabId: string): Promise<CommandResult> => {
    await core.ensureFollowUps(collabId);
    return refused('conflict', alreadySealed);
  };

  const submitPosition: McpCommands['submitPosition'] = async (input) => {
    const found = await mcpSeatOf(input);
    if ('code' in found) return { ok: false, error: found };
    const { state, seat } = found;
    const { id } = state.collab;
    if (sealedOf(state, seat)) return conflict(id);
    if (state.collab.phase !== 'sealing') {
      return refused('wrong-phase', 'This seat has no position left to write.');
    }
    const visible = visibleSet(state, { kind: 'position', seat });
    if (!visible.ok) return refused('unavailable', `view:${visible.reason}`);
    const checked = checkPosition(visible.view, input.reply);
    if (!checked.ok) return refused('invalid-input', checked.reason);
    const turnId = turnIdOf(id, 'position', seat);
    const row = positionRowOf(id, seat, checked.value, core.now(), turnId);
    const inserted = await store.insertExternalPosition(row);
    if (inserted === 0) {
      const now = await store.load(id);
      return now !== null && sealedOf(now, seat)
        ? conflict(id)
        : refused('wrong-phase', 'This seat has no position left to write.');
    }
    await core.appendResultLog(id, resultKeyOf({ id: turnId, kind: 'position', seat }));
    const after = await core.ensureFollowUps(id);
    if (after === null) return succeeded(state.collab);
    await core.notify(after.collab);
    return succeeded(after.collab);
  };

  return { getSeatVisibleView, submitPosition };
};
