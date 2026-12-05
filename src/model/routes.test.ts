import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ModelCall, ModelOutcome, RecordedRun, ReplayKey } from '../domain';
import { modelTools, replyParsers } from '../domain';
import { createLogger } from '../log';
import { fixturePrompt } from '../testing';
import { positionAttempts } from './live-check';
import type { HttpFetch, HttpRequest, ModelEnv } from './providers';
import { parseResetSeconds, parseRetryAfter } from './providers';
import type { ModelIo, ModelRoutes, ModelRoutesOptions } from './routes';
import { createModelRoutes } from './routes';

const cloudflareUrl = 'https://api.cloudflare.com/client/v4/accounts/acct-1/ai/v1/chat/completions';
const groqUrl = 'https://api.groq.com/openai/v1/chat/completions';
const keys = { CLOUDFLARE_API_TOKEN: 'cf-token-value', GROQ_API_KEY: 'groq-key-value' };
const liveEnv: ModelEnv = { CLOUDFLARE_ACCOUNT_ID: 'acct-1', ...keys };
const cloudflareOnly: ModelEnv = {
  CLOUDFLARE_ACCOUNT_ID: 'acct-1',
  CLOUDFLARE_API_TOKEN: 'cf-token-value',
};

interface Reply {
  readonly status: number;
  readonly body: unknown;
  readonly headers?: Readonly<Record<string, string>>;
  readonly unreadable?: true;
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
        reply.unreadable === true
          ? Promise.reject(new Error('interrupted body'))
          : Promise.resolve(
              typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body),
            ),
    });
  };
  return { fetch, sent };
};

const routesWith = (
  replies: Readonly<Record<string, Reply | 'offline'>>,
  env: ModelEnv = liveEnv,
  options: Partial<Pick<ModelRoutesOptions, 'recordedRuns' | 'checkSets'>> &
    Partial<Pick<ModelIo, 'clock'>> = {},
) => {
  const network = fakeNetwork(replies);
  const lines: string[] = [];
  let ms = 0;
  const routes = createModelRoutes({
    io: {
      fetch: network.fetch,
      clock: options.clock ?? { now: () => new Date((ms += 250)) },
      env,
    },
    logger: createLogger((_level, line) => lines.push(line)),
    recordedRuns: options.recordedRuns ?? [],
    ...(options.checkSets === undefined ? {} : { checkSets: options.checkSets }),
  });
  return { routes, sent: network.sent, lines };
};

const logged = (lines: readonly string[]) => lines.map((line) => JSON.parse(line) as unknown);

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

const groqLimit = (limit: string, headers: Readonly<Record<string, string>> = {}): Reply => ({
  status: 429,
  headers,
  body: {
    error: {
      message: `Rate limit reached for model \`openai/gpt-oss-120b\` in organization \`org_1\` service tier \`on_demand\` on ${limit}: Limit 8000, Used 6500, Requested 6500. Please try again in 37.5s.`,
      type: 'tokens',
      code: 'rate_limit_exceeded',
    },
  },
});

const groqTokensPerMinute = groqLimit('tokens per minute (TPM)', {
  'retry-after': '8',
  'x-ratelimit-remaining-requests': '14370',
  'x-ratelimit-reset-tokens': '7.66s',
});

const groqRefusedCall: Reply = {
  status: 400,
  body: {
    error: {
      message: 'Failed to call a function. Please adjust your prompt.',
      type: 'invalid_request_error',
      code: 'tool_use_failed',
      failed_generation: '<function=submit_position>{"stance":',
    },
  },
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

const prompt = fixturePrompt('PROTOCOL-TEXT', {
  title: 'PROMPT-TEXT',
  excerpt: 'about the private roadmap',
});

const callOf = (replay: ModelCall['replay'] = null): ModelCall => ({
  turnId: 'c42:position:A',
  replay,
  prompt,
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
        { role: 'user', content: prompt.user },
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
    [
      'an HTTP 200 with no choice and an error object',
      { status: 200, body: { choices: [], error: { code: 'upstream_error' } } },
    ],
    ['an HTTP 200 whose body is not JSON', { status: 200, body: 'upstream failed' }],
    ['an HTTP 200 whose body cannot be read', { status: 200, body: '', unreadable: true }],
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
    ["Cloudflare's daily quota spent is quota spent", cloudflareSpent, { status: 'quota-spent' }],
    [
      "a Cloudflare 503 is Cloudflare's own wait",
      { status: 503, headers: { 'retry-after': '120' }, body: {} },
      { status: 'provider-error', route: 'cloudflare', code: 'http-503', retryAfterSeconds: 120 },
    ],
  ] as const)(
    'count a route without its key as absent, so with no Groq key %s and Groq gets no request',
    async (_name, cloudflare, outcome) => {
      const { routes, sent } = routesWith(
        { [cloudflareUrl]: cloudflare, [groqUrl]: answered },
        cloudflareOnly,
      );
      await expect(routes.call(callOf())).resolves.toEqual(outcome);
      expect(sent.map(({ url }) => url)).toEqual([cloudflareUrl]);
    },
  );

  it('report a provider error naming the missing secrets when no route has its key, sending nothing', async () => {
    const { routes, sent, lines } = routesWith({ [cloudflareUrl]: answered }, {});
    await expect(routes.call(callOf())).resolves.toEqual({
      status: 'provider-error',
      route: 'cloudflare',
      code: 'missing-secret:CLOUDFLARE_ACCOUNT_ID:CLOUDFLARE_API_TOKEN:GROQ_API_KEY',
      retryAfterSeconds: 3_600,
    });
    expect(sent).toEqual([]);
    expect(logged(lines)).toContainEqual(
      expect.objectContaining({
        errorCode: 'missing-secret:CLOUDFLARE_ACCOUNT_ID:CLOUDFLARE_API_TOKEN:GROQ_API_KEY',
      }),
    );
  });

  it.each([
    [
      'tokens per minute (TPM), rate-limited after the later of retry-after and x-ratelimit-reset-tokens',
      groqTokensPerMinute,
      { status: 'rate-limited', route: 'groq', retryAfterSeconds: 8 },
    ],
    [
      'tokens per minute (TPM) with a 75 s wait and 14,000 requests left today, rate-limited after the wait however long',
      groqLimit('tokens per minute (TPM)', {
        'retry-after': '75',
        'x-ratelimit-remaining-requests': '14000',
        'x-ratelimit-reset-tokens': '1m15s',
      }),
      { status: 'rate-limited', route: 'groq', retryAfterSeconds: 75 },
    ],
    [
      'requests per minute (RPM) asking for 431 s, rate-limited after them',
      groqLimit('requests per minute (RPM)', { 'retry-after': '431' }),
      { status: 'rate-limited', route: 'groq', retryAfterSeconds: 431 },
    ],
    [
      'no readable body, rate-limited after x-ratelimit-reset-tokens alone',
      {
        status: 429,
        headers: { 'x-ratelimit-reset-tokens': '2m59.56s' },
        body: '',
        unreadable: true,
      },
      { status: 'rate-limited', route: 'groq', retryAfterSeconds: 180 },
    ],
    [
      'no message and no reset, rate-limited after the default wait',
      { status: 429, body: {} },
      { status: 'rate-limited', route: 'groq', retryAfterSeconds: 60 },
    ],
    [
      'tokens per day (TPD), quota spent',
      groqLimit('tokens per day (TPD)', { 'retry-after': '113' }),
      { status: 'quota-spent' },
    ],
    [
      'requests per day (RPD), quota spent',
      groqLimit('requests per day (RPD)'),
      { status: 'quota-spent' },
    ],
    [
      'x-ratelimit-remaining-requests 0, which always counts requests per day, quota spent',
      {
        status: 429,
        headers: { 'x-ratelimit-remaining-requests': '0', 'retry-after': '30' },
        body: {},
      },
      { status: 'quota-spent' },
    ],
    [
      'a server error, a provider error',
      { status: 503, body: {} },
      { status: 'provider-error', route: 'groq', code: 'http-503', retryAfterSeconds: 60 },
    ],
  ] as const)(
    "read Groq's 429 by the limit it names, the error object's message (https://console.groq.com/docs/errors) and the headers that always count RPD and TPM (https://console.groq.com/docs/rate-limits), with Cloudflare's quota spent: %s",
    async (_name, groq, outcome) => {
      const { routes } = routesWith({ [cloudflareUrl]: cloudflareSpent, [groqUrl]: groq });
      await expect(routes.call(callOf())).resolves.toEqual(outcome);
    },
  );

  it.each([
    [
      'Cloudflare 503 and a Groq per-minute limit resetting in 2m59.56s',
      { status: 503, body: {} },
      groqLimit('tokens per minute (TPM)', { 'x-ratelimit-reset-tokens': '2m59.56s' }),
      { status: 'rate-limited', route: 'groq', retryAfterSeconds: 180 },
    ],
    [
      'Cloudflare asking for 300 s and Groq for 8 s',
      { status: 503, headers: { 'retry-after': '300' }, body: {} },
      groqTokensPerMinute,
      { status: 'provider-error', route: 'cloudflare', code: 'http-503', retryAfterSeconds: 300 },
    ],
    [
      'Cloudflare timing out and Groq having spent its day, which sets no wait',
      { status: 500, body: { errors: [{ code: 3007, message: 'Request timeout' }] } },
      { status: 429, headers: { 'x-ratelimit-remaining-requests': '0' }, body: {} },
      {
        status: 'provider-error',
        route: 'cloudflare',
        code: 'http-500:3007',
        retryAfterSeconds: 60,
      },
    ],
  ] as const)(
    'wait for the route that resets last, so a retry reaches no route before its reset: %s',
    async (_name, cloudflare, groq, outcome) => {
      const { routes } = routesWith({ [cloudflareUrl]: cloudflare, [groqUrl]: groq });
      await expect(routes.call(callOf())).resolves.toEqual(outcome);
    },
  );

  it('wait until a retry-after HTTP-date, counted from the clock (https://www.rfc-editor.org/rfc/rfc9110#field.retry-after)', async () => {
    const now = Date.UTC(2026, 11, 5, 12);
    const { routes } = routesWith(
      {
        [cloudflareUrl]: {
          status: 503,
          headers: { 'retry-after': new Date(now + 600_000).toUTCString() },
          body: {},
        },
        [groqUrl]: groqLimit('tokens per day (TPD)'),
      },
      liveEnv,
      { clock: { now: () => new Date(now) } },
    );
    await expect(routes.call(callOf())).resolves.toEqual({
      status: 'provider-error',
      route: 'cloudflare',
      code: 'http-503',
      retryAfterSeconds: 600,
    });
  });

  it.each([
    ['the refusal Groq sends', groqRefusedCall],
    [
      'the refusal its tool-use docs show, without a code (https://console.groq.com/docs/tool-use/local-tool-calling)',
      {
        status: 400,
        body: {
          error: {
            message: 'Invalid tool call generated',
            type: 'invalid_request_error',
            failed_generation: {
              reason: 'Tool call arguments are not valid JSON',
              tool_call_id: 'call_abc123',
              attempted_arguments: "{'location': 'New York'}",
            },
          },
        },
      },
    ],
  ] as const)(
    "spend an attempt on a tool call Groq refuses as the model's own malformed generation (HTTP 400 with failed_generation): %s",
    async (_name, refusal) => {
      const { routes, sent, lines } = routesWith({
        [cloudflareUrl]: cloudflareSpent,
        [groqUrl]: refusal,
      });
      const outcomes = [await routes.call(callOf()), await routes.call(callOf())];
      expect(outcomes.map((outcome) => outcome.status)).toEqual(['output', 'output']);
      expect(outcomes[0]).toMatchObject({ route: 'groq', output: null });
      expect(replyParsers.position(null).ok).toBe(false);
      expect(sent.filter(({ url }) => url === groqUrl)).toHaveLength(2);
      expect(logged(lines)).toContainEqual(
        expect.objectContaining({
          level: 'warn',
          route: 'groq',
          status: 'output',
          errorCode: 'http-400:tool_use_failed',
        }),
      );
    },
  );

  it('estimate the tokens of a completion that reports no usage from the bodies sent and received, at three characters a token, and log them as estimated', async () => {
    const body = { ...completion(JSON.stringify(position)), usage: undefined };
    const { routes, sent, lines } = routesWith({ [cloudflareUrl]: { status: 200, body } });
    const outcome = await routes.call(callOf());
    expect(outcome).toEqual({
      status: 'output',
      route: 'cloudflare',
      output: position,
      tokensIn: Math.ceil((sent[0]?.request.body.length ?? 0) / 3),
      tokensOut: Math.ceil(JSON.stringify(body).length / 3),
    });
    expect(outcome).not.toMatchObject({ tokensIn: 0 });
    expect(outcome).not.toMatchObject({ tokensOut: 0 });
    expect(logged(lines)).toContainEqual(
      expect.objectContaining({ status: 'output', errorCode: 'usage-estimated' }),
    );
  });

  it('build an error code only from the HTTP status and the provider codes it knows, so no provider text reaches the log, the outcome or ping', async () => {
    const canary = 'ProviderEchoOfACredential'.padEnd(40, 'x');
    const { routes, lines } = routesWith({
      [cloudflareUrl]: { status: 401, body: { errors: [{ code: canary, message: canary }] } },
      [groqUrl]: { status: 503, body: { error: { code: canary, message: canary } } },
    });
    const outcome = await routes.call(callOf());
    const ping = await routes.ping();
    expect(outcome).toEqual({
      status: 'provider-error',
      route: 'cloudflare',
      code: 'http-401',
      retryAfterSeconds: 60,
    });
    expect(ping.routes.map((route) => route.error)).toEqual(['http-401', 'http-503']);
    expect([...lines, JSON.stringify(outcome), JSON.stringify(ping)].join('\n')).not.toContain(
      'ProviderEcho',
    );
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

describe('parseRetryAfter', () => {
  const now = Date.UTC(2026, 11, 5, 12);

  it.each([
    ['120', 120],
    ['Sat, 05 Dec 2026 12:10:00 GMT', 600],
    ['Sat, 05 Dec 2026 11:00:00 GMT', 0],
  ])(
    'reads %s as seconds or an HTTP-date from the clock (https://www.rfc-editor.org/rfc/rfc9110#field.retry-after)',
    (text, seconds) => {
      expect(parseRetryAfter(text, now)).toBe(seconds);
    },
  );

  it.each([null, '', 'soon', '2m', 'Sat, 05 Dec 2026 12:10:00', '-5'])(
    'reads %j as no time',
    (text) => {
      expect(parseRetryAfter(text, now)).toBeNull();
    },
  );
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

  it('reports a route that answers HTTP 200 without a completion as failed', async () => {
    const { routes } = routesWith({
      [cloudflareUrl]: { status: 200, body: { choices: [], error: { code: 'upstream_error' } } },
      [groqUrl]: {
        status: 200,
        body: { choices: [{ message: { role: 'assistant', content: '' } }] },
      },
    });
    await expect(routes.ping()).resolves.toMatchObject({
      routes: [
        { route: 'cloudflare', ok: false, error: 'http-200:no-completion' },
        { route: 'groq', ok: true, error: null },
      ],
    });
  });
});

describe('the live check', () => {
  const output = (reply: unknown): ModelOutcome => ({
    status: 'output',
    route: 'cloudflare',
    output: reply,
    tokensIn: 255,
    tokensOut: 99,
  });
  const bareCitation = output({
    stance: 'No, the release should not ship yet',
    claims: [{ text: 'The sync service has not been load tested.', citations: ['10001'] }],
  });
  const valid = output(position);
  const scripted = (outcomes: readonly ModelOutcome[]) => {
    const queue = [...outcomes];
    const routes: ModelRoutes = {
      call: () => {
        const next = queue.shift();
        return next === undefined
          ? Promise.reject(new Error('no outcome left'))
          : Promise.resolve(next);
      },
      ping: () => Promise.resolve({ routes: [], activeCheckSet: null }),
    };
    return { routes, left: () => queue.length };
  };

  it.each([
    ['a valid position at once', [valid, valid], [true]],
    ['a position citing a bare 10001, then a valid one', [bareCitation, valid], [false, true]],
    ['two invalid positions', [bareCitation, bareCitation, valid], [false, false]],
    [
      'a rate limit, which it does not retry',
      [{ status: 'rate-limited', route: 'groq', retryAfterSeconds: 8 } as const, valid],
      [null],
    ],
  ] as const)(
    "gives a route's position the one retry Flow 9 gives a turn: %s",
    async (_name, outcomes, verdicts) => {
      const { routes, left } = scripted(outcomes);
      const attempts = await positionAttempts(routes, callOf(), () => 0);
      expect(attempts.map(({ verdict }) => verdict?.ok ?? null)).toEqual(verdicts);
      expect(left()).toBe(outcomes.length - verdicts.length);
    },
  );
});
