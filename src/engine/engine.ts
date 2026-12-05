import type { EngineApi } from './api';
import { createHoldCommands } from './ask';
import { createCommands } from './commands';
import type { CreateEngine } from './contract';
import { makeCore, refused } from './core';
import { createDecisionCommands } from './decision';
import { createQueries } from './views';

const unavailable = (step: string) => () =>
  Promise.resolve(refused('unavailable', `${step} is not available in this version.`));

/** Builds the engine over the ports: the sealed round's, the held items' and the decisions' commands and the read queries. */
export const createEngine: CreateEngine = (ports, _seededHistory, options): EngineApi => {
  const core = makeCore(ports, options);
  const commands = createCommands(core);
  const holds = createHoldCommands(core);
  const decisions = createDecisionCommands(core);
  const queries = createQueries(core);
  return {
    ...queries,
    ...commands,
    ...holds,
    ...decisions,
    reopen: unavailable('Reopening a decision'),
    openReplay: unavailable('Watching the recorded run'),
  };
};
