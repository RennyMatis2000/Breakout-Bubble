import type { Route } from '@forge/api';
import { evidenceLimits } from '../domain';
import type { Logger } from '../log';

/** The product a lens request goes to. */
export type LensProduct = 'jira' | 'confluence';

/** Who a lens request runs as: the app, for seeded persona data, or the present user. */
export type LensActor = 'app' | 'user';

/** One REST request of a lens read, its path built with `route` from `@forge/api`. */
export interface LensCall {
  readonly product: LensProduct;
  readonly as: LensActor;
  readonly method: 'GET' | 'POST';
  readonly route: Route;
  readonly body?: unknown;
}

/** A REST response: its status and its parsed JSON body, or null when it had none or did not parse. */
export interface LensResponse {
  readonly status: number;
  readonly body: unknown;
}

/** The lens's only way to Jira and Confluence; Forge's `requestJira` and `requestConfluence` in the app, recorded responses in tests. */
export type LensRequest = (call: LensCall) => Promise<LensResponse>;

/** A lens read that cannot go on; `code` names why, as in `http-404` or `not-the-present-user`, and never quotes content. */
export class LensError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(`The lens read failed: ${code}.`);
    this.name = 'LensError';
    this.code = code;
  }
}

/** The request port of one entry function call, counting its requests, with the logger. */
export interface Rest {
  readonly send: LensRequest;
  readonly logger: Logger;
}

export const isOk = (response: LensResponse): boolean =>
  response.status >= 200 && response.status < 300;

/** Sends a call and returns its body, throwing a `LensError` on any status but 2xx. */
export const sendOrThrow = async (rest: Rest, call: LensCall): Promise<unknown> => {
  const response = await rest.send(call);
  if (!isOk(response)) throw new LensError(`http-${response.status}`);
  return response.body;
};

export const record = (value: unknown): Readonly<Record<string, unknown>> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

export const field = (value: unknown, key: string): unknown => record(value)?.[key];

export const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

export const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** Splits items into runs of at most `size`, in order. */
export const chunks = <T>(items: readonly T[], size: number): readonly (readonly T[])[] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  );

const workItemKeyPattern = /^[A-Z][A-Z0-9_]{0,63}-[1-9][0-9]{0,17}$/;
const numericIdPattern = /^[1-9][0-9]{0,18}$/;

/** A Jira work item key as Jira writes it, as in `KAN-1`; nothing else is put into JQL or a path. */
export const isWorkItemKey = (value: unknown): value is string =>
  typeof value === 'string' && workItemKeyPattern.test(value);

/** A Jira comment id or Confluence page id: digits only, so it is safe in JQL, CQL and a path. */
export const isNumericId = (value: unknown): value is string =>
  typeof value === 'string' && numericIdPattern.test(value);

const squeeze = (value: string): string =>
  value.replace(/\s+/g, ' ').trim().slice(0, evidenceLimits.cardChars);

const adfBlocks: ReadonlySet<string> = new Set([
  'paragraph',
  'heading',
  'listItem',
  'blockquote',
  'codeBlock',
  'tableCell',
  'tableHeader',
  'hardBreak',
]);

/** The plain text of a Jira rich-text value (Atlassian Document Format, or a plain string), cut to the longest excerpt a view uses. */
export const adfText = (value: unknown): string => {
  if (typeof value === 'string') return squeeze(value);
  const parts: string[] = [];
  const walk = (node: unknown, depth: number): void => {
    if (depth > 64) return;
    const type = text(field(node, 'type'));
    const own = text(field(node, 'text'));
    if (type === 'text' && own !== null) parts.push(own);
    for (const child of list(field(node, 'content'))) walk(child, depth + 1);
    if (type !== null && adfBlocks.has(type)) parts.push(' ');
  };
  walk(value, 0);
  return squeeze(parts.join(''));
};

const entities: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** The plain text of a Confluence storage-format body, cut to the longest excerpt a view uses. */
export const storageText = (value: unknown): string =>
  squeeze(
    (text(value) ?? '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/&(#\d{1,7}|[a-z]{2,6});/g, (whole: string, name: string) => {
        if (name.startsWith('#')) {
          const code = Number(name.slice(1));
          return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
        }
        return entities[name] ?? whole;
      }),
  );
