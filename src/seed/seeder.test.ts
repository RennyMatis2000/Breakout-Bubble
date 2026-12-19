import { describe, expect, it } from 'vitest';
import { cardLabel, seedTagKey } from '../domain';
import type { Scenario, ScenarioId, SeedTag } from '../domain';
import { createLensReads } from '../lens';
import { createLogger } from '../log';
import type { SeedCall, SeedRequest } from './rest';
import { SeedError, storageHtml } from './rest';
import { scenarios } from './scenarios';
import { checkCanSetUp, checkConfluence, createMemorySeedRegistry, seedDemo } from './seeder';

interface FakeIssue {
  readonly id: string;
  readonly key: string;
  readonly issueType: string;
  readonly summary: string;
  readonly description: unknown;
  tag: SeedTag | null;
  readonly linkedKeys: Set<string>;
  readonly commentIds: string[];
  readonly remoteLinks: {
    readonly globalId: string;
    url: string;
    title: string;
  }[];
}

interface FakeComment {
  readonly id: string;
  readonly issueKey: string;
  readonly issueId: string;
  readonly body: unknown;
  tag: SeedTag | null;
}

interface FakePage {
  readonly id: string;
  readonly spaceId: string;
  readonly title: string;
  readonly authorId: string;
  readonly status?: string;
  readonly body: string;
  readonly properties: Map<string, { readonly id: string; value: unknown; version: number }>;
  readonly labels: Set<string>;
}

interface FakeSiteOptions {
  readonly projects?: readonly {
    readonly key: string;
    readonly archived?: boolean;
    readonly issueTypes?: readonly { readonly name: string; readonly subtask?: boolean }[];
  }[];
  readonly confluenceMode?: 'connected' | 'empty-spaces' | 'absent-404' | 'error-500' | 'reject';
  readonly confluenceSearchStatus?: number;
  readonly failPageCreateTitle?: string;
  readonly failPagePropertyOnceTitle?: string;
  readonly linkTypesStatus?: number;
  readonly linkTypes?: readonly string[];
  readonly isAdmin?: boolean;
  readonly hideFromCql?: boolean;
  readonly hideFromJql?: boolean;
  readonly omitConfluenceBase?: boolean;
  readonly omitProjectSelf?: boolean;
  readonly jqlCommentCap?: number;
  readonly commentPageSize?: number;
  readonly commentTotalOverride?: number;
  readonly labelPageSize?: number;
  readonly createIssueGate?: () => Promise<void>;
  readonly spaceCreateStatus?: number;
  readonly spaces?: readonly {
    readonly id: string;
    readonly key: string;
    readonly name: string;
    readonly type: string;
    readonly status: string;
  }[];
}

const appAccountId = 'acc-forge-app';

const routeOf = (call: SeedCall): { readonly path: string; readonly query: URLSearchParams } => {
  const raw = String(call.route.value);
  const [path = '', search = ''] = raw.split('?');
  return { path, query: new URLSearchParams(search) };
};

const createFakeSite = (options: FakeSiteOptions = {}) => {
  const projects = options.projects ?? [
    {
      key: 'KAN',
      issueTypes: [
        { name: 'Story', subtask: false },
        { name: 'Task', subtask: false },
        { name: 'Sub-task', subtask: true },
      ],
    },
  ];
  const confluenceMode = options.confluenceMode ?? 'connected';
  const isAdmin = options.isAdmin ?? true;
  const issues = new Map<string, FakeIssue>();
  const comments = new Map<string, FakeComment>();
  const pages = new Map<string, FakePage>();
  const spaces: {
    readonly id: string;
    readonly key: string;
    readonly name: string;
    readonly type: string;
    readonly status: string;
  }[] =
    options.spaces !== undefined
      ? [...options.spaces]
      : confluenceMode === 'connected'
        ? [{ id: '100', key: 'BBDEMO', name: 'Breakout Bubble', type: 'global', status: 'current' }]
        : [];
  const calls: { readonly method: string; readonly product: string; readonly path: string }[] = [];
  const reconcileCalls: (readonly number[])[] = [];
  let nextIssue = 1;
  let nextComment = 1000;
  let nextPage = 5000;
  let nextProp = 9000;
  let hideFromCql = options.hideFromCql ?? false;
  let hideFromJql = options.hideFromJql ?? false;
  let failedPropertyOnce = false;

  const base = 'https://bb-jim-dev.atlassian.net/wiki';
  const baseLinks = () => (options.omitConfluenceBase === true ? {} : { base });

  const findIssue = (idOrKey: string): FakeIssue | undefined =>
    issues.get(idOrKey) ?? [...issues.values()].find((issue) => issue.id === idOrKey);

  const request: SeedRequest = async (call) => {
    const { path, query } = routeOf(call);
    calls.push({ method: call.method, product: call.product, path });

    if (call.product === 'confluence') {
      if (confluenceMode === 'reject') throw new Error('network-blocked');
      if (confluenceMode === 'absent-404') return { status: 404, body: null };
      if (confluenceMode === 'error-500') return { status: 500, body: null };

      if (call.method === 'GET' && path === '/wiki/api/v2/spaces') {
        const keys = query.get('keys')?.split(',');
        const type = query.get('type');
        const results = spaces.filter(
          (space) =>
            (keys === undefined || keys.includes(space.key)) &&
            (type === null || space.type === type),
        );
        return { status: 200, body: { results, _links: baseLinks() } };
      }
      if (call.method === 'POST' && path === '/wiki/api/v2/spaces') {
        if (options.spaceCreateStatus !== undefined) {
          return { status: options.spaceCreateStatus, body: null };
        }
        const body = call.body as { readonly key: string; readonly name: string };
        const created = {
          id: '200',
          key: body.key,
          name: body.name,
          type: 'global',
          status: 'current',
        };
        spaces.push(created);
        return { status: 200, body: { ...created, _links: baseLinks() } };
      }
      if (call.method === 'GET' && path === '/wiki/rest/api/content/search') {
        if (options.confluenceSearchStatus !== undefined) {
          return { status: options.confluenceSearchStatus, body: null };
        }
        const cql = query.get('cql') ?? '';
        const scenarioMatch = /breakoutbubble_scenario = "([^"]+)"/.exec(cql);
        const idListMatch = /id in \(([^)]+)\)/.exec(cql);
        const matched = [...pages.values()].filter((page) => {
          if (idListMatch?.[1] !== undefined) {
            return idListMatch[1].split(',').includes(page.id);
          }
          if (hideFromCql) return false;
          const tag = page.properties.get(seedTagKey)?.value as SeedTag | undefined;
          return scenarioMatch !== null && tag?.scenarioId === scenarioMatch[1];
        });
        return {
          status: 200,
          body: {
            results: matched.map((page) => ({
              id: page.id,
              type: 'page',
              title: page.title,
              body: { storage: { value: page.body } },
              _links: { webui: `/spaces/KAN/pages/${page.id}` },
              metadata: {
                properties: page.properties.has(seedTagKey)
                  ? { [seedTagKey]: { value: page.properties.get(seedTagKey)?.value } }
                  : {},
              },
            })),
            _links: baseLinks(),
          },
        };
      }
      const spacePagesMatch = /^\/wiki\/api\/v2\/spaces\/([^/]+)\/pages$/.exec(path);
      if (call.method === 'GET' && spacePagesMatch?.[1] !== undefined) {
        const title = query.get('title');
        const withStorage = query.get('body-format') === 'storage';
        const matched = [...pages.values()].filter(
          (page) =>
            page.spaceId === spacePagesMatch[1] &&
            page.title === title &&
            (page.status ?? 'current') === 'current',
        );
        return {
          status: 200,
          body: {
            results: matched.map((page) => ({
              id: page.id,
              status: page.status ?? 'current',
              title: page.title,
              authorId: page.authorId,
              body: withStorage ? { storage: { value: page.body } } : {},
              _links: { webui: `/spaces/KAN/pages/${page.id}` },
            })),
            _links: baseLinks(),
          },
        };
      }
      const pageByIdMatch = /^\/wiki\/api\/v2\/pages\/([^/]+)$/.exec(path);
      if (call.method === 'GET' && pageByIdMatch?.[1] !== undefined) {
        const page = pages.get(pageByIdMatch[1]);
        if (page === undefined) return { status: 404, body: null };
        const withStorage = query.get('body-format') === 'storage';
        return {
          status: 200,
          body: {
            id: page.id,
            status: page.status ?? 'current',
            title: page.title,
            authorId: page.authorId,
            body: withStorage ? { storage: { value: page.body } } : {},
            _links: { ...baseLinks(), webui: `/spaces/KAN/pages/${page.id}` },
          },
        };
      }
      if (call.method === 'POST' && path === '/wiki/api/v2/pages') {
        const body = call.body as {
          readonly spaceId: string;
          readonly title: string;
          readonly body: { readonly value: string };
        };
        if (options.failPageCreateTitle === body.title) {
          return { status: 500, body: { message: 'injected failure' } };
        }
        const duplicate = [...pages.values()].some(
          (page) => page.spaceId === body.spaceId && page.title === body.title,
        );
        if (duplicate) return { status: 400, body: { message: 'duplicate title' } };
        const id = String(nextPage++);
        pages.set(id, {
          id,
          spaceId: body.spaceId,
          title: body.title,
          authorId: appAccountId,
          status: 'current',
          body: body.body.value,
          properties: new Map(),
          labels: new Set(),
        });
        return {
          status: 200,
          body: {
            id,
            title: body.title,
            authorId: appAccountId,
            _links: { ...baseLinks(), webui: `/spaces/KAN/pages/${id}` },
          },
        };
      }
      const propMatch = /^\/wiki\/api\/v2\/pages\/([^/]+)\/properties$/.exec(path);
      if (propMatch?.[1] !== undefined) {
        const page = pages.get(propMatch[1]);
        if (page === undefined) return { status: 404, body: null };
        if (call.method === 'GET') {
          const key = query.get('key');
          const entry = key === null ? undefined : page.properties.get(key);
          return {
            status: 200,
            body: {
              results:
                entry === undefined
                  ? []
                  : [{ id: entry.id, key, value: entry.value, version: { number: entry.version } }],
            },
          };
        }
        if (call.method === 'POST') {
          if (
            options.failPagePropertyOnceTitle !== undefined &&
            page.title === options.failPagePropertyOnceTitle &&
            !failedPropertyOnce
          ) {
            failedPropertyOnce = true;
            return { status: 500, body: null };
          }
          const body = call.body as { readonly key: string; readonly value: unknown };
          const id = String(nextProp++);
          page.properties.set(body.key, { id, value: body.value, version: 1 });
          return { status: 200, body: { id, key: body.key, value: body.value } };
        }
      }
      const propUpdateMatch = /^\/wiki\/api\/v2\/pages\/([^/]+)\/properties\/([^/]+)$/.exec(path);
      if (call.method === 'PUT' && propUpdateMatch?.[1] !== undefined) {
        const page = pages.get(propUpdateMatch[1]);
        if (page === undefined) return { status: 404, body: null };
        const body = call.body as {
          readonly key: string;
          readonly value: unknown;
          readonly version: { readonly number: number };
        };
        const current = page.properties.get(body.key);
        if (current === undefined) return { status: 404, body: null };
        current.value = body.value;
        current.version = body.version.number;
        return { status: 200, body: current };
      }
      const v2LabelMatch = /^\/wiki\/api\/v2\/pages\/([^/]+)\/labels$/.exec(path);
      if (call.method === 'GET' && v2LabelMatch?.[1] !== undefined) {
        const page = pages.get(v2LabelMatch[1]);
        if (page === undefined) return { status: 404, body: null };
        const all = [...page.labels];
        const offset = Number(query.get('cursor') ?? '0');
        const step = options.labelPageSize ?? Number(query.get('limit') ?? '100');
        const slice = all.slice(offset, offset + step);
        const nextOffset = offset + slice.length;
        return {
          status: 200,
          body: {
            results: slice.map((name, index) => ({
              id: String(offset + index + 1),
              name,
              prefix: 'global',
            })),
            _links:
              nextOffset < all.length
                ? {
                    ...baseLinks(),
                    next: `/wiki/api/v2/pages/${page.id}/labels?cursor=${String(nextOffset)}`,
                  }
                : baseLinks(),
          },
        };
      }
      const v1LabelMatch = /^\/wiki\/rest\/api\/content\/([^/]+)\/label$/.exec(path);
      if (v1LabelMatch?.[1] !== undefined) {
        if (call.method === 'GET') {
          return { status: 410, body: { message: 'retired endpoint' } };
        }
        const page = pages.get(v1LabelMatch[1]);
        if (page === undefined) return { status: 404, body: null };
        if (call.method === 'POST') {
          const entries = call.body as readonly { readonly name: string }[];
          for (const entry of entries) page.labels.add(entry.name);
          return { status: 200, body: { results: entries } };
        }
      }
      return { status: 404, body: null };
    }

    if (call.method === 'GET' && path === '/rest/api/3/mypermissions') {
      return {
        status: 200,
        body: { permissions: { ADMINISTER: { havePermission: isAdmin } } },
      };
    }
    if (call.method === 'GET' && path === '/rest/api/3/myself') {
      return {
        status: 200,
        body:
          call.as === 'app'
            ? { accountId: appAccountId, displayName: 'Breakout Bubble' }
            : { accountId: 'acc-admin', displayName: 'Jim' },
      };
    }
    if (call.method === 'GET' && path === '/rest/api/3/project/search') {
      return { status: 200, body: { values: projects } };
    }
    const projectMatch = /^\/rest\/api\/3\/project\/([^/]+)$/.exec(path);
    if (call.method === 'GET' && projectMatch?.[1] !== undefined) {
      const found = projects.find((project) => project.key === projectMatch[1]);
      return found === undefined
        ? { status: 404, body: null }
        : {
            status: 200,
            body: {
              key: found.key,
              ...(options.omitProjectSelf === true
                ? {}
                : { self: `https://bb-jim-dev.atlassian.net/rest/api/3/project/10000` }),
              issueTypes: found.issueTypes ?? [],
            },
          };
    }
    if (call.method === 'GET' && path === '/rest/api/3/issueLinkType') {
      if (options.linkTypesStatus !== undefined) {
        return { status: options.linkTypesStatus, body: null };
      }
      const names = options.linkTypes ?? ['Blocks', 'Relates'];
      return {
        status: 200,
        body: { issueLinkTypes: names.map((name) => ({ name })) },
      };
    }
    if (call.method === 'POST' && path === '/rest/api/3/search/jql') {
      const body = call.body as {
        readonly jql: string;
        readonly reconcileIssues?: readonly number[];
      };
      if (body.reconcileIssues !== undefined) reconcileCalls.push(body.reconcileIssues);
      if (hideFromJql) {
        return { status: 200, body: { isLast: true, issues: [] } };
      }
      const scenarioMatch = /breakoutbubble_scenario = "([^"]+)"/.exec(body.jql);
      const matched = [...issues.values()].filter(
        (issue) => scenarioMatch !== null && issue.tag?.scenarioId === scenarioMatch[1],
      );
      const cap = options.jqlCommentCap;
      return {
        status: 200,
        body: {
          isLast: true,
          issues: matched.map((issue) => ({
            id: issue.id,
            key: issue.key,
            fields: {
              summary: issue.summary,
              description: issue.description,
              issuelinks: [...issue.linkedKeys].map((key) => ({ outwardIssue: { key } })),
              comment: {
                total: options.commentTotalOverride ?? issue.commentIds.length,
                comments: (cap === undefined
                  ? issue.commentIds
                  : issue.commentIds.slice(0, cap)
                ).map((id) => ({ id })),
              },
            },
            properties: issue.tag === null ? {} : { [seedTagKey]: issue.tag },
          })),
        },
      };
    }
    if (call.method === 'POST' && path === '/rest/api/3/issue/bulkfetch') {
      const body = call.body as { readonly issueIdsOrKeys: readonly string[] };
      return {
        status: 200,
        body: {
          issues: body.issueIdsOrKeys.flatMap((key) => {
            const issue = findIssue(key);
            return issue === undefined
              ? []
              : [
                  {
                    id: issue.id,
                    key: issue.key,
                    fields: { summary: issue.summary, description: issue.description },
                  },
                ];
          }),
        },
      };
    }
    if (call.method === 'POST' && path === '/rest/api/3/issue') {
      if (options.createIssueGate !== undefined) await options.createIssueGate();
      const body = call.body as {
        readonly fields: {
          readonly project: { readonly key: string };
          readonly issuetype: { readonly name: string };
          readonly summary: string;
          readonly description: unknown;
        };
        readonly properties?: readonly { readonly key: string; readonly value: SeedTag }[];
      };
      const id = String(10_000 + nextIssue);
      const key = `${body.fields.project.key}-${String(nextIssue++)}`;
      const tag = body.properties?.find((prop) => prop.key === seedTagKey)?.value ?? null;
      issues.set(key, {
        id,
        key,
        issueType: body.fields.issuetype.name,
        summary: body.fields.summary,
        description: body.fields.description,
        tag,
        linkedKeys: new Set(),
        commentIds: [],
        remoteLinks: [],
      });
      return { status: 201, body: { id, key } };
    }
    if (call.method === 'POST' && path === '/rest/api/3/issueLink') {
      const body = call.body as {
        readonly inwardIssue: { readonly key: string };
        readonly outwardIssue: { readonly key: string };
      };
      const inward = issues.get(body.inwardIssue.key);
      const outward = issues.get(body.outwardIssue.key);
      inward?.linkedKeys.add(body.outwardIssue.key);
      outward?.linkedKeys.add(body.inwardIssue.key);
      return { status: 201, body: null };
    }
    const commentCreateMatch = /^\/rest\/api\/3\/issue\/([^/]+)\/comment$/.exec(path);
    if (call.method === 'GET' && commentCreateMatch?.[1] !== undefined) {
      const parent = findIssue(commentCreateMatch[1]);
      if (parent === undefined) return { status: 404, body: null };
      const startAt = Number(query.get('startAt') ?? '0');
      const step = options.commentPageSize ?? Number(query.get('maxResults') ?? '100');
      const slice = parent.commentIds.slice(startAt, startAt + step);
      return {
        status: 200,
        body: {
          startAt,
          total: options.commentTotalOverride ?? parent.commentIds.length,
          comments: slice.map((id) => ({ id })),
        },
      };
    }
    if (call.method === 'POST' && commentCreateMatch?.[1] !== undefined) {
      const parent = findIssue(commentCreateMatch[1]);
      if (parent === undefined) return { status: 404, body: null };
      const body = call.body as {
        readonly body: unknown;
        readonly properties?: readonly { readonly key: string; readonly value: SeedTag }[];
      };
      const id = String(nextComment++);
      const tag = body.properties?.find((prop) => prop.key === seedTagKey)?.value ?? null;
      comments.set(id, { id, issueKey: parent.key, issueId: parent.id, body: body.body, tag });
      parent.commentIds.push(id);
      return { status: 201, body: { id } };
    }
    const commentPropMatch = /^\/rest\/api\/3\/comment\/([^/]+)\/properties\/([^/]+)$/.exec(path);
    if (
      call.method === 'PUT' &&
      commentPropMatch?.[1] !== undefined &&
      commentPropMatch[2] === seedTagKey
    ) {
      const comment = comments.get(commentPropMatch[1]);
      if (comment === undefined) return { status: 404, body: null };
      comment.tag = call.body as SeedTag;
      return { status: 200, body: null };
    }
    if (call.method === 'POST' && path === '/rest/api/3/comment/list') {
      const body = call.body as { readonly ids: readonly number[] };
      const values = body.ids.flatMap((numeric) => {
        const entry = comments.get(String(numeric));
        return entry === undefined
          ? []
          : [
              {
                id: entry.id,
                self: `https://bb-jim-dev.atlassian.net/rest/api/3/issue/${entry.issueId}/comment/${entry.id}`,
                body: entry.body,
                properties: entry.tag === null ? [] : [{ key: seedTagKey, value: entry.tag }],
              },
            ];
      });
      return { status: 200, body: { startAt: 0, isLast: true, values } };
    }
    const remoteLinkMatch = /^\/rest\/api\/3\/issue\/([^/]+)\/remotelink$/.exec(path);
    if (remoteLinkMatch?.[1] !== undefined) {
      const issue = findIssue(remoteLinkMatch[1]);
      if (issue === undefined) return { status: 404, body: null };
      if (call.method === 'GET') {
        return {
          status: 200,
          body: issue.remoteLinks.map((link) => ({
            globalId: link.globalId,
            object: { url: link.url, title: link.title },
          })),
        };
      }
      if (call.method === 'POST') {
        const body = call.body as {
          readonly globalId: string;
          readonly object: { readonly url: string; readonly title: string };
        };
        const existing = issue.remoteLinks.find((link) => link.globalId === body.globalId);
        if (existing !== undefined) {
          existing.url = body.object.url;
          existing.title = body.object.title;
          return { status: 200, body: { id: 1 } };
        }
        issue.remoteLinks.push({
          globalId: body.globalId,
          url: body.object.url,
          title: body.object.title,
        });
        return { status: 201, body: { id: issue.remoteLinks.length } };
      }
    }
    const issuePropMatch = /^\/rest\/api\/3\/issue\/([^/]+)\/properties\/([^/]+)$/.exec(path);
    if (
      call.method === 'PUT' &&
      issuePropMatch?.[1] !== undefined &&
      issuePropMatch[2] === seedTagKey
    ) {
      const issue = findIssue(issuePropMatch[1]);
      if (issue === undefined) return { status: 404, body: null };
      issue.tag = call.body as SeedTag;
      return { status: 200, body: null };
    }
    const issueGetMatch = /^\/rest\/api\/3\/issue\/([^/]+)$/.exec(path);
    if (call.method === 'GET' && issueGetMatch?.[1] !== undefined) {
      const issue = findIssue(issueGetMatch[1]);
      if (issue === undefined) return { status: 404, body: null };
      const cap = options.jqlCommentCap;
      return {
        status: 200,
        body: {
          id: issue.id,
          key: issue.key,
          fields: {
            summary: issue.summary,
            description: issue.description,
            assignee: null,
            issuelinks: [...issue.linkedKeys].map((key) => ({ outwardIssue: { key } })),
            comment: {
              total: options.commentTotalOverride ?? issue.commentIds.length,
              comments: (cap === undefined ? issue.commentIds : issue.commentIds.slice(0, cap)).map(
                (id) => ({ id }),
              ),
            },
            subtasks: [],
            parent: null,
          },
          properties: issue.tag === null ? {} : { [seedTagKey]: issue.tag },
        },
      };
    }
    return { status: 404, body: null };
  };

  return {
    request,
    issues,
    comments,
    pages,
    spaces,
    calls,
    reconcileCalls,
    setHideFromCql: (next: boolean) => {
      hideFromCql = next;
    },
    setHideFromJql: (next: boolean) => {
      hideFromJql = next;
    },
    writeCalls: () =>
      calls.filter(
        (entry) =>
          (entry.method === 'POST' || entry.method === 'PUT') &&
          entry.path !== '/rest/api/3/search/jql' &&
          entry.path !== '/rest/api/3/comment/list' &&
          entry.path !== '/rest/api/3/issue/bulkfetch',
      ),
  };
};

const silentLogger = () => createLogger(() => undefined);

const captureLogger = () => {
  const lines: string[] = [];
  const logger = createLogger((_, line) => {
    lines.push(line);
  });
  return { logger, lines };
};

const syncScenario = scenarios[0] as Scenario;
const apiScenario = scenarios[1] as Scenario;

describe('seedDemo', () => {
  it('creates all three scenarios on the first run and makes zero writes on the second run via v2 label reads', async () => {
    const site = createFakeSite();
    const first = await seedDemo({
      request: site.request,
      scenarios,
      logger: silentLogger(),
      now: '2026-12-06T03:00:00.000Z',
    });

    expect(first.confluence).toBe('connected');
    expect(first.scenarios).toHaveLength(3);
    for (const row of first.scenarios) {
      expect(row.workItemKey).toMatch(/^KAN-\d+$/);
      expect(row.created).toBe(10);
      expect(row.unchanged).toBe(0);
    }
    expect(site.issues.size).toBe(6);
    expect(site.comments.size).toBe(4);
    expect(site.pages.size).toBe(20);

    const labelledCards = [...site.pages.values()].filter((page) => page.labels.has(cardLabel));
    expect(labelledCards).toHaveLength(6);

    const writesBeforeSecond = site.writeCalls().length;
    const second = await seedDemo({
      request: site.request,
      scenarios,
      logger: silentLogger(),
      now: '2026-12-06T03:01:00.000Z',
    });

    expect(site.writeCalls()).toHaveLength(writesBeforeSecond);
    expect(
      site.calls.some(
        (entry) =>
          entry.method === 'GET' && /^\/wiki\/rest\/api\/content\/[^/]+\/label$/.test(entry.path),
      ),
    ).toBe(false);
    expect(
      site.calls.filter(
        (entry) =>
          entry.method === 'GET' && /^\/wiki\/api\/v2\/pages\/[^/]+\/labels$/.test(entry.path),
      ),
    ).toHaveLength(6);
    for (const row of second.scenarios) {
      expect(row.created).toBe(0);
      expect(row.unchanged).toBe(10);
    }
    expect(second.scenarios.map((row) => row.workItemKey)).toEqual(
      first.scenarios.map((row) => row.workItemKey),
    );
  });

  it('follows Confluence v2 label pagination before deciding whether to POST the card label', async () => {
    const site = createFakeSite({ labelPageSize: 1 });
    await seedDemo({
      request: site.request,
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:00:00.000Z',
    });
    const alexCard = [...site.pages.values()].find((page) => page.title === "Alex's agent card");
    if (alexCard === undefined) throw new Error('missing alex card');
    alexCard.labels.clear();
    alexCard.labels.add('alpha');
    alexCard.labels.add('beta');
    alexCard.labels.add(cardLabel);

    const writesBefore = site.writeCalls().length;
    const rerun = await seedDemo({
      request: site.request,
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:01:00.000Z',
    });
    expect(rerun.confluence).toBe('connected');
    expect(site.writeCalls()).toHaveLength(writesBefore);
    const labelGets = site.calls.filter(
      (entry) =>
        entry.method === 'GET' && entry.path === `/wiki/api/v2/pages/${alexCard.id}/labels`,
    );
    expect(labelGets).toHaveLength(3);
  });

  it('avoids duplicates on stale JQL/CQL search after success by verifying remembered IDs directly and sending reconcileIssues', async () => {
    const site = createFakeSite();
    const sharedRegistry = createMemorySeedRegistry();
    const first = await seedDemo({
      request: (call) => site.request(call),
      registry: sharedRegistry,
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:00:00.000Z',
    });
    expect(first.scenarios[0]?.created).toBe(10);
    const writesAfterFirst = site.writeCalls().length;

    site.setHideFromJql(true);
    site.setHideFromCql(true);

    const second = await seedDemo({
      request: (call) => site.request(call),
      registry: sharedRegistry,
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:00:05.000Z',
    });
    expect(second.confluence).toBe('connected');
    expect(second.scenarios[0]?.workItemKey).toBe(first.scenarios[0]?.workItemKey);
    expect(second.scenarios[0]?.created).toBe(0);
    expect(second.scenarios[0]?.unchanged).toBe(10);
    expect(site.writeCalls()).toHaveLength(writesAfterFirst);
    expect(site.issues.size).toBe(2);
    expect(site.comments.size).toBe(1);
    expect(site.pages.size).toBe(7);
    expect(site.reconcileCalls.some((ids) => ids.length === 2)).toBe(true);

    const mainKey = first.scenarios[0]?.workItemKey ?? '';
    site.issues.delete(mainKey);
    const recreated = await seedDemo({
      request: (call) => site.request(call),
      registry: sharedRegistry,
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:02:00.000Z',
    });
    expect(recreated.scenarios[0]?.created).toBe(1);
    expect(recreated.scenarios[0]?.workItemKey).not.toBe(mainKey);
  });

  it('serializes overlapping invocations per installation so concurrent runs converge without duplicate issues', async () => {
    let releaseFirst: (() => void) | undefined;
    let markEntered: (() => void) | undefined;
    const entered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    let firstBlocked = false;
    const gate = () => {
      if (firstBlocked) return Promise.resolve();
      firstBlocked = true;
      markEntered?.();
      return new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
    };
    const site = createFakeSite({ hideFromJql: true, hideFromCql: true, createIssueGate: gate });

    const runA = seedDemo({
      request: site.request,
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:00:00.000Z',
    });
    const runB = seedDemo({
      request: site.request,
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:00:01.000Z',
    });
    await entered;
    expect(
      site.calls.filter((call) => call.method === 'POST' && call.path === '/rest/api/3/issue'),
    ).toHaveLength(1);
    releaseFirst?.();

    const [first, second] = await Promise.all([runA, runB]);
    expect(first.scenarios[0]?.created).toBe(10);
    expect(second.scenarios[0]?.created).toBe(0);
    expect(second.scenarios[0]?.unchanged).toBe(10);
    expect(second.scenarios[0]?.workItemKey).toBe(first.scenarios[0]?.workItemKey);
    expect(site.issues.size).toBe(2);
    expect(site.comments.size).toBe(1);
    expect(site.pages.size).toBe(7);
  });

  it('produces tagged objects that PersonaLensSource reads cleanly including owner-shareable api-pentest-private', async () => {
    const site = createFakeSite();
    const seeded = await seedDemo({
      request: site.request,
      scenarios,
      logger: silentLogger(),
      now: '2026-12-06T03:00:00.000Z',
    });

    const lens = createLensReads({
      request: (call) => site.request(call),
      scenarios,
      logger: silentLogger(),
    });
    const byId = new Map<ScenarioId, string>(
      seeded.scenarios.map((row) => [row.scenarioId, row.workItemKey ?? '']),
    );

    const opened = await lens.readForOpen({
      workItemKey: byId.get('settings-sync') ?? '',
      initiator: 'acc-admin',
      other: { kind: 'persona', persona: 'sam' },
    });

    expect(opened.kind).toBe('demo');
    if (opened.kind !== 'demo') return;
    expect(opened.scenarioId).toBe('settings-sync');
    expect(opened.workItem.seedKey).toBe('sync-1');
    expect(opened.initiator.lens.cardStatus).toBe('present');
    expect(opened.other.lens.cardStatus).toBe('present');
    expect(opened.initiator.lens.objects[0]?.kind).toBe('card');
    expect(opened.other.lens.objects[0]?.kind).toBe('card');

    const alexSeedKeys = opened.initiator.lens.objects.map((object) => object.seedKey);
    const samSeedKeys = opened.other.lens.objects.map((object) => object.seedKey);
    expect(alexSeedKeys).toEqual(
      expect.arrayContaining([
        'sync-alex-card',
        'sync-prd',
        'sync-enterprise-commit',
        'sync-retro-private',
      ]),
    );
    expect(samSeedKeys).toEqual(
      expect.arrayContaining([
        'sync-sam-card',
        'sync-conflict-notes',
        'sync-load-ticket',
        'sync-load-comment',
        'sync-cost',
      ]),
    );

    const samCostId = opened.other.lens.objects.find(
      (object) => object.seedKey === 'sync-cost',
    )?.objectId;
    expect(samCostId).toBeDefined();
    expect(opened.other.readableByOther).not.toContain(samCostId);
    const alexPrivateId = opened.initiator.lens.objects.find(
      (object) => object.seedKey === 'sync-retro-private',
    )?.objectId;
    expect(alexPrivateId).toBeDefined();
    expect(opened.initiator.readableByOther).not.toContain(alexPrivateId);

    const openedApi = await lens.readForOpen({
      workItemKey: byId.get('api-v1-retirement') ?? '',
      initiator: 'acc-admin',
      other: { kind: 'persona', persona: 'sam' },
    });
    expect(openedApi.kind).toBe('demo');
    if (openedApi.kind !== 'demo') return;
    const pentest = openedApi.other.lens.objects.find(
      (object) => object.seedKey === 'api-pentest-private',
    );
    expect(pentest).toBeDefined();
    expect(pentest?.restricted).toBe(false);
    expect(openedApi.other.readableByOther).not.toContain(pentest?.objectId);
    expect(
      openedApi.initiator.lens.objects.some((object) => object.seedKey === 'api-pentest-private'),
    ).toBe(false);
  });

  it('refuses to silently create an unrestricted comment when a scenario marks restricted: true', async () => {
    const site = createFakeSite();
    const restrictedScenario: Scenario = {
      ...apiScenario,
      objects: apiScenario.objects.map((object) =>
        object.kind === 'comment' && object.seedKey === 'api-pentest-private'
          ? { ...object, restricted: true }
          : object,
      ),
    };
    await expect(
      seedDemo({
        request: site.request,
        scenarios: [restrictedScenario],
        logger: silentLogger(),
        now: '2026-12-06T03:00:00.000Z',
      }),
    ).rejects.toMatchObject({ name: 'SeedError', code: 'jira-restricted-comment-unsupported' });
    expect(site.comments.size).toBe(0);
  });

  it('recovers a genuine interrupted Confluence create authored by the app with the expected seeded body', async () => {
    const site = createFakeSite({ hideFromCql: true });
    site.pages.set('777', {
      id: '777',
      spaceId: '100',
      title: "Alex's agent card",
      authorId: appAccountId,
      body: storageHtml(syncScenario.personas.alex.card.body),
      properties: new Map(),
      labels: new Set(),
    });

    const first = await seedDemo({
      request: site.request,
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:00:00.000Z',
    });

    expect(first.confluence).toBe('connected');
    expect(first.scenarios[0]?.created).toBe(9);
    expect(first.scenarios[0]?.unchanged).toBe(1);
    const adopted = site.pages.get('777');
    expect(adopted?.labels.has(cardLabel)).toBe(true);
    expect(adopted?.properties.get(seedTagKey)?.value).toEqual({
      scenarioId: 'settings-sync',
      seedKey: 'sync-alex-card',
      persona: 'alex',
      readers: ['alex'],
    });

    site.setHideFromCql(false);
    const second = await seedDemo({
      request: site.request,
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:01:00.000Z',
    });
    expect(second.scenarios[0]?.created).toBe(0);
    expect(second.scenarios[0]?.unchanged).toBe(10);
  });

  it('recovers an interrupted page create via remembered page ID when property creation failed on run 1', async () => {
    const site = createFakeSite({ failPagePropertyOnceTitle: "Alex's agent card" });
    const first = await seedDemo({
      request: site.request,
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:00:00.000Z',
    });
    expect(first.confluence).toBe('error');
    expect(site.pages.size).toBe(7);

    const second = await seedDemo({
      request: site.request,
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:01:00.000Z',
    });
    expect(second.confluence).toBe('connected');
    expect(site.pages.size).toBe(7);
    const alexCard = [...site.pages.values()].find((page) => page.title === "Alex's agent card");
    expect(alexCard?.labels.has(cardLabel)).toBe(true);
    expect(alexCard?.properties.has(seedTagKey)).toBe(true);
  });

  it('refuses to adopt an unrelated title-matched Confluence page and reports collision without touching it', async () => {
    const site = createFakeSite({ hideFromCql: true });
    site.pages.set('777', {
      id: '777',
      spaceId: '100',
      title: "Alex's agent card",
      authorId: 'acc-teammate',
      body: '<p>Existing draft</p>',
      properties: new Map(),
      labels: new Set(),
    });
    const { logger, lines } = captureLogger();

    const result = await seedDemo({
      request: site.request,
      scenarios: [syncScenario],
      logger,
      now: '2026-12-06T03:00:00.000Z',
    });

    expect(result.confluence).toBe('error');
    expect(result.scenarios[0]?.created).toBe(9);
    expect(result.scenarios[0]?.unchanged).toBe(0);
    const untouched = site.pages.get('777');
    expect(untouched?.body).toBe('<p>Existing draft</p>');
    expect(untouched?.properties.size).toBe(0);
    expect(untouched?.labels.size).toBe(0);
    expect(lines.some((line) => line.includes('confluence-page-title-collision'))).toBe(true);

    const humanSameBody = createFakeSite({ hideFromCql: true });
    humanSameBody.pages.set('888', {
      id: '888',
      spaceId: '100',
      title: "Alex's agent card",
      authorId: 'acc-teammate',
      body: storageHtml(syncScenario.personas.alex.card.body),
      properties: new Map(),
      labels: new Set(),
    });
    const humanResult = await seedDemo({
      request: humanSameBody.request,
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:00:00.000Z',
    });
    expect(humanResult.confluence).toBe('error');
    expect(humanSameBody.pages.get('888')?.properties.size).toBe(0);
  });

  it('isolates Confluence search and page-write failures so Jira setup finishes and reports completed counts', async () => {
    const searchFailed = createFakeSite({ confluenceSearchStatus: 403 });
    const searchResult = await seedDemo({
      request: searchFailed.request,
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:00:00.000Z',
    });
    expect(searchResult.confluence).toBe('error');
    expect(searchResult.scenarios[0]?.workItemKey).toBe('KAN-1');
    expect(searchResult.scenarios[0]?.created).toBe(3);
    expect(searchFailed.issues.size).toBe(2);
    expect(searchFailed.comments.size).toBe(1);

    const writeFailed = createFakeSite({
      failPageCreateTitle: 'Settings sync: product requirements',
    });
    const writeResult = await seedDemo({
      request: writeFailed.request,
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:00:00.000Z',
    });
    expect(writeResult.confluence).toBe('error');
    expect(writeResult.scenarios[0]?.workItemKey).toBe('KAN-1');
    expect(writeResult.scenarios[0]?.created).toBe(9);
    expect(writeFailed.issues.size).toBe(2);
    expect(writeFailed.comments.size).toBe(1);
    expect(writeFailed.pages.size).toBe(6);
  });

  it('degrades gracefully when Confluence is absent and seeds Jira items idempotently', async () => {
    const site = createFakeSite({ confluenceMode: 'absent-404' });
    const first = await seedDemo({
      request: site.request,
      scenarios,
      logger: silentLogger(),
      now: '2026-12-06T03:00:00.000Z',
    });

    expect(first.confluence).toBe('not-installed');
    expect(site.pages.size).toBe(0);
    expect(first.scenarios.map((row) => row.created)).toEqual([3, 4, 3]);

    const second = await seedDemo({
      request: site.request,
      scenarios,
      logger: silentLogger(),
      now: '2026-12-06T03:01:00.000Z',
    });
    expect(second.scenarios.map((row) => row.created)).toEqual([0, 0, 0]);
    expect(second.scenarios.map((row) => row.unchanged)).toEqual([3, 4, 3]);
  });

  it('reports confluence error on HTTP 500 and creates a space when connected with none', async () => {
    const errored = createFakeSite({ confluenceMode: 'error-500' });
    expect((await checkConfluence(errored.request, silentLogger())).status).toBe('error');

    const rejected = createFakeSite({ confluenceMode: 'reject' });
    expect((await checkConfluence(rejected.request, silentLogger())).status).toBe('not-installed');

    const empty = createFakeSite({
      confluenceMode: 'empty-spaces',
      projects: [{ key: 'DEMO', issueTypes: [{ name: 'Task', subtask: false }] }],
    });
    const result = await seedDemo({
      request: empty.request,
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:00:00.000Z',
    });
    expect(result.confluence).toBe('connected');
    expect(empty.spaces).toHaveLength(1);
    expect(result.scenarios[0]?.workItemKey).toBe('DEMO-1');
    expect(empty.issues.get('DEMO-1')?.issueType).toBe('Task');
  });

  it('checks Jira ADMINISTER permission as the signed-in caller', async () => {
    const adminSite = createFakeSite({ isAdmin: true });
    expect(await checkCanSetUp(adminSite.request, silentLogger())).toBe(true);

    const userSite = createFakeSite({ isAdmin: false });
    expect(await checkCanSetUp(userSite.request, silentLogger())).toBe(false);
  });

  it('scans past five comment pages to Jira total and fails explicitly when a comment scan is incomplete', async () => {
    const site = createFakeSite({ jqlCommentCap: 0, commentPageSize: 1 });
    await seedDemo({
      request: site.request,
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:00:00.000Z',
    });
    const child = site.issues.get('KAN-2');
    if (child === undefined) throw new Error('missing child issue');
    const seededCommentId = child.commentIds[0];
    if (seededCommentId === undefined) throw new Error('missing seeded comment');
    child.commentIds.length = 0;
    for (let i = 1; i <= 6; i += 1) {
      const fillerId = String(2000 + i);
      site.comments.set(fillerId, {
        id: fillerId,
        issueKey: child.key,
        issueId: child.id,
        body: {},
        tag: null,
      });
      child.commentIds.push(fillerId);
    }
    child.commentIds.push(seededCommentId);

    const writesBefore = site.writeCalls().length;
    const second = await seedDemo({
      request: site.request,
      registry: createMemorySeedRegistry(),
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:01:00.000Z',
    });
    expect(second.scenarios[0]?.created).toBe(0);
    expect(second.scenarios[0]?.unchanged).toBe(10);
    expect(site.writeCalls()).toHaveLength(writesBefore);

    const truncated = createFakeSite({
      jqlCommentCap: 0,
      commentPageSize: 1,
      commentTotalOverride: 999,
    });
    await seedDemo({
      request: truncated.request,
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:00:00.000Z',
    });
    const commentCountBefore = truncated.comments.size;
    await expect(
      seedDemo({
        request: truncated.request,
        registry: createMemorySeedRegistry(),
        scenarios: [syncScenario],
        logger: silentLogger(),
        now: '2026-12-06T03:01:00.000Z',
      }),
    ).rejects.toMatchObject({ name: 'SeedError', code: 'jira-comment-scan-incomplete' });
    expect(truncated.comments.size).toBe(commentCountBefore);
  });

  it('verifies comment parents and repairs drifted Jira comment properties without duplicating', async () => {
    const site = createFakeSite();
    await seedDemo({
      request: site.request,
      scenarios: [apiScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:00:00.000Z',
    });
    const pentest = [...site.comments.values()].find(
      (comment) => comment.tag?.seedKey === 'api-pentest-private',
    );
    if (pentest === undefined || pentest.tag === null) throw new Error('missing pentest comment');
    pentest.tag = { ...pentest.tag, readers: ['alex', 'sam'] };

    const writesBeforeRepair = site.writeCalls().length;
    const repaired = await seedDemo({
      request: site.request,
      scenarios: [apiScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:01:00.000Z',
    });
    expect(repaired.scenarios[0]?.created).toBe(0);
    expect(repaired.scenarios[0]?.unchanged).toBe(10);
    expect(site.comments.size).toBe(2);
    expect(pentest.tag.readers).toEqual(['sam']);
    expect(site.writeCalls().length).toBe(writesBeforeRepair + 1);

    const main = site.issues.get('KAN-1');
    const child = site.issues.get('KAN-2');
    if (main === undefined || child === undefined) throw new Error('missing issues');
    child.commentIds.splice(child.commentIds.indexOf(pentest.id), 1);
    main.commentIds.push(pentest.id);
    site.comments.set(pentest.id, {
      ...pentest,
      issueKey: main.key,
      issueId: main.id,
    });
    await expect(
      seedDemo({
        request: site.request,
        registry: createMemorySeedRegistry(),
        scenarios: [apiScenario],
        logger: silentLogger(),
        now: '2026-12-06T03:02:00.000Z',
      }),
    ).rejects.toMatchObject({ name: 'SeedError', code: 'jira-comment-parent-mismatch' });
  });

  it('propagates issue-link type lookup errors and refuses missing link types when child links are required', async () => {
    const rateLimited = createFakeSite({ linkTypesStatus: 429 });
    await expect(
      seedDemo({
        request: rateLimited.request,
        scenarios: [syncScenario],
        logger: silentLogger(),
        now: '2026-12-06T03:00:00.000Z',
      }),
    ).rejects.toThrow(SeedError);
    await expect(
      seedDemo({
        request: rateLimited.request,
        scenarios: [syncScenario],
        logger: silentLogger(),
        now: '2026-12-06T03:00:01.000Z',
      }),
    ).rejects.toMatchObject({ code: 'jira-link-types-http-429' });
    expect(rateLimited.issues.size).toBe(0);

    const noTypes = createFakeSite({ linkTypes: [] });
    await expect(
      seedDemo({
        request: noTypes.request,
        scenarios: [syncScenario],
        logger: silentLogger(),
        now: '2026-12-06T03:00:00.000Z',
      }),
    ).rejects.toMatchObject({ code: 'no-jira-issue-link-type' });
    expect(noTypes.issues.size).toBe(0);
  });

  it('never writes bare atlassian.net remote links, uses trusted tenant base URL, and repairs stale app-owned targets', async () => {
    const noBase = createFakeSite({ omitConfluenceBase: true, omitProjectSelf: true });
    const missingBaseResult = await seedDemo({
      request: noBase.request,
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:00:00.000Z',
    });
    expect(missingBaseResult.confluence).toBe('error');
    expect(noBase.issues.get('KAN-1')?.remoteLinks).toEqual([]);

    const withSiteUrl = await seedDemo({
      request: noBase.request,
      scenarios: [syncScenario],
      siteUrl: 'https://bb-jim-dev.atlassian.net',
      logger: silentLogger(),
      now: '2026-12-06T03:01:00.000Z',
    });
    expect(withSiteUrl.confluence).toBe('connected');
    const links = noBase.issues.get('KAN-1')?.remoteLinks ?? [];
    expect(links.length).toBe(2);
    for (const link of links) {
      expect(link.url).toMatch(/^https:\/\/bb-jim-dev\.atlassian\.net\/wiki\/spaces\/KAN\/pages\//);
    }

    const firstLink = links[0];
    if (firstLink === undefined) throw new Error('missing remote link');
    firstLink.url = 'https://atlassian.net/wiki/pages/5000';
    const repaired = await seedDemo({
      request: noBase.request,
      scenarios: [syncScenario],
      siteUrl: 'https://bb-jim-dev.atlassian.net',
      logger: silentLogger(),
      now: '2026-12-06T03:02:00.000Z',
    });
    expect(repaired.confluence).toBe('connected');
    expect(noBase.issues.get('KAN-1')?.remoteLinks).toHaveLength(2);
    expect(firstLink.url).toMatch(
      /^https:\/\/bb-jim-dev\.atlassian\.net\/wiki\/spaces\/KAN\/pages\//,
    );
  });

  it('treats reordered readers as equal and repairs drifted Jira issue tags without duplicating', async () => {
    const site = createFakeSite();
    await seedDemo({
      request: site.request,
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:00:00.000Z',
    });
    const main = site.issues.get('KAN-1');
    if (main === undefined || main.tag === null) throw new Error('missing KAN-1');
    main.tag = { ...main.tag, readers: ['sam', 'alex'] };
    const writesBeforeReordered = site.writeCalls().length;
    await seedDemo({
      request: site.request,
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:01:00.000Z',
    });
    expect(site.writeCalls()).toHaveLength(writesBeforeReordered);

    main.tag = { ...main.tag, readers: ['alex'] };
    const repaired = await seedDemo({
      request: site.request,
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:02:00.000Z',
    });
    expect(repaired.scenarios[0]?.created).toBe(0);
    expect(site.issues.get('KAN-1')?.tag?.readers).toEqual(['alex', 'sam']);
  });

  it('finds the demo space by key, whatever its type, and never picks another shared space', async () => {
    const personal = {
      id: '1',
      key: '~personal',
      name: 'Personal',
      type: 'personal',
      status: 'current',
    };
    const team = { id: '2', key: 'TEAM', name: 'Team Space', type: 'global', status: 'current' };
    const handMade = {
      id: '3',
      key: 'BB',
      name: 'Breakout Bubble',
      type: 'collaboration',
      status: 'current',
    };
    const withHandMade = createFakeSite({ spaces: [personal, team, handMade] });
    expect(await checkConfluence(withHandMade.request, silentLogger())).toMatchObject({
      status: 'connected',
      spaceId: '3',
    });

    const withoutDemoSpace = createFakeSite({ spaces: [personal, team] });
    expect(await checkConfluence(withoutDemoSpace.request, silentLogger())).toMatchObject({
      status: 'connected',
      spaceId: null,
    });
  });

  it('creates the demo space on a site whose other spaces the person may not read', async () => {
    const team = { id: '2', key: 'TEAM', name: 'Team Space', type: 'global', status: 'current' };
    const site = createFakeSite({ spaces: [team] });
    const result = await seedDemo({
      request: site.request,
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:00:00.000Z',
    });
    expect(result.confluence).toBe('connected');
    expect(site.spaces.map((space) => space.key)).toEqual(['TEAM', 'BBDEMO']);
    const created = site.spaces.find((space) => space.key === 'BBDEMO');
    expect([...site.pages.values()].every((page) => page.spaceId === created?.id)).toBe(true);
  });

  it('falls back to a shared space only when the app may not create the demo space', async () => {
    const team = { id: '2', key: 'TEAM', name: 'Team Space', type: 'global', status: 'current' };
    const site = createFakeSite({ spaces: [team], spaceCreateStatus: 403 });
    const result = await seedDemo({
      request: site.request,
      scenarios: [syncScenario],
      logger: silentLogger(),
      now: '2026-12-06T03:00:00.000Z',
    });
    expect(result.confluence).toBe('connected');
    expect(site.spaces).toHaveLength(1);
    expect([...site.pages.values()].every((page) => page.spaceId === '2')).toBe(true);
  });

  it.each([429, 503])(
    'reports an error and writes no page when the demo space create fails with %i, so a second click retries it',
    async (status) => {
      const team = { id: '2', key: 'TEAM', name: 'Team Space', type: 'global', status: 'current' };
      const site = createFakeSite({ spaces: [team], spaceCreateStatus: status });
      const result = await seedDemo({
        request: site.request,
        scenarios: [syncScenario],
        logger: silentLogger(),
        now: '2026-12-06T03:00:00.000Z',
      });
      expect(result.confluence).toBe('error');
      expect([...site.pages.values()]).toEqual([]);
    },
  );

  it('waits for in-flight sibling scenario writes before releasing the lock on failure', async () => {
    const site = createFakeSite();
    const first = scenarios[0];
    const second = scenarios[1];
    if (first === undefined || second === undefined) throw new Error('expected two scenarios');

    let failFirstOnce = true;
    let releaseSecond: () => void = () => undefined;
    const secondStarted = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    let allowSecondFinish: () => void = () => undefined;
    const secondGate = new Promise<void>((resolve) => {
      allowSecondFinish = resolve;
    });
    let secondFinished = false;
    let lockHeld = false;
    const baseRegistry = createMemorySeedRegistry();
    const trackedRegistry = {
      ...baseRegistry,
      runExclusive: <T>(work: () => Promise<T>): Promise<T> =>
        baseRegistry.runExclusive(async () => {
          lockHeld = true;
          try {
            return await work();
          } finally {
            lockHeld = false;
          }
        }),
    };

    const request: SeedRequest = async (call) => {
      const path = String(call.route.value).split('?')[0] ?? '';
      if (call.product === 'jira' && call.method === 'POST' && path === '/rest/api/3/issue') {
        const body = call.body as { readonly fields?: { readonly summary?: string } };
        if (failFirstOnce && body.fields?.summary === first.workItem.summary) {
          failFirstOnce = false;
          return { status: 500, body: { errorMessages: ['transient'] } };
        }
        if (!secondFinished && body.fields?.summary === second.workItem.summary) {
          releaseSecond();
          await secondGate;
          const created = await site.request(call);
          secondFinished = true;
          return created;
        }
      }
      return site.request(call);
    };

    const firstRun = seedDemo({
      request,
      registry: trackedRegistry,
      scenarios: [first, second],
      logger: silentLogger(),
      now: '2026-12-07T10:00:00.000Z',
    });
    let settledEarly = false;
    const observed = firstRun.catch((cause: unknown) => {
      settledEarly = !secondFinished;
      return cause;
    });

    await secondStarted;
    await Promise.resolve();
    await Promise.resolve();
    expect(lockHeld).toBe(true);
    expect(settledEarly).toBe(false);

    allowSecondFinish();
    const error = await observed;
    expect(error).toBeInstanceOf(SeedError);
    expect(settledEarly).toBe(false);
    expect(secondFinished).toBe(true);
    expect(lockHeld).toBe(false);

    const retry = await seedDemo({
      request,
      registry: trackedRegistry,
      scenarios: [first, second],
      logger: silentLogger(),
      now: '2026-12-07T10:01:00.000Z',
    });
    const secondMatches = [...site.issues.values()].filter(
      (issue) => issue.summary === second.workItem.summary,
    );
    expect(secondMatches).toHaveLength(1);
    expect(retry.scenarios[1]?.created).toBe(0);
  });
});
