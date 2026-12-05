import type { LiveRoute, ModelCall } from '../domain';
import { promptBudget } from '../domain';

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

/** What one live route returned for one request; `classifyReply` gives every reply exactly one kind. */
export type RouteResult =
  | {
      /** The model answered, with a completion or with a tool call the provider refused as malformed; either uses up an attempt. */
      readonly kind: 'answered';
      readonly route: LiveRoute;
      /** The arguments of the requested tool's call, unparsed; null when the reply holds no such call or the provider refused the model's call. */
      readonly output: unknown;
      readonly tokensIn: number;
      readonly tokensOut: number;
      /** True when the provider reported no usage for a count, which is then estimated from the bodies sent and received at `promptBudget.charsPerToken`. */
      readonly usageEstimated: boolean;
      /** The code of a refused tool call, as in `http-400:tool_use_failed`; null for a completion. */
      readonly code: string | null;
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
      /** Built from the HTTP status and the provider codes in `knownCodes` only, never from provider text, as in `http-503` or `http-429:3040`. */
      readonly code: string;
      readonly retryAfterSeconds: number;
      readonly latencyMs: number;
    }
  | {
      /** A route whose key or account is not set: nothing was sent, and a call skips it. */
      readonly kind: 'absent';
      readonly route: LiveRoute;
      /** The environment variables it lacks. */
      readonly missing: readonly string[];
    };

/** What arrived from a provider for one request: its status and headers, and its body unless reading it failed. */
export interface ProviderReply {
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  readonly body: string | null;
}

/** The request a reply answers: the body sent, the tool its call must use (null for a ping), and when it was sent and answered, in epoch milliseconds. */
export interface SentRequest {
  readonly body: string;
  readonly toolName: string | null;
  readonly sentAt: number;
  readonly receivedAt: number;
}

/**
 * The provider error codes an error code may carry: every code on Workers AI's errors page
 * (https://developers.cloudflare.com/workers-ai/platform/errors/), and Groq's code for a refused
 * tool call. Any other provider code is dropped, so no provider text reaches a code.
 */
export const knownCodes: { readonly [R in LiveRoute]: ReadonlySet<string> } = {
  cloudflare: new Set([
    '3003',
    '3006',
    '3007',
    '3008',
    '3023',
    '3036',
    '3039',
    '3040',
    '3041',
    '3042',
    '5004',
    '5005',
    '5007',
    '5016',
    '5018',
    '5019',
    '5028',
    '5035',
  ]),
  groq: new Set(['tool_use_failed']),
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
 * Reads a reset time as Groq's `x-ratelimit-reset-tokens` and `x-ratelimit-reset-requests` write it,
 * a Go duration such as `7.66s`, `2m59.56s` or `450ms` (https://console.groq.com/docs/rate-limits),
 * or a plain number of seconds; null when it is neither.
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

const httpDate = /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/**
 * Reads a `retry-after` header as seconds from `now`, in epoch milliseconds: a number of seconds or
 * an HTTP-date (https://www.rfc-editor.org/rfc/rfc9110#field.retry-after), a date already past
 * being 0; null when it is neither.
 */
export const parseRetryAfter = (value: string | null, now: number): number | null => {
  const text = value?.trim() ?? '';
  if (/^\d+(\.\d+)?$/.test(text)) return Number(text);
  const at = httpDate.test(text) ? Date.parse(text) : Number.NaN;
  return Number.isNaN(at) ? null : Math.max(0, (at - now) / 1_000);
};

const wholeSeconds = (seconds: number): number => Math.max(1, Math.ceil(seconds));

const errorOf = (body: unknown): Fields | null => {
  const fields = fieldsOf(body);
  return fieldsOf(firstOf(fields?.['errors'])) ?? fieldsOf(fields?.['error']);
};

const knownCodeOf = (route: LiveRoute, error: Fields | null): string | null => {
  const code = error?.['code'];
  const text = typeof code === 'number' || typeof code === 'string' ? String(code) : '';
  return knownCodes[route].has(text) ? text : null;
};

const errorCode = (status: number, known: string | null): string =>
  `http-${String(status)}${known === null ? '' : `:${known}`}`;

const messageOf = (error: Fields | null): string => {
  const message = error?.['message'];
  return typeof message === 'string' ? message : '';
};

// GOTCHA(Workers AI): a spent daily free allocation is HTTP 429 with error code 3036, "You have
// used up your daily free allocation of 10,000 neurons", while 429 with 3040 is only busy capacity
// (https://developers.cloudflare.com/workers-ai/platform/errors/).
const cloudflareDaySpent = (error: Fields | null): boolean =>
  knownCodeOf('cloudflare', error) === '3036' || /daily free allocation/i.test(messageOf(error));

// GOTCHA(Groq): every limit answers 429. x-ratelimit-remaining-requests always counts requests per
// day and x-ratelimit-reset-tokens always times tokens per minute
// (https://console.groq.com/docs/rate-limits), and the message names the limit it hit, as "tokens
// per minute (TPM)" or "tokens per day (TPD)": only a per-day limit spends the day's quota.
const groqDaySpent = (reply: ProviderReply, error: Fields | null): boolean =>
  reply.headers.get('x-ratelimit-remaining-requests')?.trim() === '0' ||
  /\bper day\b|\b(TPD|RPD)\b/i.test(messageOf(error));

// GOTCHA(Groq): Groq checks the tool call the model generates and refuses a malformed one, or none
// under tool_choice "required", with HTTP 400 and the attempt in failed_generation
// (https://console.groq.com/docs/tool-use/local-tool-calling), sent with code tool_use_failed.
const refusedToolCall = (reply: ProviderReply, error: Fields | null): boolean =>
  reply.status === 400 &&
  error !== null &&
  (error['code'] === 'tool_use_failed' || Object.hasOwn(error, 'failed_generation'));

const toolArguments = (message: Fields, toolName: string): unknown => {
  const calls: unknown = message['tool_calls'];
  const call = (Array.isArray(calls) ? (calls as readonly unknown[]) : [])
    .map((item) => fieldsOf(fieldsOf(item)?.['function']))
    .find((fn) => fn?.['name'] === toolName);
  const args = call?.['arguments'];
  if (typeof args !== 'string') return args ?? null;
  const parsed = parseJson(args);
  return parsed === undefined ? args : parsed;
};

const tokenCount = (usage: Fields | null, key: string): number | null => {
  const value = usage?.[key];
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
};

const estimatedTokens = (text: string): number =>
  Math.ceil(text.length / promptBudget.charsPerToken);

/**
 * Classifies one provider reply by what the provider reported, into exactly one kind:
 * - `answered`: HTTP 200 whose first choice holds a message, with the requested tool's arguments
 *   or null without that call; or HTTP 400 refusing the model's own tool call (Groq's
 *   `tool_use_failed`), with null. Both use up an attempt. A count the reply's `usage` lacks is
 *   estimated from the request and reply bodies.
 * - `quota-spent`: a 429 naming a per-day limit: Cloudflare's 3036, or Groq's tokens or requests
 *   per day or `x-ratelimit-remaining-requests` 0.
 * - `rate-limited`: any other Groq 429, after the later of `retry-after` and
 *   `x-ratelimit-reset-tokens`, whatever the length.
 * - `provider-error`: anything else, an HTTP 200 without a message included, after `retry-after`
 *   (seconds or an HTTP-date) or `retryDelays.providerError`.
 * A reply whose body could not be read is classified by its status and headers alone.
 */
export const classifyReply = (
  route: LiveRoute,
  reply: ProviderReply,
  request: SentRequest,
): RouteResult => {
  const latencyMs = request.receivedAt - request.sentAt;
  const body = reply.body === null ? undefined : parseJson(reply.body);
  const error = errorOf(body);
  const providerWait = parseRetryAfter(reply.headers.get('retry-after'), request.receivedAt);
  const answered = (output: unknown, code: string | null): RouteResult => {
    const usage = fieldsOf(fieldsOf(body)?.['usage']);
    const tokensIn = tokenCount(usage, 'prompt_tokens');
    const tokensOut = tokenCount(usage, 'completion_tokens');
    return {
      kind: 'answered',
      route,
      output,
      tokensIn: tokensIn ?? estimatedTokens(request.body),
      tokensOut: tokensOut ?? estimatedTokens(reply.body ?? ''),
      usageEstimated: tokensIn === null || tokensOut === null,
      code,
      latencyMs,
    };
  };
  const providerError = (code: string): RouteResult => ({
    kind: 'provider-error',
    route,
    code,
    retryAfterSeconds: wholeSeconds(providerWait ?? retryDelays.providerError),
    latencyMs,
  });

  if (reply.status === 200) {
    const choice = fieldsOf(firstOf(fieldsOf(body)?.['choices']));
    const message = error === null ? fieldsOf(choice?.['message']) : null;
    if (message === null) {
      return providerError(errorCode(200, knownCodeOf(route, error) ?? 'no-completion'));
    }
    return answered(
      request.toolName === null ? null : toolArguments(message, request.toolName),
      null,
    );
  }
  if (request.toolName !== null && refusedToolCall(reply, error)) {
    return answered(null, errorCode(400, 'tool_use_failed'));
  }
  if (reply.status === 429 && route === 'cloudflare' && cloudflareDaySpent(error)) {
    return { kind: 'quota-spent', route, latencyMs };
  }
  if (reply.status === 429 && route === 'groq') {
    if (groqDaySpent(reply, error)) return { kind: 'quota-spent', route, latencyMs };
    const waits = [
      providerWait,
      parseResetSeconds(reply.headers.get('x-ratelimit-reset-tokens')),
    ].filter((wait): wait is number => wait !== null);
    return {
      kind: 'rate-limited',
      route,
      retryAfterSeconds:
        waits.length === 0 ? retryDelays.rateLimited : wholeSeconds(Math.max(...waits)),
      latencyMs,
    };
  }
  return providerError(errorCode(reply.status, knownCodeOf(route, error)));
};

/** The environment variables a route needs and lacks: those its URL names, then its key's. */
export const missingSecrets = (config: LiveRouteConfig, env: ModelEnv): readonly string[] =>
  [
    ...[...config.url.matchAll(/\{([A-Z0-9_]+)\}/g)].map(([, name = '']) => name),
    config.keyVar,
  ].filter((name) => (env[name]?.trim() ?? '') === '');

const urlOf = (config: LiveRouteConfig, env: ModelEnv): string =>
  config.url.replace(/\{([A-Z0-9_]+)\}/g, (_, name: string) =>
    encodeURIComponent(env[name]?.trim() ?? ''),
  );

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

/**
 * Sends one request to one live route and classifies the reply with `classifyReply`; the model's
 * reasoning is never read. A route without its key or account is `absent` and sent nothing. A
 * request that never got a reply is a `provider-error` coded `fetch-failed`.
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
  const missing = missingSecrets(config, env);
  if (missing.length > 0) return { kind: 'absent', route, missing };
  const sentAt = options.now();
  let response: HttpResponse;
  try {
    response = await options.fetch(urlOf(config, env), {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env[config.keyVar]?.trim() ?? ''}`,
        'content-type': 'application/json',
      },
      body: options.body,
    });
  } catch {
    return {
      kind: 'provider-error',
      route,
      code: 'fetch-failed',
      retryAfterSeconds: retryDelays.providerError,
      latencyMs: options.now() - sentAt,
    };
  }
  let text: string | null;
  try {
    text = await response.text();
  } catch {
    text = null;
  }
  return classifyReply(
    route,
    { status: response.status, headers: response.headers, body: text },
    { body: options.body, toolName: options.toolName, sentAt, receivedAt: options.now() },
  );
};
