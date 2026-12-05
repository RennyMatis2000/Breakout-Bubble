import type { EngineApi } from './api';
import { createCommands } from './commands';
import type { CreateEngine } from './contract';
import { makeCore, refused } from './core';
import { createDecisionCommands } from './decision';
import { createQueries } from './views';

const unavailable = (step: string) => () =>
  Promise.resolve(refused('unavailable', `${step} is not available in this version.`));

/** Builds the engine over the ports: the sealed round's and the decisions' commands and the read queries. */
export const createEngine: CreateEngine = (ports, _seededHistory, options): EngineApi => {
  const core = makeCore(ports, options);
  const commands = createCommands(core);
  const decisions = createDecisionCommands(core);
  const queries = createQueries(core);
  return {
    ...queries,
    ...commands,
    ...decisions,
    share: unavailable('Sharing a held item'),
    decline: unavailable('Declining a held item'),
    reopen: unavailable('Reopening a decision'),
    openReplay: unavailable('Watching the recorded run'),
  };
};
