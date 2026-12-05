import type { EngineApi } from './api';
import { createCommands } from './commands';
import type { CreateEngine } from './contract';
import { makeCore, refused } from './core';
import { createQueries } from './views';

const unavailable = (step: string) => () =>
  Promise.resolve(refused('unavailable', `${step} is not available in this version.`));

/** Builds the engine over the ports: the sealed round's commands and the read queries. */
export const createEngine: CreateEngine = (ports, _seededHistory, options): EngineApi => {
  const core = makeCore(ports, options);
  const commands = createCommands(core);
  const queries = createQueries(core);
  return {
    ...queries,
    ...commands,
    share: unavailable('Sharing a held item'),
    decline: unavailable('Declining a held item'),
    decide: unavailable('Deciding'),
    dismissGap: unavailable('Dismissing a gap'),
    reassign: unavailable('Reassigning a decision'),
    reopen: unavailable('Reopening a decision'),
    openReplay: unavailable('Watching the recorded run'),
  };
};
