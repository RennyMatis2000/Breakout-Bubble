import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModelCall } from '../domain';
import { modelTools, parsePosition, promptBudget } from '../domain';
import { createLogger } from '../log';
import type { HttpFetch, ModelEnv } from './providers';
import { liveRouteConfigs } from './providers';
import { createModelRoutes } from './routes';

const envFile = process.env['BB_ENV_FILE']?.trim() ?? '';

const write = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

const freeEndpoint = (env: ModelEnv): ReadonlySet<string> =>
  new Set([
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env['CLOUDFLARE_ACCOUNT_ID']?.trim() ?? '')}/ai/v1/chat/completions @cf/openai/gpt-oss-120b`,
    'https://api.groq.com/openai/v1/chat/completions openai/gpt-oss-120b',
  ]);

const sample: ModelCall = {
  turnId: 'live:position:A',
  replay: null,
  prompt: {
    system:
      'You are one agent in a two-agent review. Answer only by calling submit_position. Cite only the object ids given.',
    user: [
      'Question: should settings sync ship this release?',
      'jira:DEMO-1 (work_item) Sync settings across devices: customers want their settings on every device.',
      'jira-comment:10001 (comment) Load test: the sync service has not been load tested yet.',
    ].join('\n'),
  },
  tool: modelTools.position,
  maxCompletionTokens: promptBudget.output,
};

await test(
  'both free model routes answer a ping and a valid position, and nothing else is called',
  {
    skip:
      envFile === ''
        ? 'BB_ENV_FILE is not set: point it at a local env file holding CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN and GROQ_API_KEY to run this live check.'
        : false,
  },
  async () => {
    process.loadEnvFile(envFile);
    const env: ModelEnv = { ...process.env, REPLAY_SET: undefined };
    const called: string[] = [];
    const recordingFetch: HttpFetch = (url, request) => {
      const { model } = JSON.parse(request.body) as { readonly model?: unknown };
      called.push(`${url} ${String(model)}`);
      return fetch(url, request);
    };
    const io = { fetch: recordingFetch, clock: { now: () => new Date() }, env };
    const logger = createLogger(() => undefined);

    const ping = await createModelRoutes({ io, logger, recordedRuns: [] }).ping();
    for (const route of ping.routes) {
      write(
        `ping ${route.route}: ${route.ok ? 'answered' : `failed with ${route.error ?? 'no code'}`} in ${String(route.latencyMs ?? '-')} ms`,
      );
    }
    assert.deepEqual(
      ping.routes.map((route) => `${route.route} ${String(route.ok)}`),
      liveRouteConfigs.map((config) => `${config.route} true`),
    );

    for (const config of liveRouteConfigs) {
      const routes = createModelRoutes({ io, logger, recordedRuns: [], liveRoutes: [config] });
      const started = Date.now();
      const outcome = await routes.call(sample);
      const latencyMs = Date.now() - started;
      if (outcome.status !== 'output') {
        assert.fail(
          `${config.route} returned ${outcome.status}${'code' in outcome ? ` ${outcome.code}` : ''}`,
        );
      }
      write(
        `${config.route}: position in ${String(latencyMs)} ms, ${String(outcome.tokensIn)} tokens in, ${String(outcome.tokensOut)} tokens out`,
      );
      assert.equal(outcome.route, config.route);
      const parsed = parsePosition(outcome.output);
      assert.ok(
        parsed.ok,
        `${config.route}'s position does not parse: ${parsed.ok ? '' : parsed.reason}`,
      );
    }

    const allowed = freeEndpoint(env);
    assert.ok(
      called.every((call) => allowed.has(call)),
      'a request went to an endpoint or model other than the two free routes',
    );
  },
);
