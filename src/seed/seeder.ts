import { route } from '@forge/api';
import { cardLabel, demoSpaceKeys, seedTagAliases, seedTagKey } from '../domain';
import type {
  ConnectivityView,
  IsoTime,
  PersonaId,
  Scenario,
  ScenarioId,
  ScenarioSetupView,
  SeedObject,
  SeedTag,
} from '../domain';
import type { Logger } from '../log';
import type { SeedRequest, SeedResponse } from './rest';
import {
  adfDocument,
  asList,
  asText,
  chunks,
  field,
  isOk,
  quotedLiteral,
  SeedError,
  sendOk,
  storageHtml,
} from './rest';

/** The result of checking whether Confluence is reachable on the site. */
export interface ConfluenceProbe {
  readonly status: ConnectivityView['confluence'];
  readonly spaceId: string | null;
  readonly baseUrl: string | null;
}

/** A remembered Jira issue created or discovered for one seed key. */
export interface SeededIssueRef {
  readonly id: string | null;
  readonly key: string;
}

/** A remembered Jira comment created or discovered for one seed key. */
export interface SeededCommentRef {
  readonly id: string;
  readonly parentKey: string;
}

/**
 * Per-installation serialization and remembered object-ID port for `seedDemo`.
 * Track B supplies an in-process registry keyed by installation; Track A can inject a Forge SQL-backed
 * implementation through `src/index.ts` for cross-container locking and cold-start persistence.
 */
export interface SeedRegistry {
  readonly runExclusive: <T>(operation: () => Promise<T>) => Promise<T>;
  readonly getIssue: (seedKey: string) => Promise<SeededIssueRef | null>;
  readonly setIssue: (seedKey: string, ref: SeededIssueRef) => Promise<void>;
  readonly deleteIssue: (seedKey: string) => Promise<void>;
  readonly getComment: (seedKey: string) => Promise<SeededCommentRef | null>;
  readonly setComment: (seedKey: string, ref: SeededCommentRef) => Promise<void>;
  readonly deleteComment: (seedKey: string) => Promise<void>;
  readonly getPage: (seedKey: string) => Promise<string | null>;
  readonly setPage: (seedKey: string, pageId: string) => Promise<void>;
  readonly deletePage: (seedKey: string) => Promise<void>;
}

/** Inputs to `seedDemo`. */
export interface SeedDemoInput {
  readonly request: SeedRequest;
  readonly scenarios: readonly Scenario[];
  readonly logger: Logger;
  readonly now: IsoTime;
  readonly preferredProjectKey?: string;
  readonly siteUrl?: string;
  readonly installationId?: string;
  readonly registry?: SeedRegistry;
}

/** What one `seedDemo` run produced across all scenarios. */
export interface SeedDemoResult {
  readonly ranAt: IsoTime;
  readonly confluence: ConnectivityView['confluence'];
  readonly scenarios: readonly ScenarioSetupView[];
}

interface ExistingIssue {
  readonly id: string | null;
  readonly key: string;
  readonly summary: string | null;
  readonly seedTag: SeedTag | null;
  readonly linkedKeys: Set<string>;
  readonly commentIds: readonly string[];
  readonly commentTotal: number;
}

interface ExistingComment {
  readonly id: string;
  readonly parentKey: string;
  readonly seedTag: SeedTag;
}

interface ExistingPage {
  readonly id: string;
  readonly title: string | null;
  readonly authorId: string | null;
  readonly bodyValue: string | null;
  readonly webui: string | null;
  readonly baseUrl: string | null;
  readonly seedTag: SeedTag | null;
}

interface ExistingRemoteLink {
  readonly globalId: string | null;
  readonly url: string | null;
  readonly title: string | null;
}

interface RemoteLinkSnapshot {
  readonly externalPageIds: Set<string>;
  readonly appLinksByGlobalId: Map<string, ExistingRemoteLink>;
}

interface JiraTarget {
  readonly projectKey: string;
  readonly siteBaseUrl: string | null;
  readonly issueTypes: readonly { readonly name: string; readonly subtask: boolean }[];
  readonly linkTypeName: string | null;
}

interface ScenarioSeedOutcome {
  readonly view: ScenarioSetupView;
  readonly confluenceFailed: boolean;
}

const absentStatuses: ReadonlySet<number> = new Set([401, 403, 404]);
const bareHosts: ReadonlySet<string> = new Set(['atlassian.net', 'www.atlassian.net']);
const maxSearchPages = 5;
const maxCommentPages = 50;
const maxLabelPages = 50;
const maxReconcileIssues = 50;
const pageSize = 100;
const numericIdPattern = /^[1-9][0-9]{0,18}$/;
const pageIdPattern = /(?:pageId=|\/pages\/)([1-9][0-9]{0,18})(?:\D|$)/;
const commentSelfIssuePattern = /\/rest\/api\/[23]\/issue\/([1-9][0-9]{0,18})\/comment\//;
const appRemoteLinkPrefix = 'breakoutbubble:seed:';
const defaultSpaceKey = demoSpaceKeys[0];
const defaultSpaceName = 'Breakout Bubble';
const preferredProject = 'KAN';
const preferredLinkType = 'Relates';

const registriesByInstallation = new Map<string, SeedRegistry>();
const registriesByRequest = new WeakMap<SeedRequest, SeedRegistry>();

/** Creates an isolated in-memory `SeedRegistry` that serializes overlapping runs and caches object IDs. */
export const createMemorySeedRegistry = (): SeedRegistry => {
  const issues = new Map<string, SeededIssueRef>();
  const comments = new Map<string, SeededCommentRef>();
  const pages = new Map<string, string>();
  let tail: Promise<void> = Promise.resolve();

  const runExclusive = async <T>(operation: () => Promise<T>): Promise<T> => {
    const previous = tail;
    let release: (() => void) | undefined;
    tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await operation();
    } finally {
      release?.();
    }
  };

  return {
    runExclusive,
    getIssue: (seedKey) => Promise.resolve(issues.get(seedKey) ?? null),
    setIssue: (seedKey, ref) => {
      issues.set(seedKey, ref);
      return Promise.resolve();
    },
    deleteIssue: (seedKey) => {
      issues.delete(seedKey);
      return Promise.resolve();
    },
    getComment: (seedKey) => Promise.resolve(comments.get(seedKey) ?? null),
    setComment: (seedKey, ref) => {
      comments.set(seedKey, ref);
      return Promise.resolve();
    },
    deleteComment: (seedKey) => {
      comments.delete(seedKey);
      return Promise.resolve();
    },
    getPage: (seedKey) => Promise.resolve(pages.get(seedKey) ?? null),
    setPage: (seedKey, pageId) => {
      pages.set(seedKey, pageId);
      return Promise.resolve();
    },
    deletePage: (seedKey) => {
      pages.delete(seedKey);
      return Promise.resolve();
    },
  };
};

const registryFor = (input: SeedDemoInput): SeedRegistry => {
  if (input.registry !== undefined) return input.registry;
  const installId = input.installationId?.trim() ?? '';
  if (installId !== '') {
    const existing = registriesByInstallation.get(installId);
    if (existing !== undefined) return existing;
    const created = createMemorySeedRegistry();
    registriesByInstallation.set(installId, created);
    return created;
  }
  const existing = registriesByRequest.get(input.request);
  if (existing !== undefined) return existing;
  const created = createMemorySeedRegistry();
  registriesByRequest.set(input.request, created);
  return created;
};

const isNumericId = (value: string | null): value is string =>
  value !== null && numericIdPattern.test(value);

const errorCodeOf = (cause: unknown): string =>
  cause instanceof SeedError ? cause.code : 'unexpected-error';

const isConfluenceError = (cause: unknown): boolean =>
  cause instanceof SeedError && cause.code.startsWith('confluence-');

const parseTag = (value: unknown): SeedTag | null => {
  const scenarioId = asText(field(value, 'scenarioId'));
  const seedKey = asText(field(value, 'seedKey'));
  const personaRaw = field(value, 'persona');
  const readersRaw = field(value, 'readers');
  if (
    scenarioId !== 'settings-sync' &&
    scenarioId !== 'api-v1-retirement' &&
    scenarioId !== 'release-go-no-go'
  ) {
    return null;
  }
  if (seedKey === null || seedKey.trim() === '') return null;
  if (personaRaw !== null && personaRaw !== 'alex' && personaRaw !== 'sam') return null;
  if (!Array.isArray(readersRaw)) return null;
  const entries: readonly unknown[] = readersRaw;
  const readers: PersonaId[] = [];
  for (const entry of entries) {
    if (entry !== 'alex' && entry !== 'sam') return null;
    if (!readers.includes(entry)) readers.push(entry);
  }
  return { scenarioId, seedKey, persona: personaRaw, readers };
};

const tagsMatch = (left: SeedTag | null, right: SeedTag): boolean => {
  if (
    left === null ||
    left.scenarioId !== right.scenarioId ||
    left.seedKey !== right.seedKey ||
    left.persona !== right.persona
  ) {
    return false;
  }
  const leftSet = new Set(left.readers);
  const rightSet = new Set(right.readers);
  return leftSet.size === rightSet.size && [...leftSet].every((reader) => rightSet.has(reader));
};

const isTrustedHttpUrl = (value: string): URL | null => {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host === '' || bareHosts.has(host)) return null;
    return parsed;
  } catch {
    return null;
  }
};

const normalizeBaseUrl = (value: string | null): string | null => {
  if (value === null) return null;
  const parsed = isTrustedHttpUrl(value.trim());
  if (parsed === null) return null;
  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
};

const wikiBaseFromSiteUrl = (value: string | null | undefined): string | null => {
  if (value === undefined || value === null) return null;
  const parsed = isTrustedHttpUrl(value.trim());
  if (parsed === null) return null;
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (cleanPath === '' || cleanPath === '/') return `${parsed.origin}/wiki`;
  return cleanPath.endsWith('/wiki') ? `${parsed.origin}${cleanPath}` : `${parsed.origin}/wiki`;
};

const pageUrlOf = (pageId: string, baseUrl: string | null, webui: string | null): string | null => {
  if (webui !== null) {
    const absoluteWebui = isTrustedHttpUrl(webui.trim());
    if (absoluteWebui !== null) return absoluteWebui.toString();
  }
  const cleanBase = normalizeBaseUrl(baseUrl);
  if (cleanBase === null) return null;
  if (webui !== null && webui.startsWith('/')) {
    const relative =
      cleanBase.endsWith('/wiki') && webui.startsWith('/wiki/')
        ? webui.slice('/wiki'.length)
        : webui;
    return `${cleanBase}${relative}`;
  }
  return `${cleanBase}/pages/${pageId}`;
};

const normalizeStorageHtml = (html: string): string =>
  html
    .trim()
    .replace(/>\s+</g, '><')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\r\n/g, '\n');

interface SpaceEntry {
  readonly id: string;
  readonly key: string;
  readonly type: string;
  readonly status: string;
}

const usableSpacesOf = (results: readonly unknown[]): readonly SpaceEntry[] =>
  results.flatMap((entry) => {
    const id = asText(field(entry, 'id'));
    if (id === null || id === '') return [];
    const space = {
      id,
      key: asText(field(entry, 'key')) ?? '',
      type: asText(field(entry, 'type')) ?? '',
      status: asText(field(entry, 'status')) ?? '',
    };
    const current = space.status === '' || space.status === 'current';
    return space.type !== 'personal' && current ? [space] : [];
  });

const pickDemoSpace = (results: readonly unknown[]): string | null => {
  const usable = usableSpacesOf(results);
  for (const key of demoSpaceKeys) {
    const match = usable.find((space) => space.key.toUpperCase() === key);
    if (match !== undefined) return match.id;
  }
  return null;
};

/** Checks whether the signed-in caller holds Jira `ADMINISTER` permission. */
export const checkCanSetUp = async (request: SeedRequest, logger: Logger): Promise<boolean> => {
  const query = new URLSearchParams({ permissions: 'ADMINISTER' });
  try {
    const response = await request({
      product: 'jira',
      as: 'user',
      method: 'GET',
      route: route`/rest/api/3/mypermissions?${query}`,
    });
    if (!isOk(response.status)) {
      logger.warn('seed.admin-check-failed', { errorCode: `http-${String(response.status)}` });
      return false;
    }
    return (
      field(field(field(response.body, 'permissions'), 'ADMINISTER'), 'havePermission') === true
    );
  } catch {
    logger.warn('seed.admin-check-rejected', {});
    return false;
  }
};

const nextCursorOf = (body: unknown): string | null => {
  const next = asText(field(field(body, '_links'), 'next'));
  const nextQuery = next?.split('?')[1];
  return nextQuery === undefined ? null : new URLSearchParams(nextQuery).get('cursor');
};

/** Checks whether Confluence is reachable on the site and finds the demo space by its key (`demoSpaceKeys`), whatever the space's type; `spaceId` is null when the site has none yet. */
export const checkConfluence = async (
  request: SeedRequest,
  logger: Logger,
): Promise<ConfluenceProbe> => {
  const query = new URLSearchParams({
    keys: demoSpaceKeys.join(','),
    status: 'current',
    limit: String(demoSpaceKeys.length),
  });
  let response: SeedResponse;
  try {
    response = await request({
      product: 'confluence',
      as: 'app',
      method: 'GET',
      route: route`/wiki/api/v2/spaces?${query}`,
    });
  } catch {
    logger.warn('seed.confluence-absent', { errorCode: 'request-rejected' });
    return { status: 'not-installed', spaceId: null, baseUrl: null };
  }
  if (!isOk(response.status)) {
    const status = absentStatuses.has(response.status) ? 'not-installed' : 'error';
    logger.warn('seed.confluence-unavailable', {
      status,
      errorCode: `http-${String(response.status)}`,
    });
    return { status, spaceId: null, baseUrl: null };
  }
  return {
    status: 'connected',
    spaceId: pickDemoSpace(asList(field(response.body, 'results'))),
    baseUrl: normalizeBaseUrl(asText(field(field(response.body, '_links'), 'base'))),
  };
};

const firstSharedSpace = async (request: SeedRequest): Promise<string | null> => {
  let cursor: string | null = null;
  for (let page = 0; page < maxSearchPages; page += 1) {
    const query = new URLSearchParams({
      type: 'global',
      status: 'current',
      limit: String(pageSize),
      ...(cursor === null ? {} : { cursor }),
    });
    const response = await request({
      product: 'confluence',
      as: 'app',
      method: 'GET',
      route: route`/wiki/api/v2/spaces?${query}`,
    });
    if (!isOk(response.status)) return null;
    const first = usableSpacesOf(asList(field(response.body, 'results')))[0];
    if (first !== undefined) return first.id;
    cursor = nextCursorOf(response.body);
    if (cursor === null) return null;
  }
  return null;
};

const ensureConfluenceSpace = async (
  request: SeedRequest,
  logger: Logger,
): Promise<ConfluenceProbe> => {
  const probe = await checkConfluence(request, logger);
  if (probe.status !== 'connected' || probe.spaceId !== null) return probe;
  let errorCode: string;
  let refused = false;
  try {
    const response = await request({
      product: 'confluence',
      as: 'app',
      method: 'POST',
      route: route`/wiki/api/v2/spaces`,
      body: { key: defaultSpaceKey, name: defaultSpaceName },
    });
    if (isOk(response.status)) {
      const spaceId = asText(field(response.body, 'id'));
      const baseUrl =
        normalizeBaseUrl(asText(field(field(response.body, '_links'), 'base'))) ?? probe.baseUrl;
      return spaceId === null
        ? { status: 'error', spaceId: null, baseUrl }
        : { status: 'connected', spaceId, baseUrl };
    }
    errorCode = `http-${String(response.status)}`;
    refused =
      response.status >= 400 && response.status < 500 && ![408, 429].includes(response.status);
  } catch {
    errorCode = 'request-rejected';
  }
  const fallback = refused ? await firstSharedSpace(request).catch(() => null) : null;
  if (fallback !== null) {
    logger.warn('seed.confluence-space-fallback', { errorCode });
    return { status: 'connected', spaceId: fallback, baseUrl: probe.baseUrl };
  }
  logger.warn('seed.confluence-space-create-failed', { errorCode });
  return { status: 'error', spaceId: null, baseUrl: probe.baseUrl };
};

const listLiveProjects = async (request: SeedRequest): Promise<readonly string[]> => {
  const keys: string[] = [];
  let startAt = 0;
  for (let page = 0; page < maxSearchPages; page += 1) {
    const projectQuery = new URLSearchParams({
      status: 'live',
      maxResults: '50',
      ...(startAt === 0 ? {} : { startAt: String(startAt) }),
    });
    const body = await sendOk(
      request,
      {
        product: 'jira',
        as: 'app',
        method: 'GET',
        route: route`/rest/api/3/project/search?${projectQuery}`,
      },
      'jira-projects',
    );
    const values = asList(field(body, 'values'));
    for (const entry of values) {
      const key = asText(field(entry, 'key'));
      const archived = field(entry, 'archived') === true;
      if (key !== null && key !== '' && !archived && !keys.includes(key)) keys.push(key);
    }
    if (
      field(body, 'isLast') === true ||
      asText(field(body, 'nextPage')) === null ||
      values.length === 0
    ) {
      break;
    }
    startAt += values.length;
  }
  return keys;
};

const resolveJiraTarget = async (
  request: SeedRequest,
  preferredKey: string,
  requiresIssueLink: boolean,
  explicitSiteUrl: string | undefined,
): Promise<JiraTarget> => {
  const [projects, linkTypesBody] = await Promise.all([
    listLiveProjects(request),
    sendOk(
      request,
      {
        product: 'jira',
        as: 'app',
        method: 'GET',
        route: route`/rest/api/3/issueLinkType`,
      },
      'jira-link-types',
    ),
  ]);
  const projectKey =
    projects.find((key) => key.toUpperCase() === preferredKey.toUpperCase()) ?? projects[0];
  if (projectKey === undefined) throw new SeedError('no-jira-project');

  const linkTypes = asList(field(linkTypesBody, 'issueLinkTypes'))
    .map((entry) => asText(field(entry, 'name')))
    .filter((name): name is string => name !== null && name !== '');
  const linkTypeName =
    linkTypes.find((name) => name.toLowerCase() === preferredLinkType.toLowerCase()) ??
    linkTypes[0] ??
    null;
  if (requiresIssueLink && linkTypeName === null) {
    throw new SeedError('no-jira-issue-link-type');
  }

  const projectBody = await sendOk(
    request,
    {
      product: 'jira',
      as: 'app',
      method: 'GET',
      route: route`/rest/api/3/project/${projectKey}`,
    },
    'jira-project',
  );
  const issueTypes = asList(field(projectBody, 'issueTypes')).flatMap((entry) => {
    const name = asText(field(entry, 'name'));
    return name === null || name === ''
      ? []
      : [{ name, subtask: field(entry, 'subtask') === true }];
  });
  const siteBaseUrl =
    wikiBaseFromSiteUrl(explicitSiteUrl) ?? wikiBaseFromSiteUrl(asText(field(projectBody, 'self')));

  return { projectKey, siteBaseUrl, issueTypes, linkTypeName };
};

const pickIssueType = (target: JiraTarget, desired: string): string => {
  const nonSubtasks = target.issueTypes.filter((entry) => !entry.subtask);
  const pool = nonSubtasks.length > 0 ? nonSubtasks : target.issueTypes;
  const exact = pool.find((entry) => entry.name.toLowerCase() === desired.toLowerCase());
  if (exact !== undefined) return exact.name;
  const task = pool.find((entry) => entry.name.toLowerCase() === 'task');
  return task?.name ?? pool[0]?.name ?? desired;
};

const linkedKeysOf = (fields: unknown, ownKey: string): Set<string> => {
  const keys = new Set<string>();
  for (const link of asList(field(fields, 'issuelinks'))) {
    const inward = asText(field(field(link, 'inwardIssue'), 'key'));
    const outward = asText(field(field(link, 'outwardIssue'), 'key'));
    if (inward !== null && inward !== ownKey) keys.add(inward);
    if (outward !== null && outward !== ownKey) keys.add(outward);
  }
  return keys;
};

const parseExistingIssue = (issue: unknown): ExistingIssue | null => {
  const key = asText(field(issue, 'key'));
  if (key === null || key === '') return null;
  const rawId = asText(field(issue, 'id'));
  const id = isNumericId(rawId) ? rawId : null;
  const fields = field(issue, 'fields');
  const commentField = field(fields, 'comment');
  const commentIds = asList(field(commentField, 'comments'))
    .map((comment) => asText(field(comment, 'id')))
    .filter(isNumericId);
  const totalRaw = field(commentField, 'total');
  const commentTotal =
    typeof totalRaw === 'number' && totalRaw > commentIds.length ? totalRaw : commentIds.length;
  return {
    id,
    key,
    summary: asText(field(fields, 'summary')),
    seedTag: parseTag(field(field(issue, 'properties'), seedTagKey)),
    linkedKeys: linkedKeysOf(fields, key),
    commentIds,
    commentTotal,
  };
};

const searchScenarioIssues = async (
  request: SeedRequest,
  scenarioId: ScenarioId,
  reconcileIds: readonly number[],
): Promise<Map<string, ExistingIssue>> => {
  const found = new Map<string, ExistingIssue>();
  let nextPageToken: string | null = null;
  const reconcileIssues = reconcileIds.slice(0, maxReconcileIssues);
  let complete = false;
  for (let page = 0; page < maxSearchPages; page += 1) {
    const body = await sendOk(
      request,
      {
        product: 'jira',
        as: 'app',
        method: 'POST',
        route: route`/rest/api/3/search/jql`,
        body: {
          jql: `${seedTagAliases.scenarioId} = ${quotedLiteral(scenarioId)} ORDER BY key ASC`,
          fields: ['summary', 'issuelinks', 'comment'],
          properties: [seedTagKey],
          maxResults: pageSize,
          ...(reconcileIssues.length === 0 ? {} : { reconcileIssues }),
          ...(nextPageToken === null ? {} : { nextPageToken }),
        },
      },
      'jira-search',
    );
    for (const rawIssue of asList(field(body, 'issues'))) {
      const parsed = parseExistingIssue(rawIssue);
      if (parsed === null || parsed.seedTag === null || parsed.seedTag.scenarioId !== scenarioId) {
        continue;
      }
      if (!found.has(parsed.seedTag.seedKey)) {
        found.set(parsed.seedTag.seedKey, parsed);
      }
    }
    nextPageToken = asText(field(body, 'nextPageToken'));
    if (nextPageToken === null || field(body, 'isLast') === true) {
      complete = true;
      break;
    }
  }
  if (!complete) throw new SeedError('jira-search-incomplete');
  return found;
};

const verifyRememberedIssue = async (
  request: SeedRequest,
  registry: SeedRegistry,
  scenarioId: ScenarioId,
  seedKey: string,
  expectedSummary: string,
): Promise<ExistingIssue | null> => {
  const ref = await registry.getIssue(seedKey);
  if (ref === null) return null;
  const idOrKey = ref.id ?? ref.key;
  const query = new URLSearchParams({
    fields: 'summary,issuelinks,comment',
    properties: seedTagKey,
  });
  const response = await request({
    product: 'jira',
    as: 'app',
    method: 'GET',
    route: route`/rest/api/3/issue/${idOrKey}?${query}`,
  });
  if (response.status === 404) {
    await registry.deleteIssue(seedKey);
    return null;
  }
  if (!isOk(response.status)) {
    throw new SeedError(`jira-read-issue-http-${String(response.status)}`);
  }
  const parsed = parseExistingIssue(response.body);
  if (parsed === null) throw new SeedError('jira-read-issue-invalid');
  if (parsed.seedTag !== null) {
    if (parsed.seedTag.scenarioId !== scenarioId || parsed.seedTag.seedKey !== seedKey) {
      throw new SeedError('jira-issue-seed-mismatch');
    }
  } else if (parsed.summary !== expectedSummary) {
    throw new SeedError('jira-issue-seed-mismatch');
  }
  await registry.setIssue(seedKey, { id: parsed.id ?? ref.id, key: parsed.key });
  return parsed;
};

const readAllIssueCommentIds = async (
  request: SeedRequest,
  issue: ExistingIssue,
): Promise<readonly string[]> => {
  if (issue.commentTotal <= issue.commentIds.length) return issue.commentIds;
  const ids = new Set<string>(issue.commentIds);
  let startAt = 0;
  let complete = false;
  for (let page = 0; page < maxCommentPages; page += 1) {
    const query = new URLSearchParams({
      maxResults: String(pageSize),
      ...(startAt === 0 ? {} : { startAt: String(startAt) }),
    });
    const body = await sendOk(
      request,
      {
        product: 'jira',
        as: 'app',
        method: 'GET',
        route: route`/rest/api/3/issue/${issue.key}/comment?${query}`,
      },
      'jira-issue-comments',
    );
    const comments = asList(field(body, 'comments'));
    for (const comment of comments) {
      const id = asText(field(comment, 'id'));
      if (isNumericId(id)) ids.add(id);
    }
    const total = field(body, 'total');
    startAt += comments.length;
    if (typeof total === 'number') {
      if (startAt >= total) {
        complete = true;
        break;
      }
      if (comments.length === 0) break;
    } else if (comments.length === 0) {
      complete = ids.size >= issue.commentTotal;
      break;
    }
  }
  if (!complete) throw new SeedError('jira-comment-scan-incomplete');
  return [...ids];
};

const searchScenarioComments = async (
  request: SeedRequest,
  scenarioId: ScenarioId,
  issues: ReadonlyMap<string, ExistingIssue>,
  rememberedComments: readonly SeededCommentRef[],
): Promise<Map<string, ExistingComment[]>> => {
  const found = new Map<string, ExistingComment[]>();
  const parentKeyByCommentId = new Map<string, string>();
  const issueKeyByIssueId = new Map<string, string>();
  for (const issue of issues.values()) {
    if (issue.id !== null) issueKeyByIssueId.set(issue.id, issue.key);
  }
  const perIssue = await Promise.all(
    [...issues.values()].map(async (issue) => ({
      parentKey: issue.key,
      ids: await readAllIssueCommentIds(request, issue),
    })),
  );
  for (const entry of perIssue) {
    for (const id of entry.ids) parentKeyByCommentId.set(id, entry.parentKey);
  }
  for (const remembered of rememberedComments) {
    if (isNumericId(remembered.id) && !parentKeyByCommentId.has(remembered.id)) {
      parentKeyByCommentId.set(remembered.id, remembered.parentKey);
    }
  }
  const allIds = [...parentKeyByCommentId.keys()].filter((id) => Number.isSafeInteger(Number(id)));
  for (const batch of chunks(allIds, pageSize)) {
    let startAt = 0;
    let complete = false;
    for (let page = 0; page < maxCommentPages; page += 1) {
      const query = new URLSearchParams({
        expand: 'properties',
        ...(startAt === 0 ? {} : { startAt: String(startAt) }),
      });
      const body = await sendOk(
        request,
        {
          product: 'jira',
          as: 'app',
          method: 'POST',
          route: route`/rest/api/3/comment/list?${query}`,
          body: { ids: batch.map(Number) },
        },
        'jira-comments',
      );
      const values = asList(field(body, 'values'));
      for (const comment of values) {
        const id = asText(field(comment, 'id'));
        const prop = asList(field(comment, 'properties')).find(
          (entry) => field(entry, 'key') === seedTagKey,
        );
        const tag = parseTag(field(prop, 'value'));
        if (id === null || tag === null || tag.scenarioId !== scenarioId) continue;
        const self = asText(field(comment, 'self'));
        const selfIssueId =
          self === null ? null : (commentSelfIssuePattern.exec(self)?.[1] ?? null);
        const parentKey =
          (selfIssueId === null ? undefined : issueKeyByIssueId.get(selfIssueId)) ??
          parentKeyByCommentId.get(id);
        if (parentKey === undefined) continue;
        const list = found.get(tag.seedKey) ?? [];
        if (!list.some((item) => item.id === id)) {
          list.push({ id, parentKey, seedTag: tag });
          found.set(tag.seedKey, list);
        }
      }
      if (field(body, 'isLast') === true) {
        complete = true;
        break;
      }
      if (values.length === 0) break;
      startAt += values.length;
    }
    if (!complete) throw new SeedError('jira-comment-list-incomplete');
  }
  return found;
};

const searchScenarioPages = async (
  request: SeedRequest,
  scenarioId: ScenarioId,
): Promise<Map<string, ExistingPage>> => {
  const found = new Map<string, ExistingPage>();
  let cursor: string | null = null;
  let complete = false;
  const cql = `type = page and ${seedTagAliases.scenarioId} = ${quotedLiteral(scenarioId)}`;
  for (let page = 0; page < maxSearchPages; page += 1) {
    const query = new URLSearchParams({
      cql,
      expand: `metadata.properties.${seedTagKey}`,
      limit: String(pageSize),
      ...(cursor === null ? {} : { cursor }),
    });
    const body = await sendOk(
      request,
      {
        product: 'confluence',
        as: 'app',
        method: 'GET',
        route: route`/wiki/rest/api/content/search?${query}`,
      },
      'confluence-search',
    );
    const bodyBase = normalizeBaseUrl(asText(field(field(body, '_links'), 'base')));
    for (const content of asList(field(body, 'results'))) {
      const id = asText(field(content, 'id'));
      if (!isNumericId(id) || field(content, 'type') !== 'page') continue;
      const tag = parseTag(
        field(field(field(field(content, 'metadata'), 'properties'), seedTagKey), 'value'),
      );
      if (tag === null || tag.scenarioId !== scenarioId || found.has(tag.seedKey)) continue;
      found.set(tag.seedKey, {
        id,
        title: asText(field(content, 'title')),
        authorId: null,
        bodyValue: null,
        webui: asText(field(field(content, '_links'), 'webui')),
        baseUrl: bodyBase,
        seedTag: tag,
      });
    }
    cursor = nextCursorOf(body);
    if (cursor === null) {
      complete = true;
      break;
    }
  }
  if (!complete) throw new SeedError('confluence-search-incomplete');
  return found;
};

const readRemoteLinks = async (
  request: SeedRequest,
  issueKey: string,
): Promise<RemoteLinkSnapshot> => {
  const body = await sendOk(
    request,
    {
      product: 'jira',
      as: 'app',
      method: 'GET',
      route: route`/rest/api/3/issue/${issueKey}/remotelink`,
    },
    'jira-remotelink-read',
  );
  const externalPageIds = new Set<string>();
  const appLinksByGlobalId = new Map<string, ExistingRemoteLink>();
  for (const link of asList(body)) {
    const globalId = asText(field(link, 'globalId'));
    const url = asText(field(field(link, 'object'), 'url'));
    const title = asText(field(field(link, 'object'), 'title'));
    if (globalId !== null && globalId.startsWith(appRemoteLinkPrefix)) {
      appLinksByGlobalId.set(globalId, { globalId, url, title });
      continue;
    }
    if (url !== null && isTrustedHttpUrl(url) !== null) {
      for (const raw of [globalId, url]) {
        const matched = raw === null ? null : (pageIdPattern.exec(raw)?.[1] ?? null);
        if (isNumericId(matched)) externalPageIds.add(matched);
      }
    }
  }
  return { externalPageIds, appLinksByGlobalId };
};

const createIssue = async (
  request: SeedRequest,
  registry: SeedRegistry,
  target: JiraTarget,
  input: {
    readonly issueType: string;
    readonly summary: string;
    readonly description: string;
    readonly tag: SeedTag;
  },
): Promise<ExistingIssue> => {
  const body = await sendOk(
    request,
    {
      product: 'jira',
      as: 'app',
      method: 'POST',
      route: route`/rest/api/3/issue`,
      body: {
        fields: {
          project: { key: target.projectKey },
          issuetype: { name: pickIssueType(target, input.issueType) },
          summary: input.summary,
          description: adfDocument(input.description),
        },
        properties: [{ key: seedTagKey, value: input.tag }],
      },
    },
    'jira-create-issue',
  );
  const key = asText(field(body, 'key'));
  if (key === null || key === '') throw new SeedError('jira-create-issue-missing-key');
  const rawId = asText(field(body, 'id'));
  const id = isNumericId(rawId) ? rawId : null;
  await registry.setIssue(input.tag.seedKey, { id, key });
  return {
    id,
    key,
    summary: input.summary,
    seedTag: input.tag,
    linkedKeys: new Set(),
    commentIds: [],
    commentTotal: 0,
  };
};

const ensureIssueTag = async (
  request: SeedRequest,
  issue: ExistingIssue,
  expected: SeedTag,
): Promise<void> => {
  if (tagsMatch(issue.seedTag, expected)) return;
  await sendOk(
    request,
    {
      product: 'jira',
      as: 'app',
      method: 'PUT',
      route: route`/rest/api/3/issue/${issue.key}/properties/${seedTagKey}`,
      body: expected,
    },
    'jira-update-issue-property',
  );
};

const ensureCommentTag = async (
  request: SeedRequest,
  comment: ExistingComment,
  expected: SeedTag,
): Promise<void> => {
  if (tagsMatch(comment.seedTag, expected)) return;
  await sendOk(
    request,
    {
      product: 'jira',
      as: 'app',
      method: 'PUT',
      route: route`/rest/api/3/comment/${comment.id}/properties/${seedTagKey}`,
      body: expected,
    },
    'jira-update-comment-property',
  );
};

const ensureIssueLink = async (
  request: SeedRequest,
  target: JiraTarget,
  mainIssue: ExistingIssue,
  childIssue: ExistingIssue,
): Promise<void> => {
  if (mainIssue.linkedKeys.has(childIssue.key) || childIssue.linkedKeys.has(mainIssue.key)) {
    return;
  }
  if (target.linkTypeName === null) throw new SeedError('no-jira-issue-link-type');
  await sendOk(
    request,
    {
      product: 'jira',
      as: 'app',
      method: 'POST',
      route: route`/rest/api/3/issueLink`,
      body: {
        type: { name: target.linkTypeName },
        inwardIssue: { key: mainIssue.key },
        outwardIssue: { key: childIssue.key },
      },
    },
    'jira-link-issue',
  );
  mainIssue.linkedKeys.add(childIssue.key);
  childIssue.linkedKeys.add(mainIssue.key);
};

const parseV2Page = (entry: unknown, fallbackBaseUrl: string | null): ExistingPage | null => {
  const id = asText(field(entry, 'id'));
  if (!isNumericId(id)) return null;
  const authorId =
    asText(field(entry, 'authorId')) ?? asText(field(field(entry, 'version'), 'authorId'));
  const entryBase = normalizeBaseUrl(asText(field(field(entry, '_links'), 'base')));
  return {
    id,
    title: asText(field(entry, 'title')),
    authorId,
    bodyValue: asText(field(field(field(entry, 'body'), 'storage'), 'value')),
    webui: asText(field(field(entry, '_links'), 'webui')),
    baseUrl: entryBase ?? fallbackBaseUrl,
    seedTag: null,
  };
};

const readPageById = async (request: SeedRequest, pageId: string): Promise<ExistingPage | null> => {
  const query = new URLSearchParams({ 'body-format': 'storage' });
  const response = await request({
    product: 'confluence',
    as: 'app',
    method: 'GET',
    route: route`/wiki/api/v2/pages/${pageId}?${query}`,
  });
  if (response.status === 404) return null;
  if (!isOk(response.status)) {
    throw new SeedError(`confluence-read-page-http-${String(response.status)}`);
  }
  const status = asText(field(response.body, 'status'));
  if (status !== null && status !== '' && status !== 'current') return null;
  return parseV2Page(response.body, null);
};

const findPageByTitle = async (
  request: SeedRequest,
  spaceId: string,
  title: string,
): Promise<ExistingPage | null> => {
  let cursor: string | null = null;
  for (let page = 0; page < maxSearchPages; page += 1) {
    const query = new URLSearchParams({
      title,
      status: 'current',
      'body-format': 'storage',
      limit: '25',
      ...(cursor === null ? {} : { cursor }),
    });
    const body = await sendOk(
      request,
      {
        product: 'confluence',
        as: 'app',
        method: 'GET',
        route: route`/wiki/api/v2/spaces/${spaceId}/pages?${query}`,
      },
      'confluence-find-page',
    );
    const baseUrl = normalizeBaseUrl(asText(field(field(body, '_links'), 'base')));
    const matched = asList(field(body, 'results')).find((entry) => {
      const status = asText(field(entry, 'status'));
      return (
        asText(field(entry, 'title')) === title &&
        (status === null || status === '' || status === 'current')
      );
    });
    if (matched !== undefined) return parseV2Page(matched, baseUrl);
    cursor = nextCursorOf(body);
    if (cursor === null) return null;
  }
  throw new SeedError('confluence-find-page-incomplete');
};

interface ReadPagePropertyResult {
  readonly exists: boolean;
  readonly id: string | null;
  readonly version: number;
  readonly tag: SeedTag | null;
}

const readPageProperty = async (
  request: SeedRequest,
  pageId: string,
): Promise<ReadPagePropertyResult> => {
  const query = new URLSearchParams({ key: seedTagKey });
  const existingBody = await sendOk(
    request,
    {
      product: 'confluence',
      as: 'app',
      method: 'GET',
      route: route`/wiki/api/v2/pages/${pageId}/properties?${query}`,
    },
    'confluence-read-property',
  );
  const prop = asList(field(existingBody, 'results')).find(
    (entry) => asText(field(entry, 'key')) === seedTagKey,
  );
  if (prop === undefined) return { exists: false, id: null, version: 0, tag: null };
  const versionRaw = field(field(prop, 'version'), 'number');
  return {
    exists: true,
    id: asText(field(prop, 'id')),
    version: typeof versionRaw === 'number' ? versionRaw : 1,
    tag: parseTag(field(prop, 'value')),
  };
};

const createPageProperty = (
  request: SeedRequest,
  pageId: string,
  tag: SeedTag,
): Promise<SeedResponse> =>
  request({
    product: 'confluence',
    as: 'app',
    method: 'POST',
    route: route`/wiki/api/v2/pages/${pageId}/properties`,
    body: { key: seedTagKey, value: tag },
  });

const ensurePageProperty = async (
  request: SeedRequest,
  pageId: string,
  tag: SeedTag,
  freshPage: boolean,
  preloaded?: ReadPagePropertyResult,
): Promise<void> => {
  if (freshPage) {
    const response = await createPageProperty(request, pageId, tag);
    if (isOk(response.status)) return;
    if (response.status !== 409) {
      throw new SeedError(`confluence-create-property-http-${String(response.status)}`);
    }
  }
  const current = preloaded ?? (await readPageProperty(request, pageId));
  if (!current.exists) {
    const response = await createPageProperty(request, pageId, tag);
    if (isOk(response.status)) return;
    if (response.status !== 409) {
      throw new SeedError(`confluence-create-property-http-${String(response.status)}`);
    }
    const raced = await readPageProperty(request, pageId);
    if (tagsMatch(raced.tag, tag)) return;
    if (
      raced.tag !== null &&
      (raced.tag.scenarioId !== tag.scenarioId || raced.tag.seedKey !== tag.seedKey)
    ) {
      throw new SeedError('confluence-page-title-collision');
    }
    if (raced.id === null || raced.id === '') throw new SeedError('confluence-property-missing-id');
    await sendOk(
      request,
      {
        product: 'confluence',
        as: 'app',
        method: 'PUT',
        route: route`/wiki/api/v2/pages/${pageId}/properties/${raced.id}`,
        body: { key: seedTagKey, value: tag, version: { number: raced.version + 1 } },
      },
      'confluence-update-property',
    );
    return;
  }
  if (tagsMatch(current.tag, tag)) return;
  if (
    current.tag !== null &&
    (current.tag.scenarioId !== tag.scenarioId || current.tag.seedKey !== tag.seedKey)
  ) {
    throw new SeedError('confluence-page-title-collision');
  }
  if (current.id === null || current.id === '') {
    throw new SeedError('confluence-property-missing-id');
  }
  await sendOk(
    request,
    {
      product: 'confluence',
      as: 'app',
      method: 'PUT',
      route: route`/wiki/api/v2/pages/${pageId}/properties/${current.id}`,
      body: { key: seedTagKey, value: tag, version: { number: current.version + 1 } },
    },
    'confluence-update-property',
  );
};

const pageHasCardLabel = async (request: SeedRequest, pageId: string): Promise<boolean> => {
  let cursor: string | null = null;
  for (let page = 0; page < maxLabelPages; page += 1) {
    const query = new URLSearchParams({
      limit: String(pageSize),
      ...(cursor === null ? {} : { cursor }),
    });
    const body = await sendOk(
      request,
      {
        product: 'confluence',
        as: 'app',
        method: 'GET',
        route: route`/wiki/api/v2/pages/${pageId}/labels?${query}`,
      },
      'confluence-read-labels',
    );
    const hasLabel = asList(field(body, 'results')).some((entry) => {
      const name = asText(field(entry, 'name'));
      const prefix = asText(field(entry, 'prefix'));
      return name === cardLabel && (prefix === null || prefix === 'global');
    });
    if (hasLabel) return true;
    cursor = nextCursorOf(body);
    if (cursor === null) return false;
  }
  throw new SeedError('confluence-labels-incomplete');
};

const ensureCardLabel = async (
  request: SeedRequest,
  pageId: string,
  freshPage: boolean,
): Promise<void> => {
  if (!freshPage && (await pageHasCardLabel(request, pageId))) return;
  // GOTCHA(confluence-rest): Confluence Cloud retired v1 GET /content/{id}/label (so reads use v2),
  // while adding a page label still uses the supported v1 POST /content/{id}/label endpoint.
  await sendOk(
    request,
    {
      product: 'confluence',
      as: 'app',
      method: 'POST',
      route: route`/wiki/rest/api/content/${pageId}/label`,
      body: [{ prefix: 'global', name: cardLabel }],
    },
    'confluence-add-label',
  );
};

const createAppAccountReader = (request: SeedRequest): (() => Promise<string | null>) => {
  let cached: Promise<string | null> | null = null;
  return () => {
    cached ??= request({
      product: 'jira',
      as: 'app',
      method: 'GET',
      route: route`/rest/api/3/myself`,
    }).then(
      (response) => {
        if (!isOk(response.status)) return null;
        const accountId = asText(field(response.body, 'accountId'));
        return accountId !== null && accountId.trim() !== '' ? accountId : null;
      },
      () => null,
    );
    return cached;
  };
};

const hasVerifiedSeedOwnership = async (
  page: ExistingPage,
  expectedBody: string,
  readAppAccountId: () => Promise<string | null>,
): Promise<boolean> => {
  if (page.authorId === null || page.bodyValue === null) return false;
  const appAccountId = await readAppAccountId();
  if (appAccountId === null || page.authorId !== appAccountId) return false;
  return normalizeStorageHtml(page.bodyValue) === normalizeStorageHtml(storageHtml(expectedBody));
};

const ensurePage = async (
  request: SeedRequest,
  registry: SeedRegistry,
  readAppAccountId: () => Promise<string | null>,
  confluence: ConfluenceProbe & { readonly spaceId: string },
  existingBySeedKey: ReadonlyMap<string, ExistingPage>,
  input: {
    readonly title: string;
    readonly body: string;
    readonly tag: SeedTag;
    readonly isCard: boolean;
  },
): Promise<{ readonly page: ExistingPage; readonly created: boolean }> => {
  const byTag = existingBySeedKey.get(input.tag.seedKey);
  if (byTag !== undefined) {
    await registry.setPage(input.tag.seedKey, byTag.id);
    if (!tagsMatch(byTag.seedTag, input.tag)) {
      await ensurePageProperty(request, byTag.id, input.tag, false);
    }
    if (input.isCard) await ensureCardLabel(request, byTag.id, false);
    return { page: byTag, created: false };
  }

  const rememberedId = await registry.getPage(input.tag.seedKey);
  if (rememberedId !== null) {
    const byId = await readPageById(request, rememberedId);
    if (byId === null) {
      await registry.deletePage(input.tag.seedKey);
    } else {
      const prop = await readPageProperty(request, byId.id);
      if (
        prop.exists &&
        (prop.tag === null ||
          prop.tag.scenarioId !== input.tag.scenarioId ||
          prop.tag.seedKey !== input.tag.seedKey)
      ) {
        throw new SeedError('confluence-page-title-collision');
      }
      if (!tagsMatch(prop.tag, input.tag)) {
        await ensurePageProperty(request, byId.id, input.tag, false, prop);
      }
      if (input.isCard) await ensureCardLabel(request, byId.id, false);
      return { page: byId, created: false };
    }
  }

  const byTitle = await findPageByTitle(request, confluence.spaceId, input.title);
  if (byTitle !== null) {
    const prop = await readPageProperty(request, byTitle.id);
    if (prop.exists) {
      if (
        prop.tag === null ||
        prop.tag.scenarioId !== input.tag.scenarioId ||
        prop.tag.seedKey !== input.tag.seedKey
      ) {
        throw new SeedError('confluence-page-title-collision');
      }
      await registry.setPage(input.tag.seedKey, byTitle.id);
      if (!tagsMatch(prop.tag, input.tag)) {
        await ensurePageProperty(request, byTitle.id, input.tag, false, prop);
      }
      if (input.isCard) await ensureCardLabel(request, byTitle.id, false);
      return { page: byTitle, created: false };
    }
    const owned = await hasVerifiedSeedOwnership(byTitle, input.body, readAppAccountId);
    if (!owned) {
      throw new SeedError('confluence-page-title-collision');
    }
    await registry.setPage(input.tag.seedKey, byTitle.id);
    await ensurePageProperty(request, byTitle.id, input.tag, false, prop);
    if (input.isCard) await ensureCardLabel(request, byTitle.id, false);
    return { page: byTitle, created: false };
  }

  const createdBody = await sendOk(
    request,
    {
      product: 'confluence',
      as: 'app',
      method: 'POST',
      route: route`/wiki/api/v2/pages`,
      body: {
        spaceId: confluence.spaceId,
        status: 'current',
        title: input.title,
        body: { representation: 'storage', value: storageHtml(input.body) },
      },
    },
    'confluence-create-page',
  );
  const pageId = asText(field(createdBody, 'id'));
  if (!isNumericId(pageId)) throw new SeedError('confluence-create-page-missing-id');
  await registry.setPage(input.tag.seedKey, pageId);
  const page: ExistingPage = {
    id: pageId,
    title: input.title,
    authorId: asText(field(createdBody, 'authorId')),
    bodyValue: storageHtml(input.body),
    webui: asText(field(field(createdBody, '_links'), 'webui')),
    baseUrl:
      normalizeBaseUrl(asText(field(field(createdBody, '_links'), 'base'))) ?? confluence.baseUrl,
    seedTag: input.tag,
  };
  await ensurePageProperty(request, pageId, input.tag, true);
  if (input.isCard) await ensureCardLabel(request, pageId, true);
  return { page, created: true };
};

const ensureRemoteLink = async (
  request: SeedRequest,
  mainIssueKey: string,
  links: RemoteLinkSnapshot,
  seedKey: string,
  title: string,
  page: ExistingPage,
  fallbackBaseUrl: string | null,
): Promise<void> => {
  const expectedUrl = pageUrlOf(page.id, page.baseUrl ?? fallbackBaseUrl, page.webui);
  if (expectedUrl === null) throw new SeedError('confluence-missing-base-url');
  const globalId = `${appRemoteLinkPrefix}${seedKey}:pageId=${page.id}`;
  const existingAppLink = links.appLinksByGlobalId.get(globalId);
  if (existingAppLink !== undefined) {
    if (existingAppLink.url === expectedUrl && existingAppLink.title === title) return;
  } else if (links.externalPageIds.has(page.id)) {
    return;
  }
  await sendOk(
    request,
    {
      product: 'jira',
      as: 'app',
      method: 'POST',
      route: route`/rest/api/3/issue/${mainIssueKey}/remotelink`,
      body: {
        globalId,
        object: {
          url: expectedUrl,
          title,
        },
      },
    },
    'jira-remotelink-create',
  );
  links.appLinksByGlobalId.set(globalId, { globalId, url: expectedUrl, title });
};

const trySearchScenarioPages = async (
  request: SeedRequest,
  logger: Logger,
  scenarioId: ScenarioId,
): Promise<
  { readonly ok: true; readonly pages: Map<string, ExistingPage> } | { readonly ok: false }
> => {
  try {
    return { ok: true, pages: await searchScenarioPages(request, scenarioId) };
  } catch (cause: unknown) {
    logger.warn('seed.confluence-search-failed', {
      kind: scenarioId,
      errorCode: errorCodeOf(cause),
    });
    return { ok: false };
  }
};

const seedScenario = async (
  request: SeedRequest,
  registry: SeedRegistry,
  logger: Logger,
  readAppAccountId: () => Promise<string | null>,
  target: JiraTarget,
  confluence: ConfluenceProbe,
  scenario: Scenario,
): Promise<ScenarioSeedOutcome> => {
  const personaIds = Object.keys(scenario.personas) as PersonaId[];
  const workItemObjects = scenario.objects.filter(
    (object): object is Extract<SeedObject, { readonly kind: 'work_item' }> =>
      object.kind === 'work_item',
  );
  const commentObjects = scenario.objects.filter(
    (object): object is Extract<SeedObject, { readonly kind: 'comment' }> =>
      object.kind === 'comment',
  );
  const pageObjects = scenario.objects.filter(
    (object): object is Extract<SeedObject, { readonly kind: 'page' }> => object.kind === 'page',
  );

  for (const comment of commentObjects) {
    if (comment.restricted) throw new SeedError('jira-restricted-comment-unsupported');
  }

  const expectedIssueKeys = [
    { seedKey: scenario.workItem.seedKey, summary: scenario.workItem.summary },
    ...workItemObjects.map((object) => ({ seedKey: object.seedKey, summary: object.summary })),
  ];
  const rememberedIssueRefs = await Promise.all(
    expectedIssueKeys.map((entry) => registry.getIssue(entry.seedKey)),
  );
  const reconcileIds = rememberedIssueRefs
    .map((ref) => ref?.id ?? null)
    .filter(isNumericId)
    .map(Number)
    .filter(Number.isSafeInteger);

  const hasConfluence = confluence.status === 'connected' && confluence.spaceId !== null;
  const [issuesBySeedKey, pageSearch] = await Promise.all([
    searchScenarioIssues(request, scenario.id, reconcileIds),
    hasConfluence
      ? trySearchScenarioPages(request, logger, scenario.id)
      : Promise.resolve({ ok: true as const, pages: new Map<string, ExistingPage>() }),
  ]);

  await Promise.all(
    [...issuesBySeedKey.entries()].map(([seedKey, issue]) =>
      registry.setIssue(seedKey, { id: issue.id, key: issue.key }),
    ),
  );

  const missingIssueSpecs = expectedIssueKeys.filter(
    (entry) => !issuesBySeedKey.has(entry.seedKey),
  );
  if (missingIssueSpecs.length > 0) {
    const verified = await Promise.all(
      missingIssueSpecs.map(async (entry) => ({
        seedKey: entry.seedKey,
        issue: await verifyRememberedIssue(
          request,
          registry,
          scenario.id,
          entry.seedKey,
          entry.summary,
        ),
      })),
    );
    for (const entry of verified) {
      if (entry.issue !== null) issuesBySeedKey.set(entry.seedKey, entry.issue);
    }
  }

  const rememberedComments = (
    await Promise.all(commentObjects.map((object) => registry.getComment(object.seedKey)))
  ).filter((entry): entry is SeededCommentRef => entry !== null);
  const commentsBySeedKey = await searchScenarioComments(
    request,
    scenario.id,
    issuesBySeedKey,
    rememberedComments,
  );

  let created = 0;
  let unchanged = 0;
  let confluenceFailed = hasConfluence && !pageSearch.ok;

  const mainTag: SeedTag = {
    scenarioId: scenario.id,
    seedKey: scenario.workItem.seedKey,
    persona: null,
    readers: personaIds,
  };
  let mainIssue = issuesBySeedKey.get(scenario.workItem.seedKey);
  if (mainIssue !== undefined) {
    await ensureIssueTag(request, mainIssue, mainTag);
    unchanged += 1;
  } else {
    mainIssue = await createIssue(request, registry, target, {
      issueType: scenario.workItem.issueType,
      summary: scenario.workItem.summary,
      description: scenario.workItem.description,
      tag: mainTag,
    });
    issuesBySeedKey.set(scenario.workItem.seedKey, mainIssue);
    created += 1;
  }

  const childOutcomes = await settleAll(
    workItemObjects.map(async (object) => {
      const expectedTag: SeedTag = {
        scenarioId: scenario.id,
        seedKey: object.seedKey,
        persona: object.persona,
        readers: object.readers,
      };
      const existing = issuesBySeedKey.get(object.seedKey);
      if (existing !== undefined) {
        await ensureIssueTag(request, existing, expectedTag);
        if (object.linkedToWorkItem) await ensureIssueLink(request, target, mainIssue, existing);
        return { seedKey: object.seedKey, issue: existing, created: false };
      }
      const issue = await createIssue(request, registry, target, {
        issueType: 'Task',
        summary: object.summary,
        description: object.description,
        tag: expectedTag,
      });
      if (object.linkedToWorkItem) await ensureIssueLink(request, target, mainIssue, issue);
      return { seedKey: object.seedKey, issue, created: true };
    }),
  );

  for (const outcome of childOutcomes) {
    issuesBySeedKey.set(outcome.seedKey, outcome.issue);
    if (outcome.created) created += 1;
    else unchanged += 1;
  }

  const commentOutcomes = await settleAll(
    commentObjects.map(async (object) => {
      const parent = issuesBySeedKey.get(object.onIssue);
      if (parent === undefined) throw new SeedError(`missing-comment-parent-${object.onIssue}`);
      const expectedTag: SeedTag = {
        scenarioId: scenario.id,
        seedKey: object.seedKey,
        persona: object.persona,
        readers: object.readers,
      };
      const matches = commentsBySeedKey.get(object.seedKey) ?? [];
      const onExpectedParent = matches.find((entry) => entry.parentKey === parent.key);
      if (onExpectedParent !== undefined) {
        await registry.setComment(object.seedKey, {
          id: onExpectedParent.id,
          parentKey: parent.key,
        });
        await ensureCommentTag(request, onExpectedParent, expectedTag);
        return false;
      }
      if (matches.length > 0) {
        throw new SeedError('jira-comment-parent-mismatch');
      }
      await registry.deleteComment(object.seedKey);
      const commentBody = await sendOk(
        request,
        {
          product: 'jira',
          as: 'app',
          method: 'POST',
          route: route`/rest/api/3/issue/${parent.key}/comment`,
          body: {
            body: adfDocument(object.body),
            properties: [{ key: seedTagKey, value: expectedTag }],
          },
        },
        'jira-create-comment',
      );
      const commentId = asText(field(commentBody, 'id'));
      if (isNumericId(commentId)) {
        await registry.setComment(object.seedKey, { id: commentId, parentKey: parent.key });
      }
      return true;
    }),
  );
  for (const wasCreated of commentOutcomes) {
    if (wasCreated) created += 1;
    else unchanged += 1;
  }

  if (confluence.status === 'connected' && confluence.spaceId !== null && pageSearch.ok) {
    const fallbackBaseUrl = confluence.baseUrl ?? target.siteBaseUrl;
    const connected = { ...confluence, spaceId: confluence.spaceId, baseUrl: fallbackBaseUrl };
    const remoteLinks = pageObjects.some((page) => page.linkedToWorkItem)
      ? await readRemoteLinks(request, mainIssue.key)
      : {
          externalPageIds: new Set<string>(),
          appLinksByGlobalId: new Map<string, ExistingRemoteLink>(),
        };

    const runPageStep = async (
      seedKey: string,
      step: () => Promise<{ readonly page: ExistingPage; readonly created: boolean }>,
      linkTitle: string | null,
    ): Promise<void> => {
      let outcome: { readonly page: ExistingPage; readonly created: boolean };
      try {
        outcome = await step();
      } catch (cause: unknown) {
        confluenceFailed = true;
        logger.warn('seed.confluence-page-failed', {
          kind: scenario.id,
          objectIds: [seedKey],
          errorCode: errorCodeOf(cause),
        });
        return;
      }
      if (outcome.created) created += 1;
      else unchanged += 1;
      if (linkTitle !== null) {
        try {
          await ensureRemoteLink(
            request,
            mainIssue.key,
            remoteLinks,
            seedKey,
            linkTitle,
            outcome.page,
            connected.baseUrl,
          );
        } catch (cause: unknown) {
          if (isConfluenceError(cause)) {
            confluenceFailed = true;
            logger.warn('seed.confluence-link-failed', {
              kind: scenario.id,
              objectIds: [seedKey],
              errorCode: errorCodeOf(cause),
            });
            return;
          }
          throw cause;
        }
      }
    };

    await settleAll([
      ...pageObjects.map((object) =>
        runPageStep(
          object.seedKey,
          () =>
            ensurePage(request, registry, readAppAccountId, connected, pageSearch.pages, {
              title: object.title,
              body: object.body,
              tag: {
                scenarioId: scenario.id,
                seedKey: object.seedKey,
                persona: object.persona,
                readers: object.readers,
              },
              isCard: false,
            }),
          object.linkedToWorkItem ? object.title : null,
        ),
      ),
      ...personaIds.map((persona) => {
        const card = scenario.personas[persona].card;
        return runPageStep(
          card.seedKey,
          () =>
            ensurePage(request, registry, readAppAccountId, connected, pageSearch.pages, {
              title: card.title,
              body: card.body,
              tag: {
                scenarioId: scenario.id,
                seedKey: card.seedKey,
                persona,
                readers: [persona],
              },
              isCard: true,
            }),
          null,
        );
      }),
    ]);
  }

  return {
    view: {
      scenarioId: scenario.id,
      title: scenario.title,
      workItemKey: mainIssue.key,
      created,
      unchanged,
    },
    confluenceFailed,
  };
};

const toError = (reason: unknown): Error =>
  reason instanceof Error ? reason : new Error(String(reason));

const settleAll = async <T>(tasks: readonly Promise<T>[]): Promise<T[]> => {
  const settled = await Promise.allSettled(tasks);
  const results: T[] = [];
  let firstError: unknown;
  let hasError = false;
  for (const entry of settled) {
    if (entry.status === 'fulfilled') {
      results.push(entry.value);
    } else if (!hasError) {
      hasError = true;
      firstError = entry.reason;
    }
  }
  if (hasError) throw toError(firstError);
  return results;
};

const settlePair = async <A, B>(
  first: Promise<A>,
  second: Promise<B>,
): Promise<readonly [A, B]> => {
  const [left, right] = await Promise.allSettled([first, second]);
  if (left.status === 'rejected') throw toError(left.reason);
  if (right.status === 'rejected') throw toError(right.reason);
  return [left.value, right.value];
};

/** Idempotently seeds every scenario's Jira work items, comments, Confluence pages, tags and card labels. */
export const seedDemo = async (input: SeedDemoInput): Promise<SeedDemoResult> => {
  const registry = registryFor(input);
  return registry.runExclusive(async () => {
    const requiresIssueLink = input.scenarios.some((scenario) =>
      scenario.objects.some((object) => object.kind === 'work_item' && object.linkedToWorkItem),
    );
    const [target, confluence] = await settlePair(
      resolveJiraTarget(
        input.request,
        input.preferredProjectKey ?? preferredProject,
        requiresIssueLink,
        input.siteUrl,
      ),
      ensureConfluenceSpace(input.request, input.logger),
    );
    const readAppAccountId = createAppAccountReader(input.request);
    const outcomes = await settleAll(
      input.scenarios.map((scenario) =>
        seedScenario(
          input.request,
          registry,
          input.logger,
          readAppAccountId,
          target,
          confluence,
          scenario,
        ),
      ),
    );
    const results = outcomes.map((outcome) => outcome.view);
    const confluenceStatus: ConnectivityView['confluence'] = outcomes.some(
      (outcome) => outcome.confluenceFailed,
    )
      ? 'error'
      : confluence.status;
    const createdTotal = results.reduce((sum, row) => sum + row.created, 0);
    input.logger.info('seed.completed', {
      status: confluenceStatus,
      count: createdTotal,
    });
    return {
      ranAt: input.now,
      confluence: confluenceStatus,
      scenarios: results,
    };
  });
};
