import type { EngineApi } from './api';
import { createHoldCommands } from './ask';
import { createCommands } from './commands';
import type { CreateEngine } from './contract';
import { makeCore } from './core';
import { createDecisionCommands } from './decision';
import { createLogQueries } from './log';
import { createMcpCommands } from './mcp';
import { createReopenCommands } from './reopen';
import { createReplayCommands } from './replay';
import { createQueries } from './views';

/** Builds the engine over the ports and the seeded history: the sealed round's, the held items', the decisions', the reopen's, the replay's and the external MCP seat's commands, the read queries and the log queries. */
export const createEngine: CreateEngine = (ports, seededHistory, options): EngineApi => {
  const core = makeCore(ports, options);
  return {
    ...createQueries(core),
    ...createLogQueries(core),
    ...createCommands(core, seededHistory),
    ...createHoldCommands(core),
    ...createDecisionCommands(core),
    ...createReopenCommands(core),
    ...createReplayCommands(core),
    ...createMcpCommands(core),
  };
};
