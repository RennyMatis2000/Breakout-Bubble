import api from '@forge/api';
import type { Route } from '@forge/api';

/** The Atlassian product a seeder REST call reaches. */
export type SeedProduct = 'jira' | 'confluence';

/** Whether a seeder call runs as the app or as the signed-in caller. */
export type SeedActor = 'app' | 'user';

/** One REST request made by site setup, built with `route` from `@forge/api`. */
export interface SeedCall {
  readonly product: SeedProduct;
  readonly as: SeedActor;
  readonly method: 'GET' | 'POST' | 'PUT';
  readonly route: Route;
  readonly body?: unknown;
}

/** A parsed REST response returned to the seeder. */
export interface SeedResponse {
  readonly status: number;
  readonly body: unknown;
}

/** The REST port site setup calls: Forge's product clients at runtime, a fake in tests. */
export type SeedRequest = (call: SeedCall) => Promise<SeedResponse>;

/** An error raised when a required Jira or Confluence setup step fails; `code` names the failure without quoting content. */
export class SeedError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(`Site setup failed: ${code}.`);
    this.name = 'SeedError';
    this.code = code;
  }
}

const parseBody = (raw: string): unknown => {
  if (raw === '') return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
};

/** The Forge runtime REST adapter for site setup. */
export const forgeSeedRequest: SeedRequest = async ({ product, as, method, route, body }) => {
  const client = as === 'app' ? api.asApp() : api.asUser();
  const init = {
    method,
    headers: {
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
  const response =
    product === 'jira'
      ? await client.requestJira(route, init)
      : await client.requestConfluence(route, init);
  return { status: response.status, body: parseBody(await response.text()) };
};

/** Whether an HTTP status indicates success. */
export const isOk = (status: number): boolean => status >= 200 && status < 300;

/** Sends a required REST call and returns its body, throwing `SeedError` on non-2xx. */
export const sendOk = async (
  request: SeedRequest,
  call: SeedCall,
  label: string,
): Promise<unknown> => {
  const response = await request(call);
  if (!isOk(response.status)) throw new SeedError(`${label}-http-${String(response.status)}`);
  return response.body;
};

/** Returns a plain object record or null. */
export const asRecord = (value: unknown): Readonly<Record<string, unknown>> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/** Reads one property from an unknown value. */
export const field = (value: unknown, key: string): unknown => asRecord(value)?.[key];

/** Returns a string value or null. */
export const asText = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** Returns a readonly array or an empty array. */
export const asList = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** Splits a list into fixed-size chunks. */
export const chunks = <T>(items: readonly T[], size: number): readonly (readonly T[])[] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  );

/** Encodes plain text as a Jira Atlassian Document Format v1 document. */
export const adfDocument = (body: string): unknown => {
  const paragraphs = body
    .split(/\r?\n\r?\n/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
  const lines = paragraphs.length > 0 ? paragraphs : [' '];
  return {
    type: 'doc',
    version: 1,
    content: lines.map((line) => ({
      type: 'paragraph',
      content: [{ type: 'text', text: line }],
    })),
  };
};

const escapeXml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** Encodes plain text as Confluence storage-format paragraphs with XML escaping. */
export const storageHtml = (body: string): string => {
  const paragraphs = body
    .split(/\r?\n\r?\n/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
  return paragraphs.map((part) => `<p>${escapeXml(part)}</p>`).join('');
};

/** Encodes a double-quoted JQL or CQL string literal. */
export const quotedLiteral = (value: string): string =>
  `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
