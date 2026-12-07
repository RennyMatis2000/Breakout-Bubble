const workItemKeyPattern = /^[A-Z][A-Z0-9_]+-\d+$/;
const atlassianHostPattern = /^https:\/\/[a-z0-9-]+\.atlassian\.net$/i;
const idMaxChars = 128;

/** Reads one named property from an unknown value without throwing. */
export const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined;

/** Extracts the signed-in caller's Atlassian account ID strictly from Forge's request context. */
export const accountOf = (context: unknown): string => {
  const fromPrincipal = field(field(context, 'principal'), 'accountId');
  if (typeof fromPrincipal === 'string' && fromPrincipal.trim() !== '') {
    return fromPrincipal.trim();
  }
  const direct = field(context, 'accountId');
  if (typeof direct === 'string' && direct.trim() !== '') {
    return direct.trim();
  }
  throw new Error('The action carries no signed-in account.');
};

/** Normalizes and validates a Jira work item key such as `KAN-1`. */
export const normalizeWorkItemKey = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toUpperCase();
  return workItemKeyPattern.test(normalized) ? normalized : null;
};

/** Reads the target Jira work item key from explicit payload input or Jira action context. */
export const workItemOf = (payload: unknown): string | null => {
  const fromInput = normalizeWorkItemKey(field(payload, 'workItemKey'));
  if (fromInput !== null) return fromInput;
  return normalizeWorkItemKey(field(field(field(payload, 'context'), 'jira'), 'issueKey'));
};

/** Normalizes a non-empty identifier without whitespace, such as a breakout or account ID. */
export const identifierOf = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed.length > idMaxChars || /\s/.test(trimmed)) return null;
  return trimmed;
};

const trustedSiteOrigin = (context: unknown): string | null => {
  const raw = field(context, 'siteUrl');
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  try {
    const origin = new URL(raw.trim()).origin;
    return atlassianHostPattern.test(origin) ? origin : null;
  } catch {
    return null;
  }
};

/** Builds the work item's Breakout Bubble panel URL from trusted context or as a relative Jira path. */
export const panelUrlFor = (workItemKey: string, context?: unknown): string => {
  const origin = trustedSiteOrigin(context);
  const path = `/browse/${workItemKey}`;
  return origin === null ? path : `${origin}${path}`;
};
