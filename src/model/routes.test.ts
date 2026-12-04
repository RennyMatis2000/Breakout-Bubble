import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ModelCall, RecordedRun, ReplayKey } from '../domain';
import { modelTools, replyParsers } from '../domain';
import { createLogger } from '../log';
import type { HttpFetch, HttpRequest, ModelEnv } from './providers';
import { parseResetSeconds } from './providers';
import type { ModelRoutesOptions } from './routes';
import { createModelRoutes } from './routes';

const cloudflareUrl = 'https://api.cloudflare.com/client/v4/accounts/acct-1/ai/v1/chat/completions';
const groqUrl = 'https://api.groq.com/openai/v1/chat/completions';
const keys = { CLOUDFLARE_API_TOKEN: 'cf-token-value', GROQ_API_KEY: 'groq-key-value' };
const liveEnv: ModelEnv = { CLOUDFLARE_ACCOUNT_ID: 'acct-1', ...keys };

interface Reply {
  readonly status: number;
  readonly body: unknown;
  readonly headers?: Readonly<Record<string, string>>;
}

const fakeNetwork = (replies: Readonly<Record<string, Reply | 'offline'>>) => {
  const sent: { url: string; request: HttpRequest; body: Record<string, unknown> }[] = [];
  const fetch: HttpFetch = (url, request) => {
    sent.push({ url, request, body: JSON.parse(request.body) as Record<string, unknown> });
    const reply = replies[url];
    if (reply === undefined || reply === 'offline') return Promise.reject(new Error('offline'));
    return Promise.resolve({
      status: reply.status,
      headers: { get: (name: string) => reply.headers?.[name.toLowerCase()] ?? null },
      text: () =>
        Promise.resolve(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body)),
    });
  };
  return { fetch, sent };
};

const routesWith = (
  replies: Readonly<Record<string, Reply | 'offline'>>,
  env: ModelEnv = liveEnv,
  options: Partial<Pick<ModelRoutesOptions, 'recordedRuns' | 'checkSets'>> = {},
) => {
  const network = fakeNetwork(replies);
  const lines: string[] = [];
  let ms = 0;
  const routes = createModelRoutes({
    io: { fetch: network.fetch, clock: { now: () => new Date((ms += 250)) }, env },
    logger: createLogger((_level, line) => lines.push(line)),
    recordedRuns: options.recordedRuns ?? [],
    ...(options.checkSets === undefined ? {} : { checkSets: options.checkSets }),
  });
  return { routes, sent: network.sent, lines };
};

const position = {
  stance: 'Ship behind a flag',
  claims: [{ text: 'Load is fine.', citations: ['jira:KAN-1'] }],
};

const completion = (args: string, usage = { prompt_tokens: 1_200, completion_tokens: 310 }) => ({
  id: 'chatcmpl-1',
  object: 'chat.completion',
  choices: [
    {
      index: 0,
      message: {
        role: 'assistant',
        content: null,
        reasoning: 'REASONING-TEXT',
        tool_calls: [
          {
            id: 'call_1',
            type: 'function',
            function: { name: 'submit_position', arguments: args },
          },
        ],
      },
      finish_reason: 'tool_calls',
    },
  ],
  usage,
});

const answered: Reply = { status: 200, body: completion(JSON.stringify(position)) };

const cloudflareSpent: Reply = {
  status: 429,
  body: {
    success: false,
    errors: [
      {
        code: 3036,
        message:
          "You have used up your daily free allocation of 10,000 neurons. Please upgrade to Cloudflare's Workers Paid plan if you would like to continue usage.",
      },
    ],
  },
};

const groqTokensPerMinute: Reply = {
  status: 429,
  headers: {
    'retry-after': '8',
    'x-ratelimit-remaining-requests': '14370',
    'x-ratelimit-reset-tokens': '7.66s',
  },
  body: { error: { message: 'Rate limit reached on tokens per minute (TPM).', type: 'tokens' } },
};

const key: ReplayKey = {
  scenarioId: 'settings-sync',
  kind: 'position',
  persona: 'alex',
  index: 0,
  mode: 'normal',
};

const noReply = { status: 'output', route: 'replay', output: null, tokensIn: 0, tokensOut: 0 };

const missLogged = (lines: readonly string[], errorCode: string) =>
  expect(lines.map((line) => JSON.parse(line) as unknown)).toContainEqual({
    level: 'warn',
    event: 'model.call',
    turnId: 'c42:position:A',
    route: 'replay',
    status: 'no-reply',
    errorCode,
  });

const callOf = (replay: ModelCall['replay'] = null): ModelCall => ({
  turnId: 'c42:position:A',
  replay,
  prompt: { system: 'PROTOCOL-TEXT', user: 'PROMPT-TEXT about the private roadmap' },
  tool: modelTools.position,
  maxCompletionTokens: 1_500,
});

describe('the live routes', () => {
  it('ask Cloudflare first with the tool, low reasoning and the completion cap, and stop when it answers (https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/)', async () => {
    const { routes, sent } = routesWith({ [cloudflareUrl]: answered, [groqUrl]: answered });
    await expect(routes.call(callOf())).resolves.toEqual({
      status: 'output',
      route: 'cloudflare',
      output: position,
      tokensIn: 1_200,
      tokensOut: 310,
    });
    expect(sent.map(({ url }) => url)).toEqual([cloudflareUrl]);
    expect(sent[0]?.request.headers).toEqual({
      authorization: 'Bearer cf-token-value',
      'content-type': 'application/json',
    });
    expect(sent[0]?.body).toEqual({
      model: '@cf/openai/gpt-oss-120b',
      messages: [
        { role: 'system', content: 'PROTOCOL-TEXT' },
        { role: 'user', content: 'PROMPT-TEXT about the private roadmap' },
      ],
      tools: [{ type: 'function', function: modelTools.position }],
      tool_choice: 'required',
      reasoning_effort: 'low',
      max_tokens: 1_500,
    });
  });

  it.each([
    ['a server error', { status: 500, body: 'upstream failed' }],
    ['no connection', 'offline'],
    ['its capacity being exceeded (3040)', { status: 429, body: { errors: [{ code: 3040 }] } }],
    ['its daily free allocation being spent (3036)', cloudflareSpent],
  ] as const)('fall back to Groq on Cloudflare %s', async (_name, failure) => {
    const { routes, sent } = routesWith({ [cloudflareUrl]: failure, [groqUrl]: answered });
    await expect(routes.call(callOf())).resolves.toMatchObject({ status: 'output', route: 'groq' });
    expect(sent.map(({ url }) => url)).toEqual([cloudflareUrl, groqUrl]);
    expect(sent[1]?.request.headers['authorization']).toBe('Bearer groq-key-value');
    expect(sent[1]?.body).toMatchObject({
      model: 'openai/gpt-oss-120b',
      max_completion_tokens: 1_500,
      reasoning_effort: 'low',
    });
  });

  it('skip a route whose key or account is missing without sending to it', async () => {
    const { routes, sent } = routesWith(
      { [cloudflareUrl]: answered, [groqUrl]: answered },
      { ...keys, CLOUDFLARE_ACCOUNT_ID: ' ' },
    );
    await expect(routes.call(callOf())).resolves.toMatchObject({ route: 'groq' });
    expect(sent.map(({ url }) => url)).toEqual([groqUrl]);
  });

  it.each([
    [
      'its tokens per minute, after the later of retry-after and the token reset',
      groqTokensPerMinute,
      { status: 'rate-limited', route: 'groq', retryAfterSeconds: 8 },
    ],
    [
      'its tokens per minute, after the token reset alone (https://console.groq.com/docs/rate-limits)',
      { ...groqTokensPerMinute, headers: { 'x-ratelimit-reset-tokens': '7.66s' } },
      { status: 'rate-limited', route: 'groq', retryAfterSeconds: 8 },
    ],
    [
      'its requests per day, by x-ratelimit-remaining-requests 0',
      {
        status: 429,
        headers: { 'x-ratelimit-remaining-requests': '0', 'retry-after': '30' },
        body: {},
      },
      { status: 'quota-spent' },
    ],
    [
      'a daily limit, by a retry-after past a minute',
      { status: 429, headers: { 'retry-after': '431' }, body: {} },
      { status: 'quota-spent' },
    ],
    [
      'its tokens per day, by the limit its message names',
      {
        status: 429,
        body: {
          error: {
            message:
              'Rate limit reached for model `openai/gpt-oss-120b` on tokens per day (TPD): Limit 200000, Used 199000, Requested 6500.',
            code: 'rate_limit_exceeded',
          },
        },
      },
      { status: 'quota-spent' },
    ],
    [
      'a server error, as a provider error',
      { status: 503, body: {} },
      { status: 'provider-error', route: 'groq', code: 'http-503', retryAfterSeconds: 60 },
    ],
  ] as const)(
    'report quota spent on both routes only when Groq too spends %s',
    async (_name, groq, outcome) => {
      const { routes } = routesWith({ [cloudflareUrl]: cloudflareSpent, [groqUrl]: groq });
      await expect(routes.call(callOf())).resolves.toEqual(outcome);
    },
  );

  it('report the route that may answer soonest when only one has spent its quota', async () => {
    const { routes } = routesWith({
      [cloudflareUrl]: {
        status: 500,
        body: { errors: [{ code: 3007, message: 'Request timeout' }] },
      },
      [groqUrl]: { status: 429, headers: { 'x-ratelimit-remaining-requests': '0' }, body: {} },
    });
    await expect(routes.call(callOf())).resolves.toEqual({
      status: 'provider-error',
      route: 'cloudflare',
      code: 'http-500:3007',
      retryAfterSeconds: 60,
    });
  });

  it('return the tool arguments as the model gave them, and null for a reply without the tool call', async () => {
    const noTool = completion('');
    const { routes } = routesWith({
      [cloudflareUrl]: { status: 200, body: completion('{"stance": "Ship", "claims": [') },
      [groqUrl]: answered,
    });
    await expect(routes.call(callOf())).resolves.toMatchObject({
      route: 'cloudflare',
      output: '{"stance": "Ship", "claims": [',
    });
    const withoutCall = routesWith({
      [cloudflareUrl]: {
        status: 200,
        body: { ...noTool, choices: [{ message: { role: 'assistant', content: 'Ship it.' } }] },
      },
    });
    await expect(withoutCall.routes.call(callOf())).resolves.toEqual({
      status: 'output',
      route: 'cloudflare',
      output: null,
      tokensIn: 1_200,
      tokensOut: 310,
    });
  });

  it('log only route, status, latency and token counts, never a key, the prompt or the reasoning', async () => {
    const { routes, lines } = routesWith({ [cloudflareUrl]: cloudflareSpent, [groqUrl]: answered });
    const outcome = await routes.call(callOf());
    await routes.ping();
    const logged = lines.join('\n');
    for (const text of [
      'cf-token-value',
      'groq-key-value',
      'acct-1',
      'PROTOCOL-TEXT',
      'PROMPT-TEXT',
      'REASONING-TEXT',
      'neurons',
    ]) {
      expect(logged).not.toContain(text);
      expect(JSON.stringify(outcome)).not.toContain(text);
    }
    expect(lines.map((line) => JSON.parse(line) as unknown)).toContainEqual({
      level: 'info',
      event: 'model.call',
      turnId: 'c42:position:A',
      route: 'groq',
      status: 'output',
      durationMs: 250,
      tokensIn: 1_200,
      tokensOut: 310,
    });
  });
});

describe('parseResetSeconds', () => {
  it.each([
    ['7.66s', 7.66],
    ['2m59.56s', 179.56],
    ['450ms', 0.45],
    ['1h2m3s', 3_723],
    ['8', 8],
    [' 0.5 ', 0.5],
  ])(
    'reads %s as Groq writes its reset headers (https://console.groq.com/docs/rate-limits)',
    (text, seconds) => {
      expect(parseResetSeconds(text)).toBeCloseTo(seconds, 9);
    },
  );

  it.each([null, '', 'soon', 's', '5x', '1s1s', '-3s', '7.66 s'])('reads %j as no time', (text) => {
    expect(parseResetSeconds(text)).toBeNull();
  });

  it('reads any duration in hours, minutes, seconds and milliseconds as their sum', () => {
    fc.assert(
      fc.property(
        fc.nat({ max: 23 }),
        fc.nat({ max: 59 }),
        fc.nat({ max: 59_999 }),
        (hours, minutes, milliseconds) => {
          const text = `${hours > 0 ? `${String(hours)}h` : ''}${minutes > 0 ? `${String(minutes)}m` : ''}${String(milliseconds / 1_000)}s`;
          expect(parseResetSeconds(text)).toBeCloseTo(
            hours * 3_600 + minutes * 60 + milliseconds / 1_000,
            6,
          );
        },
      ),
    );
  });
});

describe('the replay route', () => {
  const run: RecordedRun = {
    scenarioId: 'settings-sync',
    recordedAt: '2026-12-05T09:00:00.000Z',
    route: 'cloudflare',
    model: '@cf/openai/gpt-oss-120b',
    replies: [
      {
        ...key,
        output: { stance: 'Ship', claims: [{ text: 'Load.', citations: ['seed:sync-1'] }] },
      },
    ],
  };
  const replayed = (replayKey: ReplayKey) => ({
    key: replayKey,
    seedObjects: { 'sync-1': 'jira:KAN-7' as const },
    replayed: true,
  });

  it("answers a replayed collab's call from its recorded run with its own object ids, calling no provider", async () => {
    const { routes, sent } = routesWith(
      { [cloudflareUrl]: answered },
      { ...liveEnv, REPLAY_SET: 'invalid-position' },
      { recordedRuns: [run] },
    );
    await expect(routes.call(callOf(replayed(key)))).resolves.toEqual({
      status: 'output',
      route: 'replay',
      output: { stance: 'Ship', claims: [{ text: 'Load.', citations: ['jira:KAN-7'] }] },
      tokensIn: 0,
      tokensOut: 0,
    });
    expect(sent).toEqual([]);
  });

  it('answers a key its recorded run does not hold with no output, which fails the turn, calling no provider', async () => {
    const { routes, sent, lines } = routesWith({ [cloudflareUrl]: answered }, liveEnv, {
      recordedRuns: [run],
    });
    await expect(routes.call(callOf(replayed({ ...key, persona: 'sam' })))).resolves.toEqual(
      noReply,
    );
    expect(Object.values(replyParsers).map((parse) => parse(noReply.output).ok)).toEqual([
      false,
      false,
      false,
    ]);
    missLogged(lines, 'no-recorded-reply');
    expect(sent).toEqual([]);
  });
});

describe('REPLAY_SET', () => {
  const checkEnv: ModelEnv = { ...liveEnv, REPLAY_SET: 'invalid-position' };
  const demo = (replayKey: ReplayKey) => ({
    key: replayKey,
    seedObjects: { 'sync-1': 'jira:KAN-7' as const },
    replayed: false,
  });

  it('answers every call from the check set it names in src/model/check-sets, calling no provider', async () => {
    const { routes, sent } = routesWith({ [cloudflareUrl]: answered }, checkEnv);
    await expect(routes.call(callOf(demo({ ...key, persona: 'sam' })))).resolves.toEqual({
      status: 'output',
      route: 'replay',
      output: {
        claims: [
          { text: 'The sync service has never been load tested.', citations: ['jira:KAN-7'] },
        ],
      },
      tokensIn: 0,
      tokensOut: 0,
    });
    expect(sent).toEqual([]);
  });

  it.each([
    ['a turn built in the wrong mode', demo({ ...key, mode: 'devils-advocate' })],
    ['a turn of another scenario', demo({ ...key, scenarioId: 'api-v1-retirement' })],
    ['a call without a replay request', null],
  ])('finds no reply for %s and calls no provider', async (_name, replay) => {
    const { routes, sent, lines } = routesWith({ [cloudflareUrl]: answered }, checkEnv);
    await expect(routes.call(callOf(replay))).resolves.toEqual(noReply);
    missLogged(lines, 'no-recorded-reply');
    expect(sent).toEqual([]);
  });

  it('answers nothing for a name that is no check set, or a set that does not parse', async () => {
    const unknown = routesWith(
      { [cloudflareUrl]: answered },
      { ...liveEnv, REPLAY_SET: 'held-gapp' },
    );
    await expect(unknown.routes.call(callOf(demo(key)))).resolves.toEqual(noReply);
    missLogged(unknown.lines, 'unknown-check-set');
    const broken = routesWith(
      { [cloudflareUrl]: answered },
      { ...liveEnv, REPLAY_SET: 'broken' },
      {
        checkSets: { broken: { scenarioId: 'settings-sync', replies: [{ kind: 'position' }] } },
      },
    );
    await expect(broken.routes.call(callOf(demo(key)))).resolves.toEqual(noReply);
    missLogged(broken.lines, 'invalid-check-set');
    expect([...unknown.sent, ...broken.sent]).toEqual([]);
  });

  it.each([undefined, '', '  '])('leaves the live routes answering when it is %j', async (name) => {
    const { routes, sent } = routesWith(
      { [cloudflareUrl]: answered },
      { ...liveEnv, REPLAY_SET: name },
    );
    await expect(routes.call(callOf(demo(key)))).resolves.toMatchObject({ route: 'cloudflare' });
    expect(sent).toHaveLength(1);
  });
});

describe('ping', () => {
  it('sends one one-token request per live route and names the active check set', async () => {
    const { routes, sent } = routesWith(
      { [cloudflareUrl]: answered, [groqUrl]: answered },
      { ...liveEnv, REPLAY_SET: 'invalid-position' },
    );
    await expect(routes.ping()).resolves.toEqual({
      routes: [
        { route: 'cloudflare', ok: true, latencyMs: expect.any(Number) as number, error: null },
        { route: 'groq', ok: true, latencyMs: expect.any(Number) as number, error: null },
      ],
      activeCheckSet: 'invalid-position',
    });
    expect(sent.map(({ body }) => [body['max_tokens'], body['max_completion_tokens']])).toEqual([
      [1, undefined],
      [undefined, 1],
    ]);
  });

  it("reports a missing key as that route's error, sends nothing to it and names no check set", async () => {
    const { routes, sent } = routesWith(
      { [cloudflareUrl]: cloudflareSpent },
      { CLOUDFLARE_ACCOUNT_ID: 'acct-1', CLOUDFLARE_API_TOKEN: 'cf-token-value' },
    );
    await expect(routes.ping()).resolves.toEqual({
      routes: [
        { route: 'cloudflare', ok: false, latencyMs: 250, error: 'quota-spent' },
        { route: 'groq', ok: false, latencyMs: null, error: 'missing-secret:GROQ_API_KEY' },
      ],
      activeCheckSet: null,
    });
    expect(sent.map(({ url }) => url)).toEqual([cloudflareUrl]);
  });
});
