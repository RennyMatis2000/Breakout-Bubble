import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModelCall } from '../domain';
import { modelTools, promptBudget } from '../domain';
import { createLogger } from '../log';
import type { LiveAttempt } from './live-check';
import { liveAttemptLimit, positionAttempts } from './live-check';
import type { HttpFetch, ModelEnv } from './providers';
import { liveRouteConfigs } from './providers';
import { createModelRoutes } from './routes';

const envFile = process.env['BB_ENV_FILE']?.trim() ?? '';

const write = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

const describeAttempt = ({ outcome, verdict, latencyMs }: LiveAttempt): string => {
  if (outcome.status !== 'output') {
    return `${outcome.status}${'code' in outcome ? ` ${outcome.code}` : ''} in ${String(latencyMs)} ms`;
  }
  const tokens = `${String(outcome.tokensIn)} tokens in, ${String(outcome.tokensOut)} tokens out`;
  const parsed = verdict === null || verdict.ok ? 'parsed' : `invalid: ${verdict.reason}`;
  return `position in ${String(latencyMs)} ms, ${tokens}, ${parsed}`;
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
      'You are one agent in a two-agent review. Answer only by calling submit_position. Cite only the object ids given, each written exactly as it appears before its title, such as jira-comment:10001, never a bare number.',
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
  `both free model routes answer a ping and a valid position within ${String(liveAttemptLimit)} attempts, and nothing else is called`,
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
      const attempts = await positionAttempts(routes, sample, Date.now);
      for (const [at, attempt] of attempts.entries()) {
        write(`${config.route} attempt ${String(at + 1)}: ${describeAttempt(attempt)}`);
      }
      const last = attempts.at(-1);
      assert.ok(last !== undefined);
      assert.equal(
        last.outcome.status,
        'output',
        `${config.route} returned ${describeAttempt(last)}`,
      );
      assert.equal('route' in last.outcome ? last.outcome.route : null, config.route);
      assert.ok(
        last.verdict?.ok === true,
        `${config.route}'s position does not parse after ${String(attempts.length)} attempts`,
      );
    }

    const allowed = freeEndpoint(env);
    assert.ok(
      called.every((call) => allowed.has(call)),
      'a request went to an endpoint or model other than the two free routes',
    );
  },
);
