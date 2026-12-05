import type { EngineApi } from './api';
import { createHoldCommands } from './ask';
import { createCommands } from './commands';
import type { CreateEngine } from './contract';
import { makeCore, refused } from './core';
import { createDecisionCommands } from './decision';
import { createLogQueries } from './log';
import { createReopenCommands } from './reopen';
import { createQueries } from './views';

const unavailable = (step: string) => () =>
  Promise.resolve(refused('unavailable', `${step} is not available in this version.`));

/** Builds the engine over the ports and the seeded history: the sealed round's, the held items', the decisions' and the reopen's commands, the read queries and the log queries. */
export const createEngine: CreateEngine = (ports, seededHistory, options): EngineApi => {
  const core = makeCore(ports, options);
  const commands = createCommands(core, seededHistory);
  const holds = createHoldCommands(core);
  const decisions = createDecisionCommands(core);
  const reopens = createReopenCommands(core);
  const queries = createQueries(core);
  const logQueries = createLogQueries(core);
  return {
    ...queries,
    ...logQueries,
    ...commands,
    ...holds,
    ...decisions,
    ...reopens,
    openReplay: unavailable('Watching the recorded run'),
  };
};
