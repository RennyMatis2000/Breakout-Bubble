import type { LiveRoute, ModelCall } from '../domain';

/** The response fields the routes read; Forge's egress fetch and Node's fetch both return one. */
export interface HttpResponse {
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  text(): Promise<string>;
}

/** The one request the routes send: a JSON POST. */
export interface HttpRequest {
  readonly method: 'POST';
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/** The network as the routes use it, injected so tests run without one. */
export type HttpFetch = (url: string, request: HttpRequest) => Promise<HttpResponse>;

/** The environment the routes read: the API keys, the Cloudflare account and `REPLAY_SET`. */
export type ModelEnv = Readonly<Record<string, string | undefined>>;

/** One live route: an OpenAI-compatible chat completions endpoint, its free model and the environment variables it needs. */
export interface LiveRouteConfig {
  readonly route: LiveRoute;
  /** The endpoint; each `{NAME}` is replaced by the environment variable `NAME`, URL-encoded. */
  readonly url: string;
  readonly model: string;
  /** The environment variable that holds the API key, sent as a bearer token. */
  readonly keyVar: string;
  /** The request field that caps the completion's tokens, reasoning included. */
  readonly maxTokensField: 'max_tokens' | 'max_completion_tokens';
}

/**
 * Cloudflare Workers AI first, then Groq, both on gpt-oss-120b through their OpenAI-compatible chat
 * completions endpoints (https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/,
 * https://console.groq.com/docs/api-reference). Workers AI documents `max_tokens` for this model
 * (https://developers.cloudflare.com/workers-ai/models/gpt-oss-120b/); Groq deprecates it for
 * `max_completion_tokens`.
 */
export const liveRouteConfigs: readonly [LiveRouteConfig, ...LiveRouteConfig[]] = [
  {
    route: 'cloudflare',
    url: 'https://api.cloudflare.com/client/v4/accounts/{CLOUDFLARE_ACCOUNT_ID}/ai/v1/chat/completions',
    model: '@cf/openai/gpt-oss-120b',
    keyVar: 'CLOUDFLARE_API_TOKEN',
    maxTokensField: 'max_tokens',
  },
  {
    route: 'groq',
    url: 'https://api.groq.com/openai/v1/chat/completions',
    model: 'openai/gpt-oss-120b',
    keyVar: 'GROQ_API_KEY',
    maxTokensField: 'max_completion_tokens',
  },
];

/** How long a failure waits before its turn tries again, in seconds, when the provider names no time. */
export const retryDelays = {
  providerError: 60,
  rateLimited: 60,
  missingSecret: 3_600,
} as const;

/** What one live route returned for one request. */
export type RouteResult =
  | {
      readonly kind: 'answered';
      readonly route: LiveRoute;
      readonly output: unknown;
      readonly tokensIn: number;
      readonly tokensOut: number;
      readonly latencyMs: number;
    }
  | { readonly kind: 'quota-spent'; readonly route: LiveRoute; readonly latencyMs: number }
  | {
      readonly kind: 'rate-limited';
      readonly route: LiveRoute;
      readonly retryAfterSeconds: number;
      readonly latencyMs: number;
    }
  | {
      readonly kind: 'provider-error';
      readonly route: LiveRoute;
      readonly code: string;
      readonly retryAfterSeconds: number;
      readonly latencyMs: number | null;
    };

type Fields = Readonly<Record<string, unknown>>;

const fieldsOf = (value: unknown): Fields | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : null;

const firstOf = (value: unknown): unknown => (Array.isArray(value) ? value[0] : undefined);

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

const durationUnits: Readonly<Record<string, number>> = {
  h: 3_600,
  m: 60,
  s: 1,
  ms: 1e-3,
  us: 1e-6,
  µs: 1e-6,
  ns: 1e-9,
};

const durationText = /^(\d+(\.\d+)?(ms|us|µs|ns|h|m|s))+$/;
const durationPart = /(\d+(?:\.\d+)?)(ms|us|µs|ns|h|m|s)/g;

/**
 * Reads a reset time as Groq's headers write it, such as `7.66s`, `2m59.56s` or `450ms`
 * (https://console.groq.com/docs/rate-limits), or a plain number of seconds as `retry-after` does;
 * null when it is neither.
 */
export const parseResetSeconds = (value: string | null): number | null => {
  const text = value?.trim() ?? '';
  if (/^\d+(\.\d+)?$/.test(text)) return Number(text);
  if (!durationText.test(text)) return null;
  const parts = [...text.matchAll(durationPart)];
  if (new Set(parts.map((part) => part[2])).size !== parts.length) return null;
  return parts.reduce(
    (seconds, [, amount = '', unit = '']) => seconds + Number(amount) * (durationUnits[unit] ?? 0),
    0,
  );
};

const wholeSeconds = (seconds: number): number => Math.max(1, Math.ceil(seconds));

const errorOf = (body: unknown): Fields | null => {
  const fields = fieldsOf(body);
  return fieldsOf(firstOf(fields?.['errors'])) ?? fieldsOf(fields?.['error']);
};

const errorCodeOf = (body: unknown): string | null => {
  const code = errorOf(body)?.['code'];
  const text = typeof code === 'number' || typeof code === 'string' ? String(code) : '';
  return /^[\w.-]{1,40}$/.test(text) ? text : null;
};

const errorMessageOf = (body: unknown): string => {
  const message = errorOf(body)?.['message'];
  return typeof message === 'string' ? message : '';
};

// GOTCHA(Workers AI): a spent daily free allocation is HTTP 429 with error code 3036, "You have
// used up your daily free allocation of 10,000 neurons", while 429 with 3040 is only busy capacity
// (https://developers.cloudflare.com/workers-ai/platform/errors/).
const cloudflareQuotaSpent = (body: unknown): boolean =>
  errorCodeOf(body) === '3036' || /daily free allocation/i.test(errorMessageOf(body));

// GOTCHA(Groq): every limit answers 429 and the body's shape for a daily one is undocumented, but
// x-ratelimit-remaining-requests always counts requests per day and only a daily limit asks for a
// wait past a minute (https://console.groq.com/docs/rate-limits); the message names "per day" too.
const groqQuotaSpent = (response: HttpResponse, body: unknown): boolean =>
  response.headers.get('x-ratelimit-remaining-requests')?.trim() === '0' ||
  (parseResetSeconds(response.headers.get('retry-after')) ?? 0) > 60 ||
  /per day/i.test(errorMessageOf(body));

const groqRetrySeconds = (response: HttpResponse): number => {
  const waits = [
    parseResetSeconds(response.headers.get('retry-after')),
    parseResetSeconds(response.headers.get('x-ratelimit-reset-tokens')),
  ].filter((wait): wait is number => wait !== null);
  return waits.length === 0 ? retryDelays.rateLimited : wholeSeconds(Math.max(...waits));
};

const toolArguments = (completion: Fields, toolName: string): unknown => {
  const message = fieldsOf(fieldsOf(firstOf(completion['choices']))?.['message']);
  const calls: unknown = message?.['tool_calls'];
  const call = (Array.isArray(calls) ? (calls as readonly unknown[]) : [])
    .map((item) => fieldsOf(fieldsOf(item)?.['function']))
    .find((fn) => fn?.['name'] === toolName);
  const args = call?.['arguments'];
  if (typeof args !== 'string') return args ?? null;
  const parsed = parseJson(args);
  return parsed === undefined ? args : parsed;
};

const tokenCount = (usage: Fields | null, key: string): number => {
  const value = usage?.[key];
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
};

/** The URL of a route with its environment variables filled in, or the first one it lacks. */
export const urlOf = (
  config: LiveRouteConfig,
  env: ModelEnv,
): { readonly url: string } | { readonly missing: string } => {
  const names = [...config.url.matchAll(/\{([A-Z0-9_]+)\}/g)].map(([, name = '']) => name);
  const missing = names.find((name) => (env[name]?.trim() ?? '') === '');
  if (missing !== undefined) return { missing };
  return {
    url: config.url.replace(/\{([A-Z0-9_]+)\}/g, (_, name: string) =>
      encodeURIComponent(env[name]?.trim() ?? ''),
    ),
  };
};

/** The chat completions body for one call: its prompt and tool, low reasoning effort and its completion cap. */
export const requestBody = (config: LiveRouteConfig, call: ModelCall): string =>
  JSON.stringify({
    model: config.model,
    messages: [
      { role: 'system', content: call.prompt.system },
      { role: 'user', content: call.prompt.user },
    ],
    tools: [
      {
        type: 'function',
        function: {
          name: call.tool.name,
          description: call.tool.description,
          parameters: call.tool.parameters,
        },
      },
    ],
    tool_choice: 'required',
    reasoning_effort: 'low',
    [config.maxTokensField]: call.maxCompletionTokens,
  });

/** The one-token body of a ping. */
export const pingBody = (config: LiveRouteConfig): string =>
  JSON.stringify({
    model: config.model,
    messages: [{ role: 'user', content: 'ping' }],
    reasoning_effort: 'low',
    [config.maxTokensField]: 1,
  });

const missingSecret = (route: LiveRoute, name: string): RouteResult => ({
  kind: 'provider-error',
  route,
  code: `missing-secret:${name}`,
  retryAfterSeconds: retryDelays.missingSecret,
  latencyMs: null,
});

/**
 * Sends one request to one live route and reads the reply. A completion is `answered` with the
 * arguments of the call of `toolName`, unparsed, and the provider's usage counts; the model's
 * reasoning is never read. A completion without that tool call is answered with null, so the
 * domain's parser fails it and the attempt counts. A missing key or account sends nothing.
 */
export const sendToRoute = async (options: {
  readonly config: LiveRouteConfig;
  readonly env: ModelEnv;
  readonly fetch: HttpFetch;
  readonly now: () => number;
  readonly body: string;
  readonly toolName: string | null;
}): Promise<RouteResult> => {
  const { config, env } = options;
  const route = config.route;
  const target = urlOf(config, env);
  if ('missing' in target) return missingSecret(route, target.missing);
  const key = env[config.keyVar]?.trim() ?? '';
  if (key === '') return missingSecret(route, config.keyVar);
  const started = options.now();
  let response: HttpResponse;
  let text: string;
  try {
    response = await options.fetch(target.url, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: options.body,
    });
    text = await response.text();
  } catch {
    return {
      kind: 'provider-error',
      route,
      code: 'fetch-failed',
      retryAfterSeconds: retryDelays.providerError,
      latencyMs: options.now() - started,
    };
  }
  const latencyMs = options.now() - started;
  const body = parseJson(text);
  const completion = fieldsOf(body);
  if (response.status === 200 && Array.isArray(completion?.['choices'])) {
    const usage = fieldsOf(completion['usage']);
    return {
      kind: 'answered',
      route,
      output: options.toolName === null ? null : toolArguments(completion, options.toolName),
      tokensIn: tokenCount(usage, 'prompt_tokens'),
      tokensOut: tokenCount(usage, 'completion_tokens'),
      latencyMs,
    };
  }
  if (response.status === 429) {
    if (route === 'cloudflare' ? cloudflareQuotaSpent(body) : groqQuotaSpent(response, body)) {
      return { kind: 'quota-spent', route, latencyMs };
    }
    if (route === 'groq') {
      return {
        kind: 'rate-limited',
        route,
        retryAfterSeconds: groqRetrySeconds(response),
        latencyMs,
      };
    }
  }
  const providerCode = errorCodeOf(body);
  return {
    kind: 'provider-error',
    route,
    code:
      response.status === 200
        ? 'bad-response'
        : `http-${String(response.status)}${providerCode === null ? '' : `:${providerCode}`}`,
    retryAfterSeconds: wholeSeconds(
      parseResetSeconds(response.headers.get('retry-after')) ?? retryDelays.providerError,
    ),
    latencyMs,
  };
};
