/** Log severity. */
export type LogLevel = 'info' | 'warn' | 'error';

/** The only fields a log line may carry: ids, codes and counts, never evidence text or prompts. */
export interface LogFields {
  readonly collabId?: string;
  readonly turnId?: string;
  readonly workItemKey?: string;
  readonly phase?: string;
  readonly version?: number;
  readonly seat?: string;
  readonly kind?: string;
  readonly status?: string;
  readonly route?: string;
  readonly attempts?: number;
  readonly tokensIn?: number;
  readonly tokensOut?: number;
  readonly errorCode?: string;
  readonly durationMs?: number;
  readonly count?: number;
  readonly objectIds?: readonly string[];
}

/** The app logger. */
export interface Logger {
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
}

/** Where finished log lines go. */
export type LogSink = (level: LogLevel, line: string) => void;

const fieldKeys: ReadonlySet<string> = new Set<keyof LogFields>([
  'collabId',
  'turnId',
  'workItemKey',
  'phase',
  'version',
  'seat',
  'kind',
  'status',
  'route',
  'attempts',
  'tokensIn',
  'tokensOut',
  'errorCode',
  'durationMs',
  'count',
  'objectIds',
]);

const eventName = /^[a-z][a-z0-9.-]{0,63}$/;
const token = /^[\w:.@/-]{1,128}$/;
const dropped = '[dropped]';

const cleanValue = (value: unknown): string | number | boolean | readonly string[] | undefined => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return token.test(value) ? value : dropped;
  if (Array.isArray(value)) {
    return value
      .slice(0, 50)
      .map((item) => (typeof item === 'string' && token.test(item) ? item : dropped));
  }
  return undefined;
};

/** Keeps only allowed fields whose values look like ids, codes or counts; anything else is dropped. */
export const redact = (fields: LogFields | undefined): Record<string, unknown> => {
  const kept: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields ?? {})) {
    if (!fieldKeys.has(key)) continue;
    const clean = cleanValue(value);
    if (clean !== undefined) kept[key] = clean;
  }
  return kept;
};

const consoleSink: LogSink = (level, line) => {
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
};

/** A logger writing one JSON line per event; tests pass their own sink. */
export const createLogger = (sink: LogSink = consoleSink): Logger => {
  const write = (level: LogLevel, event: string, fields?: LogFields): void => {
    const name = eventName.test(event) ? event : 'invalid-event-name';
    sink(level, JSON.stringify({ level, event: name, ...redact(fields) }));
  };
  return {
    info: (event, fields) => write('info', event, fields),
    warn: (event, fields) => write('warn', event, fields),
    error: (event, fields) => write('error', event, fields),
  };
};
