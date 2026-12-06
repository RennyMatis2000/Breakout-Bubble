import { route } from '@forge/api';
import { cardLabel, seedTagAliases, seedTagKey } from '../domain';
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

/** Inputs to `seedDemo`. */
export interface SeedDemoInput {
  readonly request: SeedRequest;
  readonly scenarios: readonly Scenario[];
  readonly logger: Logger;
  readonly now: IsoTime;
  readonly preferredProjectKey?: string;
}

/** What one `seedDemo` run produced across all scenarios. */
export interface SeedDemoResult {
  readonly ranAt: IsoTime;
  readonly confluence: ConnectivityView['confluence'];
  readonly scenarios: readonly ScenarioSetupView[];
}

interface ExistingIssue {
  readonly key: string;
  readonly linkedKeys: Set<string>;
  readonly commentIds: readonly string[];
}

interface ExistingPage {
  readonly id: string;
  readonly webui: string | null;
  readonly baseUrl: string | null;
  readonly seedTag: SeedTag | null;
}

interface JiraTarget {
  readonly projectKey: string;
  readonly issueTypes: readonly { readonly name: string; readonly subtask: boolean }[];
  readonly linkTypeName: string | null;
}

const absentStatuses: ReadonlySet<number> = new Set([401, 403, 404]);
const maxSearchPages = 5;
const pageSize = 100;
const numericIdPattern = /^[1-9][0-9]{0,18}$/;
const pageIdPattern = /(?:pageId=|\/pages\/)([1-9][0-9]{0,18})(?:\D|$)/;
const defaultSpaceKey = 'BBDEMO';
const defaultSpaceName = 'Breakout Bubble';
const preferredProject = 'KAN';
const preferredLinkType = 'Relates';

const isNumericId = (value: string | null): value is string =>
  value !== null && numericIdPattern.test(value);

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

const tagsMatch = (left: SeedTag | null, right: SeedTag): boolean =>
  left !== null &&
  left.scenarioId === right.scenarioId &&
  left.seedKey === right.seedKey &&
  left.persona === right.persona &&
  left.readers.length === right.readers.length &&
  left.readers.every((reader, index) => reader === right.readers[index]);

const normalizeBaseUrl = (value: string | null): string | null => {
  if (value === null || !/^https?:\/\//i.test(value)) return null;
  return value.replace(/\/+$/, '');
};

const pageUrlOf = (pageId: string, baseUrl: string | null, webui: string | null): string => {
  const cleanBase = normalizeBaseUrl(baseUrl);
  if (cleanBase !== null && webui !== null && webui.startsWith('/')) return `${cleanBase}${webui}`;
  if (cleanBase !== null) return `${cleanBase}/pages/${pageId}`;
  return `https://atlassian.net/wiki/pages/${pageId}`;
};

const pickSpace = (results: readonly unknown[]): string | null => {
  const candidates = results.flatMap((entry) => {
    const id = asText(field(entry, 'id'));
    if (id === null || id === '') return [];
    return [
      {
        id,
        key: asText(field(entry, 'key')) ?? '',
        name: asText(field(entry, 'name')) ?? '',
        type: asText(field(entry, 'type')) ?? '',
        status: asText(field(entry, 'status')) ?? '',
      },
    ];
  });
  const active = candidates.filter((space) => space.status === '' || space.status === 'current');
  const pool = active.length > 0 ? active : candidates;
  const preferred = pool.find(
    (space) =>
      space.key.toUpperCase() === defaultSpaceKey ||
      space.key.toUpperCase() === 'BB' ||
      space.name.toLowerCase() === defaultSpaceName.toLowerCase(),
  );
  if (preferred !== undefined) return preferred.id;
  const globalSpace = pool.find((space) => space.type === 'global');
  return globalSpace?.id ?? pool[0]?.id ?? null;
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

/** Checks whether Confluence is reachable on the site and selects an existing space when available. */
export const checkConfluence = async (
  request: SeedRequest,
  logger: Logger,
): Promise<ConfluenceProbe> => {
  const query = new URLSearchParams({ limit: '25' });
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
  const spaceId = pickSpace(asList(field(response.body, 'results')));
  const baseUrl = normalizeBaseUrl(asText(field(field(response.body, '_links'), 'base')));
  return { status: 'connected', spaceId, baseUrl };
};

const ensureConfluenceSpace = async (
  request: SeedRequest,
  logger: Logger,
): Promise<ConfluenceProbe> => {
  const probe = await checkConfluence(request, logger);
  if (probe.status !== 'connected' || probe.spaceId !== null) return probe;
  const response = await request({
    product: 'confluence',
    as: 'app',
    method: 'POST',
    route: route`/wiki/api/v2/spaces`,
    body: { key: defaultSpaceKey, name: defaultSpaceName },
  });
  if (!isOk(response.status)) {
    logger.warn('seed.confluence-space-create-failed', {
      errorCode: `http-${String(response.status)}`,
    });
    return { status: 'error', spaceId: null, baseUrl: probe.baseUrl };
  }
  const spaceId = asText(field(response.body, 'id'));
  const baseUrl =
    normalizeBaseUrl(asText(field(field(response.body, '_links'), 'base'))) ?? probe.baseUrl;
  return spaceId === null
    ? { status: 'error', spaceId: null, baseUrl }
    : { status: 'connected', spaceId, baseUrl };
};

const resolveJiraTarget = async (
  request: SeedRequest,
  preferredKey: string,
): Promise<JiraTarget> => {
  const projectQuery = new URLSearchParams({ maxResults: '50' });
  const [projectsBody, linkTypesBody] = await Promise.all([
    sendOk(
      request,
      {
        product: 'jira',
        as: 'app',
        method: 'GET',
        route: route`/rest/api/3/project/search?${projectQuery}`,
      },
      'jira-projects',
    ),
    request({
      product: 'jira',
      as: 'app',
      method: 'GET',
      route: route`/rest/api/3/issueLinkType`,
    }),
  ]);
  const projects = asList(field(projectsBody, 'values')).flatMap((entry) => {
    const key = asText(field(entry, 'key'));
    const archived = field(entry, 'archived') === true;
    return key === null || key === '' || archived ? [] : [key];
  });
  const projectKey =
    projects.find((key) => key.toUpperCase() === preferredKey.toUpperCase()) ?? projects[0];
  if (projectKey === undefined) throw new SeedError('no-jira-project');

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

  const linkTypes = isOk(linkTypesBody.status)
    ? asList(field(linkTypesBody.body, 'issueLinkTypes'))
        .map((entry) => asText(field(entry, 'name')))
        .filter((name): name is string => name !== null && name !== '')
    : [];
  const linkTypeName =
    linkTypes.find((name) => name.toLowerCase() === preferredLinkType.toLowerCase()) ??
    linkTypes[0] ??
    null;

  return { projectKey, issueTypes, linkTypeName };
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

const searchScenarioIssues = async (
  request: SeedRequest,
  scenarioId: ScenarioId,
): Promise<Map<string, ExistingIssue>> => {
  const found = new Map<string, ExistingIssue>();
  let nextPageToken: string | null = null;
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
          ...(nextPageToken === null ? {} : { nextPageToken }),
        },
      },
      'jira-search',
    );
    for (const issue of asList(field(body, 'issues'))) {
      const key = asText(field(issue, 'key'));
      const tag = parseTag(field(field(issue, 'properties'), seedTagKey));
      if (key === null || tag === null || tag.scenarioId !== scenarioId) continue;
      const fields = field(issue, 'fields');
      const commentIds = asList(field(field(fields, 'comment'), 'comments'))
        .map((comment) => asText(field(comment, 'id')))
        .filter(isNumericId);
      if (!found.has(tag.seedKey)) {
        found.set(tag.seedKey, { key, linkedKeys: linkedKeysOf(fields, key), commentIds });
      }
    }
    nextPageToken = asText(field(body, 'nextPageToken'));
    if (nextPageToken === null || field(body, 'isLast') === true) break;
  }
  return found;
};

const searchScenarioComments = async (
  request: SeedRequest,
  scenarioId: ScenarioId,
  issues: ReadonlyMap<string, ExistingIssue>,
): Promise<Map<string, string>> => {
  const found = new Map<string, string>();
  const allIds = [...new Set([...issues.values()].flatMap((issue) => issue.commentIds))].filter(
    (id) => Number.isSafeInteger(Number(id)),
  );
  for (const batch of chunks(allIds, pageSize)) {
    let startAt = 0;
    for (let page = 0; page < maxSearchPages; page += 1) {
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
        if (id !== null && tag !== null && tag.scenarioId === scenarioId && !found.has(tag.seedKey))
          found.set(tag.seedKey, id);
      }
      if (field(body, 'isLast') === true || values.length === 0) break;
      startAt += values.length;
    }
  }
  return found;
};

const searchScenarioPages = async (
  request: SeedRequest,
  scenarioId: ScenarioId,
): Promise<Map<string, ExistingPage>> => {
  const found = new Map<string, ExistingPage>();
  let cursor: string | null = null;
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
        webui: asText(field(field(content, '_links'), 'webui')),
        baseUrl: bodyBase,
        seedTag: tag,
      });
    }
    const next = asText(field(field(body, '_links'), 'next'));
    const nextQuery = next?.split('?')[1];
    cursor = nextQuery === undefined ? null : new URLSearchParams(nextQuery).get('cursor');
    if (cursor === null) break;
  }
  return found;
};

const readRemoteLinkedPageIds = async (
  request: SeedRequest,
  issueKey: string,
): Promise<Set<string>> => {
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
  const ids = new Set<string>();
  for (const link of asList(body)) {
    for (const raw of [
      asText(field(link, 'globalId')),
      asText(field(field(link, 'object'), 'url')),
    ]) {
      const matched = raw === null ? null : (pageIdPattern.exec(raw)?.[1] ?? null);
      if (isNumericId(matched)) ids.add(matched);
    }
  }
  return ids;
};

const createIssue = async (
  request: SeedRequest,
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
  return { key, linkedKeys: new Set(), commentIds: [] };
};

const ensureIssueLink = async (
  request: SeedRequest,
  target: JiraTarget,
  mainIssue: ExistingIssue,
  childIssue: ExistingIssue,
): Promise<void> => {
  if (
    target.linkTypeName === null ||
    mainIssue.linkedKeys.has(childIssue.key) ||
    childIssue.linkedKeys.has(mainIssue.key)
  ) {
    return;
  }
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

const findPageByTitle = async (
  request: SeedRequest,
  spaceId: string,
  title: string,
): Promise<ExistingPage | null> => {
  const query = new URLSearchParams({ title, limit: '5' });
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
  const matched = asList(field(body, 'results')).find(
    (entry) => asText(field(entry, 'title')) === title,
  );
  if (matched === undefined) return null;
  const id = asText(field(matched, 'id'));
  if (!isNumericId(id)) return null;
  return {
    id,
    webui: asText(field(field(matched, '_links'), 'webui')),
    baseUrl,
    seedTag: null,
  };
};

const ensurePageProperty = async (
  request: SeedRequest,
  pageId: string,
  tag: SeedTag,
  freshPage: boolean,
): Promise<void> => {
  if (freshPage) {
    await sendOk(
      request,
      {
        product: 'confluence',
        as: 'app',
        method: 'POST',
        route: route`/wiki/api/v2/pages/${pageId}/properties`,
        body: { key: seedTagKey, value: tag },
      },
      'confluence-create-property',
    );
    return;
  }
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
  if (prop === undefined) {
    await sendOk(
      request,
      {
        product: 'confluence',
        as: 'app',
        method: 'POST',
        route: route`/wiki/api/v2/pages/${pageId}/properties`,
        body: { key: seedTagKey, value: tag },
      },
      'confluence-create-property',
    );
    return;
  }
  const currentTag = parseTag(field(prop, 'value'));
  if (tagsMatch(currentTag, tag)) return;
  if (currentTag !== null && currentTag.seedKey !== tag.seedKey) {
    throw new SeedError('confluence-page-title-collision');
  }
  const propId = asText(field(prop, 'id'));
  const versionRaw = field(field(prop, 'version'), 'number');
  const nextVersion = typeof versionRaw === 'number' ? versionRaw + 1 : 2;
  if (propId === null || propId === '') throw new SeedError('confluence-property-missing-id');
  await sendOk(
    request,
    {
      product: 'confluence',
      as: 'app',
      method: 'PUT',
      route: route`/wiki/api/v2/pages/${pageId}/properties/${propId}`,
      body: { key: seedTagKey, value: tag, version: { number: nextVersion } },
    },
    'confluence-update-property',
  );
};

const ensureCardLabel = async (
  request: SeedRequest,
  pageId: string,
  freshPage: boolean,
): Promise<void> => {
  if (!freshPage) {
    const body = await sendOk(
      request,
      {
        product: 'confluence',
        as: 'app',
        method: 'GET',
        route: route`/wiki/rest/api/content/${pageId}/label`,
      },
      'confluence-read-labels',
    );
    const hasLabel = asList(field(body, 'results')).some(
      (entry) => asText(field(entry, 'name')) === cardLabel,
    );
    if (hasLabel) return;
  }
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

const ensurePage = async (
  request: SeedRequest,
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
    if (!tagsMatch(byTag.seedTag, input.tag)) {
      await ensurePageProperty(request, byTag.id, input.tag, false);
    }
    if (input.isCard) await ensureCardLabel(request, byTag.id, false);
    return { page: byTag, created: false };
  }
  const byTitle = await findPageByTitle(request, confluence.spaceId, input.title);
  if (byTitle !== null) {
    await ensurePageProperty(request, byTitle.id, input.tag, false);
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
  const page: ExistingPage = {
    id: pageId,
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
  linkedPageIds: Set<string>,
  seedKey: string,
  title: string,
  page: ExistingPage,
  fallbackBaseUrl: string | null,
): Promise<void> => {
  if (linkedPageIds.has(page.id)) return;
  await sendOk(
    request,
    {
      product: 'jira',
      as: 'app',
      method: 'POST',
      route: route`/rest/api/3/issue/${mainIssueKey}/remotelink`,
      body: {
        globalId: `breakoutbubble:seed:${seedKey}:pageId=${page.id}`,
        object: {
          url: pageUrlOf(page.id, page.baseUrl ?? fallbackBaseUrl, page.webui),
          title,
        },
      },
    },
    'jira-remotelink-create',
  );
  linkedPageIds.add(page.id);
};

const seedScenario = async (
  request: SeedRequest,
  target: JiraTarget,
  confluence: ConfluenceProbe,
  scenario: Scenario,
): Promise<ScenarioSetupView> => {
  const personaIds = Object.keys(scenario.personas) as PersonaId[];
  const hasConfluence = confluence.status === 'connected' && confluence.spaceId !== null;
  const [issuesBySeedKey, pagesBySeedKey] = await Promise.all([
    searchScenarioIssues(request, scenario.id),
    hasConfluence
      ? searchScenarioPages(request, scenario.id)
      : Promise.resolve(new Map<string, ExistingPage>()),
  ]);
  const commentsBySeedKey = await searchScenarioComments(request, scenario.id, issuesBySeedKey);

  let created = 0;
  let unchanged = 0;

  let mainIssue = issuesBySeedKey.get(scenario.workItem.seedKey);
  if (mainIssue !== undefined) {
    unchanged += 1;
  } else {
    mainIssue = await createIssue(request, target, {
      issueType: scenario.workItem.issueType,
      summary: scenario.workItem.summary,
      description: scenario.workItem.description,
      tag: {
        scenarioId: scenario.id,
        seedKey: scenario.workItem.seedKey,
        persona: null,
        readers: personaIds,
      },
    });
    issuesBySeedKey.set(scenario.workItem.seedKey, mainIssue);
    created += 1;
  }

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

  const [linkedPageIds, childOutcomes] = await Promise.all([
    hasConfluence && pageObjects.some((page) => page.linkedToWorkItem)
      ? readRemoteLinkedPageIds(request, mainIssue.key)
      : Promise.resolve(new Set<string>()),
    Promise.all(
      workItemObjects.map(async (object) => {
        const existing = issuesBySeedKey.get(object.seedKey);
        if (existing !== undefined) {
          if (object.linkedToWorkItem) await ensureIssueLink(request, target, mainIssue, existing);
          return { seedKey: object.seedKey, issue: existing, created: false };
        }
        const issue = await createIssue(request, target, {
          issueType: 'Task',
          summary: object.summary,
          description: object.description,
          tag: {
            scenarioId: scenario.id,
            seedKey: object.seedKey,
            persona: object.persona,
            readers: object.readers,
          },
        });
        if (object.linkedToWorkItem) await ensureIssueLink(request, target, mainIssue, issue);
        return { seedKey: object.seedKey, issue, created: true };
      }),
    ),
  ]);

  for (const outcome of childOutcomes) {
    issuesBySeedKey.set(outcome.seedKey, outcome.issue);
    if (outcome.created) created += 1;
    else unchanged += 1;
  }

  const commentOutcomes = await Promise.all(
    commentObjects.map(async (object) => {
      if (commentsBySeedKey.has(object.seedKey)) return false;
      const parent = issuesBySeedKey.get(object.onIssue);
      if (parent === undefined) throw new SeedError(`missing-comment-parent-${object.onIssue}`);
      // GOTCHA(jira-rest): keeping seeded private comment isolation in `SeedTag.readers` avoids
      // role-visibility blocks that hide comments from `asApp()` and would break re-seed idempotency.
      await sendOk(
        request,
        {
          product: 'jira',
          as: 'app',
          method: 'POST',
          route: route`/rest/api/3/issue/${parent.key}/comment`,
          body: {
            body: adfDocument(object.body),
            properties: [
              {
                key: seedTagKey,
                value: {
                  scenarioId: scenario.id,
                  seedKey: object.seedKey,
                  persona: object.persona,
                  readers: object.readers,
                } satisfies SeedTag,
              },
            ],
          },
        },
        'jira-create-comment',
      );
      return true;
    }),
  );
  for (const wasCreated of commentOutcomes) {
    if (wasCreated) created += 1;
    else unchanged += 1;
  }

  if (confluence.status === 'connected' && confluence.spaceId !== null) {
    const connected = { ...confluence, spaceId: confluence.spaceId };
    const [pageOutcomes, cardOutcomes] = await Promise.all([
      Promise.all(
        pageObjects.map(async (object) => {
          const outcome = await ensurePage(request, connected, pagesBySeedKey, {
            title: object.title,
            body: object.body,
            tag: {
              scenarioId: scenario.id,
              seedKey: object.seedKey,
              persona: object.persona,
              readers: object.readers,
            },
            isCard: false,
          });
          if (object.linkedToWorkItem) {
            await ensureRemoteLink(
              request,
              mainIssue.key,
              linkedPageIds,
              object.seedKey,
              object.title,
              outcome.page,
              connected.baseUrl,
            );
          }
          return outcome.created;
        }),
      ),
      Promise.all(
        personaIds.map(async (persona) => {
          const card = scenario.personas[persona].card;
          const outcome = await ensurePage(request, connected, pagesBySeedKey, {
            title: card.title,
            body: card.body,
            tag: {
              scenarioId: scenario.id,
              seedKey: card.seedKey,
              persona,
              readers: [persona],
            },
            isCard: true,
          });
          return outcome.created;
        }),
      ),
    ]);
    for (const wasCreated of [...pageOutcomes, ...cardOutcomes]) {
      if (wasCreated) created += 1;
      else unchanged += 1;
    }
  }

  return {
    scenarioId: scenario.id,
    title: scenario.title,
    workItemKey: mainIssue.key,
    created,
    unchanged,
  };
};

/** Idempotently seeds every scenario's Jira work items, comments, Confluence pages, tags and card labels. */
export const seedDemo = async (input: SeedDemoInput): Promise<SeedDemoResult> => {
  const [target, confluence] = await Promise.all([
    resolveJiraTarget(input.request, input.preferredProjectKey ?? preferredProject),
    ensureConfluenceSpace(input.request, input.logger),
  ]);
  const results = await Promise.all(
    input.scenarios.map((scenario) => seedScenario(input.request, target, confluence, scenario)),
  );
  const createdTotal = results.reduce((sum, row) => sum + row.created, 0);
  input.logger.info('seed.completed', {
    status: confluence.status,
    count: createdTotal,
  });
  return {
    ranAt: input.now,
    confluence: confluence.status,
    scenarios: results,
  };
};
