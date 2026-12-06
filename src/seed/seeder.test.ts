import { describe, expect, it } from 'vitest';
import { cardLabel, seedTagKey } from '../domain';
import type { ScenarioId, SeedTag } from '../domain';
import { createLensReads } from '../lens';
import { createLogger } from '../log';
import type { SeedCall, SeedRequest } from './rest';
import { scenarios } from './scenarios';
import { checkCanSetUp, checkConfluence, seedDemo } from './seeder';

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
    readonly url: string;
    readonly title: string;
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
  readonly isAdmin?: boolean;
  readonly hideFromCql?: boolean;
  readonly jqlCommentCap?: number;
  readonly spaces?: readonly {
    readonly id: string;
    readonly key: string;
    readonly name: string;
    readonly type: string;
    readonly status: string;
  }[];
}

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
        ? [{ id: '100', key: 'KAN', name: 'Kanban Docs', type: 'global', status: 'current' }]
        : [];
  const calls: { readonly method: string; readonly product: string; readonly path: string }[] = [];
  let nextIssue = 1;
  let nextComment = 1000;
  let nextPage = 5000;
  let nextProp = 9000;
  let hideFromCql = options.hideFromCql ?? false;

  const base = 'https://bb-jim-dev.atlassian.net/wiki';

  const request: SeedRequest = (call) => {
    const { path, query } = routeOf(call);
    calls.push({ method: call.method, product: call.product, path });

    if (call.product === 'confluence') {
      if (confluenceMode === 'reject') return Promise.reject(new Error('network-blocked'));
      if (confluenceMode === 'absent-404') return Promise.resolve({ status: 404, body: null });
      if (confluenceMode === 'error-500') return Promise.resolve({ status: 500, body: null });

      if (call.method === 'GET' && path === '/wiki/api/v2/spaces') {
        return Promise.resolve({ status: 200, body: { results: spaces, _links: { base } } });
      }
      if (call.method === 'POST' && path === '/wiki/api/v2/spaces') {
        const body = call.body as { readonly key: string; readonly name: string };
        const created = {
          id: '200',
          key: body.key,
          name: body.name,
          type: 'global',
          status: 'current',
        };
        spaces.push(created);
        return Promise.resolve({ status: 200, body: { ...created, _links: { base } } });
      }
      if (call.method === 'GET' && path === '/wiki/rest/api/content/search') {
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
        return Promise.resolve({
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
            _links: { base },
          },
        });
      }
      const spacePagesMatch = /^\/wiki\/api\/v2\/spaces\/([^/]+)\/pages$/.exec(path);
      if (call.method === 'GET' && spacePagesMatch?.[1] !== undefined) {
        const title = query.get('title');
        const matched = [...pages.values()].filter(
          (page) => page.spaceId === spacePagesMatch[1] && page.title === title,
        );
        return Promise.resolve({
          status: 200,
          body: {
            results: matched.map((page) => ({
              id: page.id,
              title: page.title,
              _links: { webui: `/spaces/KAN/pages/${page.id}` },
            })),
            _links: { base },
          },
        });
      }
      if (call.method === 'POST' && path === '/wiki/api/v2/pages') {
        const body = call.body as {
          readonly spaceId: string;
          readonly title: string;
          readonly body: { readonly value: string };
        };
        const duplicate = [...pages.values()].some(
          (page) => page.spaceId === body.spaceId && page.title === body.title,
        );
        if (duplicate)
          return Promise.resolve({ status: 400, body: { message: 'duplicate title' } });
        const id = String(nextPage++);
        pages.set(id, {
          id,
          spaceId: body.spaceId,
          title: body.title,
          body: body.body.value,
          properties: new Map(),
          labels: new Set(),
        });
        return Promise.resolve({
          status: 200,
          body: { id, title: body.title, _links: { base, webui: `/spaces/KAN/pages/${id}` } },
        });
      }
      const propMatch = /^\/wiki\/api\/v2\/pages\/([^/]+)\/properties$/.exec(path);
      if (propMatch?.[1] !== undefined) {
        const page = pages.get(propMatch[1]);
        if (page === undefined) return Promise.resolve({ status: 404, body: null });
        if (call.method === 'GET') {
          const key = query.get('key');
          const entry = key === null ? undefined : page.properties.get(key);
          return Promise.resolve({
            status: 200,
            body: {
              results:
                entry === undefined
                  ? []
                  : [{ id: entry.id, key, value: entry.value, version: { number: entry.version } }],
            },
          });
        }
        if (call.method === 'POST') {
          const body = call.body as { readonly key: string; readonly value: unknown };
          const id = String(nextProp++);
          page.properties.set(body.key, { id, value: body.value, version: 1 });
          return Promise.resolve({ status: 200, body: { id, key: body.key, value: body.value } });
        }
      }
      const propUpdateMatch = /^\/wiki\/api\/v2\/pages\/([^/]+)\/properties\/([^/]+)$/.exec(path);
      if (call.method === 'PUT' && propUpdateMatch?.[1] !== undefined) {
        const page = pages.get(propUpdateMatch[1]);
        if (page === undefined) return Promise.resolve({ status: 404, body: null });
        const body = call.body as {
          readonly key: string;
          readonly value: unknown;
          readonly version: { readonly number: number };
        };
        const current = page.properties.get(body.key);
        if (current === undefined) return Promise.resolve({ status: 404, body: null });
        current.value = body.value;
        current.version = body.version.number;
        return Promise.resolve({ status: 200, body: current });
      }
      const labelMatch = /^\/wiki\/rest\/api\/content\/([^/]+)\/label$/.exec(path);
      if (labelMatch?.[1] !== undefined) {
        const page = pages.get(labelMatch[1]);
        if (page === undefined) return Promise.resolve({ status: 404, body: null });
        if (call.method === 'GET') {
          return Promise.resolve({
            status: 200,
            body: { results: [...page.labels].map((name) => ({ name })) },
          });
        }
        if (call.method === 'POST') {
          const entries = call.body as readonly { readonly name: string }[];
          for (const entry of entries) page.labels.add(entry.name);
          return Promise.resolve({ status: 200, body: { results: entries } });
        }
      }
      return Promise.resolve({ status: 404, body: null });
    }

    if (call.method === 'GET' && path === '/rest/api/3/mypermissions') {
      return Promise.resolve({
        status: 200,
        body: { permissions: { ADMINISTER: { havePermission: isAdmin } } },
      });
    }
    if (call.method === 'GET' && path === '/rest/api/3/myself') {
      return Promise.resolve({
        status: 200,
        body: { accountId: 'acc-admin', displayName: 'Jim' },
      });
    }
    if (call.method === 'GET' && path === '/rest/api/3/project/search') {
      return Promise.resolve({ status: 200, body: { values: projects } });
    }
    const projectMatch = /^\/rest\/api\/3\/project\/([^/]+)$/.exec(path);
    if (call.method === 'GET' && projectMatch?.[1] !== undefined) {
      const found = projects.find((project) => project.key === projectMatch[1]);
      return Promise.resolve(
        found === undefined
          ? { status: 404, body: null }
          : { status: 200, body: { key: found.key, issueTypes: found.issueTypes ?? [] } },
      );
    }
    if (call.method === 'GET' && path === '/rest/api/3/issueLinkType') {
      return Promise.resolve({
        status: 200,
        body: { issueLinkTypes: [{ name: 'Blocks' }, { name: 'Relates' }] },
      });
    }
    if (call.method === 'POST' && path === '/rest/api/3/search/jql') {
      const body = call.body as { readonly jql: string };
      const scenarioMatch = /breakoutbubble_scenario = "([^"]+)"/.exec(body.jql);
      const matched = [...issues.values()].filter(
        (issue) => scenarioMatch !== null && issue.tag?.scenarioId === scenarioMatch[1],
      );
      const cap = options.jqlCommentCap;
      return Promise.resolve({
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
                total: issue.commentIds.length,
                comments: (cap === undefined
                  ? issue.commentIds
                  : issue.commentIds.slice(0, cap)
                ).map((id) => ({ id })),
              },
            },
            properties: issue.tag === null ? {} : { [seedTagKey]: issue.tag },
          })),
        },
      });
    }
    if (call.method === 'POST' && path === '/rest/api/3/issue/bulkfetch') {
      const body = call.body as { readonly issueIdsOrKeys: readonly string[] };
      return Promise.resolve({
        status: 200,
        body: {
          issues: body.issueIdsOrKeys.flatMap((key) => {
            const issue = issues.get(key);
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
      });
    }
    if (call.method === 'POST' && path === '/rest/api/3/issue') {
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
      return Promise.resolve({ status: 201, body: { id, key } });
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
      return Promise.resolve({ status: 201, body: null });
    }
    const commentCreateMatch = /^\/rest\/api\/3\/issue\/([^/]+)\/comment$/.exec(path);
    if (call.method === 'GET' && commentCreateMatch?.[1] !== undefined) {
      const parent = issues.get(commentCreateMatch[1]);
      if (parent === undefined) return Promise.resolve({ status: 404, body: null });
      const startAt = Number(query.get('startAt') ?? '0');
      const maxResults = Number(query.get('maxResults') ?? '100');
      const slice = parent.commentIds.slice(startAt, startAt + maxResults);
      return Promise.resolve({
        status: 200,
        body: {
          startAt,
          total: parent.commentIds.length,
          comments: slice.map((id) => ({ id })),
        },
      });
    }
    if (call.method === 'POST' && commentCreateMatch?.[1] !== undefined) {
      const parent = issues.get(commentCreateMatch[1]);
      if (parent === undefined) return Promise.resolve({ status: 404, body: null });
      const body = call.body as {
        readonly body: unknown;
        readonly properties?: readonly { readonly key: string; readonly value: SeedTag }[];
      };
      const id = String(nextComment++);
      const tag = body.properties?.find((prop) => prop.key === seedTagKey)?.value ?? null;
      comments.set(id, { id, issueKey: parent.key, issueId: parent.id, body: body.body, tag });
      parent.commentIds.push(id);
      return Promise.resolve({ status: 201, body: { id } });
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
      return Promise.resolve({ status: 200, body: { startAt: 0, isLast: true, values } });
    }
    const remoteLinkMatch = /^\/rest\/api\/3\/issue\/([^/]+)\/remotelink$/.exec(path);
    if (remoteLinkMatch?.[1] !== undefined) {
      const issue = issues.get(remoteLinkMatch[1]);
      if (issue === undefined) return Promise.resolve({ status: 404, body: null });
      if (call.method === 'GET') {
        return Promise.resolve({
          status: 200,
          body: issue.remoteLinks.map((link) => ({
            globalId: link.globalId,
            object: { url: link.url, title: link.title },
          })),
        });
      }
      if (call.method === 'POST') {
        const body = call.body as {
          readonly globalId: string;
          readonly object: { readonly url: string; readonly title: string };
        };
        issue.remoteLinks.push({
          globalId: body.globalId,
          url: body.object.url,
          title: body.object.title,
        });
        return Promise.resolve({ status: 201, body: { id: issue.remoteLinks.length } });
      }
    }
    const issuePropMatch = /^\/rest\/api\/3\/issue\/([^/]+)\/properties\/([^/]+)$/.exec(path);
    if (
      call.method === 'PUT' &&
      issuePropMatch?.[1] !== undefined &&
      issuePropMatch[2] === seedTagKey
    ) {
      const issue = issues.get(issuePropMatch[1]);
      if (issue === undefined) return Promise.resolve({ status: 404, body: null });
      issue.tag = call.body as SeedTag;
      return Promise.resolve({ status: 200, body: null });
    }
    const issueGetMatch = /^\/rest\/api\/3\/issue\/([^/]+)$/.exec(path);
    if (call.method === 'GET' && issueGetMatch?.[1] !== undefined) {
      const issue = issues.get(issueGetMatch[1]);
      if (issue === undefined) return Promise.resolve({ status: 404, body: null });
      return Promise.resolve({
        status: 200,
        body: {
          id: issue.id,
          key: issue.key,
          fields: {
            summary: issue.summary,
            description: issue.description,
            assignee: null,
            issuelinks: [...issue.linkedKeys].map((key) => ({ outwardIssue: { key } })),
            subtasks: [],
            parent: null,
          },
          properties: issue.tag === null ? {} : { [seedTagKey]: issue.tag },
        },
      });
    }
    return Promise.resolve({ status: 404, body: null });
  };

  return {
    request,
    issues,
    comments,
    pages,
    spaces,
    calls,
    setHideFromCql: (next: boolean) => {
      hideFromCql = next;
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

describe('seedDemo', () => {
  it('creates all three scenarios on the first run and makes zero writes on the second run', async () => {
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
    for (const row of second.scenarios) {
      expect(row.created).toBe(0);
      expect(row.unchanged).toBe(10);
    }
    expect(second.scenarios.map((row) => row.workItemKey)).toEqual(
      first.scenarios.map((row) => row.workItemKey),
    );
  });

  it('produces tagged objects that PersonaLensSource reads cleanly with cards first and private objects isolated', async () => {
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

    const prd = opened.initiator.lens.objects.find((object) => object.seedKey === 'sync-prd');
    expect(prd?.linkedToWorkItem).toBe(true);
    const loadTicket = opened.other.lens.objects.find(
      (object) => object.seedKey === 'sync-load-ticket',
    );
    expect(loadTicket?.linkedToWorkItem).toBe(true);
  });

  it('adopts an existing untagged page by title without duplicating and repairs its tag and card label', async () => {
    const site = createFakeSite({ hideFromCql: true });
    site.pages.set('777', {
      id: '777',
      spaceId: '100',
      title: "Alex's agent card",
      body: '<p>Existing draft</p>',
      properties: new Map(),
      labels: new Set(),
    });

    const first = await seedDemo({
      request: site.request,
      scenarios: [scenarios[0] as (typeof scenarios)[number]],
      logger: silentLogger(),
      now: '2026-12-06T03:00:00.000Z',
    });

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
      scenarios: [scenarios[0] as (typeof scenarios)[number]],
      logger: silentLogger(),
      now: '2026-12-06T03:01:00.000Z',
    });
    expect(second.scenarios[0]?.created).toBe(0);
    expect(second.scenarios[0]?.unchanged).toBe(10);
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
      scenarios: [scenarios[0] as (typeof scenarios)[number]],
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

  it('fetches full issue comments when JQL truncates fields.comment, keeping re-seeds duplicate-free', async () => {
    const site = createFakeSite({ jqlCommentCap: 0 });
    const first = await seedDemo({
      request: site.request,
      scenarios: [scenarios[0] as (typeof scenarios)[number]],
      logger: silentLogger(),
      now: '2026-12-06T03:00:00.000Z',
    });
    expect(first.scenarios[0]?.created).toBe(10);
    const writesBeforeSecond = site.writeCalls().length;

    const second = await seedDemo({
      request: site.request,
      scenarios: [scenarios[0] as (typeof scenarios)[number]],
      logger: silentLogger(),
      now: '2026-12-06T03:01:00.000Z',
    });
    expect(second.scenarios[0]?.created).toBe(0);
    expect(second.scenarios[0]?.unchanged).toBe(10);
    expect(site.writeCalls()).toHaveLength(writesBeforeSecond);
  });

  it('treats reordered readers as equal and repairs drifted Jira issue tags without duplicating', async () => {
    const site = createFakeSite();
    await seedDemo({
      request: site.request,
      scenarios: [scenarios[0] as (typeof scenarios)[number]],
      logger: silentLogger(),
      now: '2026-12-06T03:00:00.000Z',
    });
    const main = site.issues.get('KAN-1');
    if (main === undefined || main.tag === null) throw new Error('missing KAN-1');
    main.tag = { ...main.tag, readers: ['sam', 'alex'] };
    const writesBeforeReordered = site.writeCalls().length;
    await seedDemo({
      request: site.request,
      scenarios: [scenarios[0] as (typeof scenarios)[number]],
      logger: silentLogger(),
      now: '2026-12-06T03:01:00.000Z',
    });
    expect(site.writeCalls()).toHaveLength(writesBeforeReordered);

    main.tag = { ...main.tag, readers: ['alex'] };
    const repaired = await seedDemo({
      request: site.request,
      scenarios: [scenarios[0] as (typeof scenarios)[number]],
      logger: silentLogger(),
      now: '2026-12-06T03:02:00.000Z',
    });
    expect(repaired.scenarios[0]?.created).toBe(0);
    expect(site.issues.get('KAN-1')?.tag?.readers).toEqual(['alex', 'sam']);
  });

  it('skips personal Confluence spaces when picking a target space', async () => {
    const site = createFakeSite({
      spaces: [
        { id: '1', key: '~personal', name: 'Personal', type: 'personal', status: 'current' },
        { id: '2', key: 'TEAM', name: 'Team Space', type: 'global', status: 'current' },
      ],
    });
    const probe = await checkConfluence(site.request, silentLogger());
    expect(probe).toMatchObject({ status: 'connected', spaceId: '2' });

    const personalOnly = createFakeSite({
      spaces: [
        { id: '1', key: '~personal', name: 'Personal', type: 'personal', status: 'current' },
      ],
    });
    expect(await checkConfluence(personalOnly.request, silentLogger())).toMatchObject({
      status: 'connected',
      spaceId: null,
    });
  });
});
