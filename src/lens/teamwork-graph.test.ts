import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LensObject, OpenLenses, SeatLens } from '../domain';
import { createLogger } from '../log';
import type { LensDeps } from './reads';
import { createLensReads } from './reads';
import type { LensCall, LensRequest, LensResponse } from './rest';
import type { TeamworkGraphDeps, TeamworkGraphRequest } from './teamwork-graph';
import {
  teamworkGraphLensCypher,
  teamworkGraphLensQuery,
  teamworkGraphLimits,
} from './teamwork-graph';

type Recorded = Readonly<Record<string, LensResponse>>;

const callKey = (call: LensCall): string =>
  `${call.as} ${call.product} ${call.method} ${call.route.value}${
    call.body === undefined ? '' : ` ${JSON.stringify(call.body)}`
  }`;

const recordedSite = (recorded: Recorded) => {
  const unrecorded: string[] = [];
  const request: LensRequest = (call) => {
    const response = recorded[callKey(call)];
    if (response === undefined) unrecorded.push(callKey(call));
    return Promise.resolve(structuredClone(response ?? { status: 599, body: null }));
  };
  return { request, unrecorded };
};

const q = (params: Record<string, string>): string => new URLSearchParams(params).toString();
const ok = (body: unknown): LensResponse => ({ status: 200, body });
const status = (code: number): LensResponse => ({ status: code, body: null });
const doc = (words: string) => ({
  type: 'doc',
  version: 1,
  content: [{ type: 'paragraph', content: [{ type: 'text', text: words }] }],
});
const issue = (key: string, id: string, summary: string, extra: Record<string, unknown> = {}) => ({
  key,
  id,
  fields: { summary, description: doc(`${summary}, in detail.`), ...extra },
});
const page = (id: string, title: string) => ({
  id,
  type: 'page',
  title,
  body: { storage: { value: `<p>${title} notes.</p>` } },
  _links: { webui: `/spaces/ENG/pages/${id}` },
});
const cql = (query: string, limit = '100') =>
  `user confluence GET /wiki/rest/api/content/search?${q({ cql: query, limit, expand: 'body.storage' })}`;
const bulkFetch = (keys: readonly string[], fields: readonly string[]) =>
  `user jira POST /rest/api/3/issue/bulkfetch ${JSON.stringify({ issueIdsOrKeys: keys, fields })}`;
const workItemQuery = q({
  fields: 'summary,description,assignee,issuelinks,subtasks,parent',
  properties: 'breakoutbubble_seed',
});

const ana = { accountId: 'ana-1', displayName: 'Ana' };
const ben = { accountId: 'ben-2', displayName: 'Ben' };
const cloudId = '5f1c3a2e-7b6d-4e21-9a0f-1c2d3e4f5a6b';
const otherCloudId = '0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d';
const workItemAri = `ari:cloud:jira:${cloudId}:issue/10100`;
const registered = 'registered-lens-query';

const restSite: Recorded = {
  'user jira GET /rest/api/3/myself': ok(ana),
  [`user jira GET /rest/api/3/user?${q({ accountId: ben.accountId })}`]: ok(ben),
  [`user jira GET /rest/api/3/issue/KAN-1?${workItemQuery}`]: ok(
    issue('KAN-1', '10100', 'Retire API v1', {
      issuelinks: [{ outwardIssue: { key: 'KAN-2' } }],
    }),
  ),
  [bulkFetch(['KAN-2'], ['summary', 'description'])]: ok({
    issues: [issue('KAN-2', '10200', 'Migrate clients')],
  }),
  [`user jira GET /rest/api/3/issue/KAN-1/comment?${q({ orderBy: '-created', maxResults: '100' })}`]:
    ok({ comments: [] }),
  'user jira GET /rest/api/3/issue/KAN-1/remotelink': ok([
    { globalId: 'appId=1&pageId=501', object: { url: 'https://x.atlassian.net/wiki/pages/501' } },
  ]),
  [cql(
    'type = page and label = "breakout-bubble-card" and creator = currentUser() order by created desc',
    '1',
  )]: ok({ results: [page('900', 'Ana agent card')], _links: {} }),
  [cql('type = page and (id in (501) or text ~ "\\"KAN-1\\"")')]: ok({
    results: [page('501', 'Retirement plan')],
    _links: {},
  }),
};

const node = (id: string, typename: string, data: Record<string, unknown> = {}) => ({
  __typename: 'CypherQueryResultNode',
  id,
  data: { __typename: typename, ...data },
});
const jiraNode = (id: string, key: string) =>
  node(`ari:cloud:jira:${cloudId}:issue/${id}`, 'JiraWorkItem', {
    key,
    summary: 'A title from the graph',
  });
const pageNode = (id: string) =>
  node(`ari:cloud:confluence:${cloudId}:page/${id}`, 'ConfluencePage', {
    title: 'A title from the graph',
  });
const answer = (...values: readonly unknown[]): LensResponse =>
  ok({
    data: {
      customQuery: {
        edges: values.map((value) => ({ node: { columns: [{ key: 'target', value }] } })),
      },
    },
  });

const graphSite = (response: LensResponse | 'rejected' | 'never') => {
  const calls: { readonly query: string; readonly variables: unknown }[] = [];
  const request: TeamworkGraphRequest = (query, variables) => {
    calls.push({ query, variables });
    if (response === 'never') return new Promise<LensResponse>(() => undefined);
    if (response === 'rejected') return Promise.reject(new Error('Teamwork Graph is down.'));
    return Promise.resolve(structuredClone(response));
  };
  return { request, calls };
};

const warnings = () => {
  const lines: { readonly level: string; readonly event: string; readonly errorCode?: string }[] =
    [];
  const logger = createLogger((level, line) => {
    if (level === 'warn') lines.push(JSON.parse(line) as (typeof lines)[number]);
  });
  return { logger, lines };
};

const openAsAna = async (
  recorded: Recorded,
  teamworkGraph: Partial<TeamworkGraphDeps> & Pick<TeamworkGraphDeps, 'request'>,
  logger = createLogger(() => undefined),
) => {
  const site = recordedSite(recorded);
  const deps: LensDeps = {
    request: site.request,
    scenarios: [],
    logger,
    teamworkGraph: { queryKey: registered, cloudId: () => cloudId, ...teamworkGraph },
  };
  const lenses = await createLensReads(deps).readForOpen({
    workItemKey: 'KAN-1',
    initiator: ana.accountId,
    other: { kind: 'account', accountId: ben.accountId },
  });
  expect(site.unrecorded).toEqual([]);
  return lensOf(lenses);
};

const lensOf = (lenses: OpenLenses): SeatLens => {
  if (lenses.kind !== 'real') throw new Error('expected a real open');
  return lenses.initiator.lens;
};

const restOnly = async (): Promise<SeatLens> =>
  lensOf(
    await createLensReads({
      request: recordedSite(restSite).request,
      scenarios: [],
      logger: createLogger(() => undefined),
    }).readForOpen({
      workItemKey: 'KAN-1',
      initiator: ana.accountId,
      other: { kind: 'account', accountId: ben.accountId },
    }),
  );

const ids = (objects: readonly LensObject[]) => objects.map((object) => object.objectId);

describe('the Teamwork Graph lens source on recorded responses', () => {
  const found = answer(
    jiraNode('10200', 'KAN-2'),
    pageNode('501'),
    pageNode('900'),
    jiraNode('10400', 'OPS-4'),
    pageNode('601'),
    pageNode('602'),
    jiraNode('10900', 'HR-9'),
    jiraNode('10500', 'OPS-5'),
    node(`ari:cloud:jira:${otherCloudId}:issue/10700`, 'JiraWorkItem', { key: 'FOR-1' }),
    node(`ari:cloud:confluence:${otherCloudId}:page/701`, 'ConfluencePage'),
    node(`ari:cloud:jira:${cloudId}:issue/10800`, 'JiraWorkItem', { key: 'not a key' }),
    node(`ari:cloud:jira:${cloudId}:issue/108x`, 'JiraWorkItem', { key: 'OPS-8' }),
    node(`ari:cloud:confluence:${cloudId}:blogpost/801`, 'ConfluenceBlogPost'),
    node(`ari:cloud:confluence:${cloudId}:page/802`, 'JiraWorkItem', { key: 'OPS-9' }),
    { __typename: 'CypherQueryResultListNode', nodes: [pageNode('803')] },
  );
  const hydration: Recorded = {
    [bulkFetch(['OPS-4', 'HR-9', 'OPS-5'], ['summary', 'description'])]: ok({
      issues: [issue('OPS-4', '10400', 'Rotate signing keys'), issue('OPS-5', '99999', 'Moved')],
    }),
    [cql('type = page and id in (501,900,601,602)')]: ok({
      results: [
        page('501', 'Retirement plan'),
        page('900', 'Ana agent card'),
        page('601', 'Key runbook'),
      ],
    }),
  };

  it('runs the registered query as the present user on the work item ARI and adds after the REST objects only what REST lacks, the card once', async () => {
    const graph = graphSite(found);
    const lens = await openAsAna({ ...restSite, ...hydration }, { request: graph.request });
    expect(graph.calls).toEqual([
      {
        query: teamworkGraphLensQuery,
        variables: { queryKey: registered, queryParams: { workItemAri } },
      },
    ]);
    const rest = await restOnly();
    expect(ids(rest.objects)).toEqual(['confluence:900', 'jira:KAN-2', 'confluence:501']);
    expect(lens.objects.slice(0, rest.objects.length)).toEqual(rest.objects);
    expect(ids(lens.objects)).toEqual([...ids(rest.objects), 'jira:OPS-4', 'confluence:601']);
    expect(lens.objects.filter((object) => object.objectId === 'confluence:900')).toHaveLength(1);
    expect(lens.objects[0]?.kind).toBe('card');
    expect(lens.cardStatus).toBe('present');
  });

  it('takes every added object from REST as the present user: title, excerpt and address, never the graph', async () => {
    const lens = await openAsAna(
      { ...restSite, ...hydration },
      { request: graphSite(found).request },
    );
    expect(lens.objects.find((object) => object.objectId === 'jira:OPS-4')).toEqual({
      objectId: 'jira:OPS-4',
      seedKey: null,
      kind: 'work_item',
      title: 'Rotate signing keys',
      excerpt: 'Rotate signing keys, in detail.',
      sourceUrl: '/browse/OPS-4',
      linkedToWorkItem: false,
      restricted: false,
      parentWorkItemKey: null,
    });
    expect(lens.objects.find((object) => object.objectId === 'confluence:601')).toMatchObject({
      kind: 'page',
      title: 'Key runbook',
      excerpt: 'Key runbook notes.',
      sourceUrl: '/wiki/spaces/ENG/pages/601',
    });
    expect(JSON.stringify(lens)).not.toContain('A title from the graph');
  });

  it('keeps out what the present user cannot read through REST now, another site, another type, a malformed ARI or a key REST returns under another id', async () => {
    const lens = await openAsAna(
      { ...restSite, ...hydration },
      { request: graphSite(found).request },
    );
    for (const id of [
      'confluence:602',
      'jira:HR-9',
      'jira:OPS-5',
      'jira:FOR-1',
      'confluence:701',
      'jira:OPS-8',
      'jira:OPS-9',
      'confluence:801',
      'confluence:802',
      'confluence:803',
    ])
      expect(ids(lens.objects)).not.toContain(id);
  });

  it('adds at most the capped number of graph objects', async () => {
    const many = Array.from({ length: 12 }, (_, index) => String(611 + index));
    const lens = await openAsAna(
      {
        ...restSite,
        [cql(`type = page and id in (${many.join(',')})`)]: ok({
          results: many.map((id) => page(id, `Page ${id}`)),
        }),
      },
      { request: graphSite(answer(...many.map(pageNode))).request },
    );
    const rest = await restOnly();
    expect(ids(lens.objects)).toEqual([
      ...ids(rest.objects),
      ...many.slice(0, teamworkGraphLimits.objects).map((id) => `confluence:${id}`),
    ]);
  });

  it('reads the invitee lens with the graph at accept, and never asks the graph at approve or for a demo open', async () => {
    const graph = graphSite(found);
    const site = recordedSite({
      ...restSite,
      ...hydration,
      'user jira GET /rest/api/3/myself': ok(ben),
    });
    const reads = createLensReads({
      request: site.request,
      scenarios: [],
      logger: createLogger(() => undefined),
      teamworkGraph: { request: graph.request, queryKey: registered, cloudId: () => cloudId },
    });
    const accepted = await reads.readForAccept({
      workItemKey: 'KAN-1',
      invitee: ben.accountId,
      initiatorObjects: [],
    });
    expect(ids(accepted.invitee.objects)).toContain('jira:OPS-4');
    expect(graph.calls).toHaveLength(1);
    await reads.readForApprove({
      workItemKey: 'KAN-1',
      initiator: ben.accountId,
      inviteeObjects: [],
    });
    await expect(
      reads.readForOpen({
        workItemKey: 'KAN-1',
        initiator: ben.accountId,
        other: { kind: 'persona', persona: 'sam' },
      }),
    ).rejects.toThrow('not-a-demo-work-item');
    expect(graph.calls).toHaveLength(1);
    expect(site.unrecorded).toEqual([]);
  });
});

describe('the REST fallback when Teamwork Graph does not answer', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const cases: readonly {
    readonly name: string;
    readonly response: LensResponse | 'rejected';
    readonly recorded?: Recorded;
    readonly errorCode: string | null;
  }[] = [
    { name: 'an empty result', response: answer(), errorCode: null },
    { name: 'a 403', response: status(403), errorCode: 'twg-http-403' },
    {
      name: 'a GraphQL error',
      response: ok({
        data: { customQuery: null },
        errors: [
          {
            message: 'No persisted Cypher query found for key registered-lens-query',
            extensions: { code: 'QUERY_NOT_FOUND' },
          },
        ],
      }),
      errorCode: 'twg-QUERY_NOT_FOUND',
    },
    {
      name: 'an undocumented GraphQL error',
      response: ok({ errors: [{ message: 'Ana cannot see KAN-1', extensions: { code: 'X' } }] }),
      errorCode: 'twg-graphql-error',
    },
    { name: 'data null', response: ok({ data: null }), errorCode: 'twg-malformed' },
    { name: 'a body that did not parse', response: ok(null), errorCode: 'twg-malformed' },
    { name: 'a rejected request', response: 'rejected', errorCode: 'twg-request-rejected' },
    {
      name: 'a failed REST read of its candidates',
      response: answer(jiraNode('10400', 'OPS-4')),
      recorded: { [bulkFetch(['OPS-4'], ['summary', 'description'])]: status(500) },
      errorCode: 'twg-work-items-http-500',
    },
  ];

  for (const { name, response, recorded = {}, errorCode } of cases) {
    it(`reads the REST lens unchanged after ${name}`, async () => {
      const { logger, lines } = warnings();
      const lens = await openAsAna(
        { ...restSite, ...recorded },
        { request: graphSite(response).request },
        logger,
      );
      expect(lens).toEqual(await restOnly());
      expect(lines).toEqual(
        errorCode === null
          ? []
          : [{ level: 'warn', event: 'lens.teamwork-graph-failed', errorCode }],
      );
    });
  }

  it('sends nothing to the graph and logs nothing when the query key is unset or blank', async () => {
    for (const queryKey of [undefined, '', '   ']) {
      const graph = graphSite(answer(pageNode('601')));
      const { logger, lines } = warnings();
      const lens = await openAsAna(restSite, { request: graph.request, queryKey }, logger);
      expect(lens).toEqual(await restOnly());
      expect(graph.calls).toEqual([]);
      expect(lines).toEqual([]);
    }
  });

  it('sends nothing to the graph when the cloud id is unknown', async () => {
    const graph = graphSite(answer(pageNode('601')));
    const { logger, lines } = warnings();
    const lens = await openAsAna(restSite, { request: graph.request, cloudId: () => null }, logger);
    expect(lens).toEqual(await restOnly());
    expect(graph.calls).toEqual([]);
    expect(lines).toEqual([
      { level: 'warn', event: 'lens.teamwork-graph-failed', errorCode: 'twg-no-cloud-id' },
    ]);
  });

  it('gives up on the graph at the timeout, not before, and reads the REST lens unchanged', async () => {
    vi.useFakeTimers();
    const { logger, lines } = warnings();
    let settled = false;
    const reading = openAsAna(restSite, { request: graphSite('never').request }, logger).then(
      (lens) => {
        settled = true;
        return lens;
      },
    );
    await vi.advanceTimersByTimeAsync(teamworkGraphLimits.timeoutMs - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const lens = await reading;
    vi.useRealTimers();
    expect(lens).toEqual(await restOnly());
    expect(lines).toEqual([
      { level: 'warn', event: 'lens.teamwork-graph-failed', errorCode: 'twg-timeout' },
    ]);
  });

  it('clears its timer when the graph answers in time', async () => {
    vi.useFakeTimers();
    await openAsAna(restSite, { request: graphSite(answer()).request });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('the persisted query the owner registers', () => {
  const branches = teamworkGraphLensCypher.split('\nUNION\n');

  it('uses only the Cypher Teamwork Graph accepts: directed relationships, one label a node, no label test in WHERE', () => {
    expect(teamworkGraphLensCypher).not.toMatch(/(?<!<)-\[[^\]]*\]-(?!>)/);
    expect(teamworkGraphLensCypher).not.toMatch(/\(\w*:\w+\|/);
    expect(teamworkGraphLensCypher).not.toMatch(/\bWHERE\b/);
  });

  it('reads work items and pages one hop from the work item ARI both ways, each branch capped', () => {
    expect(branches.map((branch) => branch.split('\n')[0]?.replace(/\[:[^\]]*\]/, '[…]'))).toEqual([
      'MATCH (item:JiraWorkItem {ari: $workItemAri})-[…]->(target:JiraWorkItem)',
      'MATCH (item:JiraWorkItem {ari: $workItemAri})<-[…]-(target:JiraWorkItem)',
      'MATCH (item:JiraWorkItem {ari: $workItemAri})-[…]->(target:ConfluencePage)',
      'MATCH (item:JiraWorkItem {ari: $workItemAri})<-[…]-(target:ConfluencePage)',
    ]);
    for (const branch of branches)
      expect(branch.split('\n').slice(1)).toEqual([
        'RETURN target',
        `LIMIT ${teamworkGraphLimits.first}`,
      ]);
  });
});
