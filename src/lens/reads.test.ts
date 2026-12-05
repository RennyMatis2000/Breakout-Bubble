import { describe, expect, it } from 'vitest';
import type { LensObject, ObjectId, OpenLenses, ReaderCheck } from '../domain';
import { createLogger } from '../log';
import type { LensScenario } from './reads';
import { createLensReads } from './reads';
import type { LensCall, LensRequest, LensResponse } from './rest';
import { LensError } from './rest';

type Recorded = Readonly<Record<string, LensResponse | 'rejected'>>;

const callKey = (call: LensCall): string =>
  `${call.as} ${call.product} ${call.method} ${call.route.value}${
    call.body === undefined ? '' : ` ${JSON.stringify(call.body)}`
  }`;

const recordedSite = (recorded: Recorded) => {
  const calls: string[] = [];
  const unrecorded: string[] = [];
  const request: LensRequest = (call) => {
    const key = callKey(call);
    calls.push(key);
    const response = recorded[key];
    if (response === undefined) {
      unrecorded.push(key);
      return Promise.resolve({ status: 599, body: null });
    }
    return response === 'rejected'
      ? Promise.reject(new Error('The site has no Confluence.'))
      : Promise.resolve(structuredClone(response));
  };
  return { request, calls, unrecorded };
};

const q = (params: Record<string, string>): string => new URLSearchParams(params).toString();
const ok = (body: unknown): LensResponse => ({ status: 200, body });
const status = (code: number): LensResponse => ({ status: code, body: null });
const doc = (words: string) => ({
  type: 'doc',
  version: 1,
  content: [{ type: 'paragraph', content: [{ type: 'text', text: words }] }],
});

const workItemQuery = q({
  fields: 'summary,description,assignee,issuelinks,subtasks,parent',
  properties: 'breakoutbubble_seed',
});
const getWorkItem = (as: string, key: string) =>
  `${as} jira GET /rest/api/3/issue/${key}?${workItemQuery}`;
const getComments = (key: string) =>
  `user jira GET /rest/api/3/issue/${key}/comment?${q({ orderBy: '-created', maxResults: '100' })}`;
const getRemoteLinks = (as: string, key: string) =>
  `${as} jira GET /rest/api/3/issue/${key}/remotelink`;
const bulkFetch = (as: string, keys: readonly string[], fields: readonly string[]) =>
  `${as} jira POST /rest/api/3/issue/bulkfetch ${JSON.stringify({ issueIdsOrKeys: keys, fields })}`;
const cql = (as: string, query: string, expand: string) =>
  `${as} confluence GET /wiki/rest/api/content/search?${q({
    cql: query,
    limit: '100',
    ...(expand === '' ? {} : { expand }),
  })}`;
const myself = 'user jira GET /rest/api/3/myself';

const issue = (key: string, summary: string, extra: Record<string, unknown> = {}) => ({
  key,
  fields: { summary, description: doc(`${summary}, in detail.`), ...extra },
});
const page = (id: string, title: string, seedTag?: unknown) => ({
  id,
  type: 'page',
  title,
  body: { storage: { value: `<p>${title} &amp; its notes.</p>` } },
  _links: { webui: `/spaces/ENG/pages/${id}` },
  ...(seedTag === undefined
    ? {}
    : { metadata: { properties: { breakoutbubble_seed: { value: seedTag } } } }),
});
const remoteLink = (id: string) => ({
  globalId: `appId=1&pageId=${id}`,
  application: { type: 'com.atlassian.confluence' },
  object: { url: `https://example.atlassian.net/wiki/spaces/ENG/pages/${id}` },
});

const ids = (objects: readonly Pick<LensObject, 'objectId'>[]): readonly ObjectId[] =>
  objects.map((object) => object.objectId);

const quietLogger = createLogger(() => undefined);

describe('the lenses of two real accounts on recorded Jira and Confluence responses', () => {
  const ana = { accountId: 'ana-1', displayName: 'Ana' };
  const ben = { accountId: 'ben-2', displayName: 'Ben' };
  const otherAccountQuery = `user jira GET /rest/api/3/user?${q({ accountId: ben.accountId })}`;
  const kan1 = issue('KAN-1', 'Retire API v1', {
    assignee: ana,
    issuelinks: [{ outwardIssue: { key: 'KAN-2' } }, { inwardIssue: { key: 'SEC-7' } }],
    subtasks: [],
  });
  const kan2 = issue('KAN-2', 'Migrate clients');
  const sec7 = issue('SEC-7', 'Security review of v1 tokens');
  const ordinary = { id: '10001', body: doc('Clients move by March.') };
  const internal = {
    id: '10002',
    body: doc('Legal hold on the v1 audit logs.'),
    visibility: { type: 'role', value: 'Administrators', identifier: 'Administrators' },
  };
  const pageQuery = 'type = page and (id in (501,502) or text ~ "\\"KAN-1\\"")';
  const open501 = page('501', 'Retirement plan');
  const restricted502 = page('502', 'Incident postmortem');
  const mention503 = page('503', 'Quarterly roadmap');

  const shared: Recorded = {
    [getRemoteLinks('user', 'KAN-1')]: ok([remoteLink('501'), remoteLink('502')]),
  };
  const asAna: Recorded = {
    ...shared,
    [myself]: ok(ana),
    [otherAccountQuery]: ok(ben),
    [getWorkItem('user', 'KAN-1')]: ok(kan1),
    [bulkFetch('user', ['KAN-2', 'SEC-7'], ['summary', 'description'])]: ok({
      issues: [kan2, sec7],
      issueErrors: [],
    }),
    [getComments('KAN-1')]: ok({ comments: [ordinary, internal], total: 2 }),
    [cql('user', pageQuery, 'body.storage')]: ok({
      results: [open501, restricted502, mention503],
      _links: {},
    }),
    [bulkFetch('user', ['KAN-2', 'KAN-1'], ['summary'])]: ok({
      issues: [issue('KAN-1', 'Retire API v1'), kan2],
    }),
    [cql('user', 'type = page and id in (501,503)', '')]: ok({
      results: [page('501', 'Retirement plan'), page('503', 'Quarterly roadmap')],
    }),
  };
  const asBen: Recorded = {
    ...shared,
    [myself]: ok(ben),
    [getWorkItem('user', 'KAN-1')]: ok(kan1),
    [bulkFetch('user', ['KAN-2', 'SEC-7'], ['summary', 'description'])]: ok({
      issues: [kan2],
      issueErrors: [],
    }),
    [getComments('KAN-1')]: ok({ comments: [ordinary], total: 1 }),
    [cql('user', pageQuery, 'body.storage')]: ok({ results: [open501, mention503], _links: {} }),
    [bulkFetch('user', ['KAN-2', 'SEC-7', 'KAN-1'], ['summary'])]: ok({
      issues: [issue('KAN-1', 'Retire API v1'), kan2],
    }),
    [cql('user', 'type = page and id in (501,502,503)', '')]: ok({
      results: [page('501', 'Retirement plan'), page('503', 'Quarterly roadmap')],
    }),
  };
  const anaCanRead: ReadonlySet<ObjectId> = new Set<ObjectId>([
    'jira:KAN-1',
    'jira:KAN-2',
    'jira:SEC-7',
    'jira-comment:10001',
    'jira-comment:10002',
    'confluence:501',
    'confluence:502',
    'confluence:503',
  ]);
  const benCanRead: ReadonlySet<ObjectId> = new Set<ObjectId>([
    'jira:KAN-1',
    'jira:KAN-2',
    'jira-comment:10001',
    'confluence:501',
    'confluence:503',
  ]);

  const openAsAna = async () => {
    const site = recordedSite(asAna);
    const lenses = await createLensReads({
      request: site.request,
      scenarios: [],
      logger: quietLogger,
    }).readForOpen({
      workItemKey: 'KAN-1',
      initiator: ana.accountId,
      other: { kind: 'account', accountId: ben.accountId },
    });
    return { site, lenses };
  };

  it('reads the initiator lens as the initiator at open: linked work items, comments and pages they can read', async () => {
    const { site, lenses } = await openAsAna();
    expect(site.unrecorded).toEqual([]);
    if (lenses.kind !== 'real') throw new Error('expected a real open');
    expect(lenses.workItem).toMatchObject({ objectId: 'jira:KAN-1', seedKey: null });
    expect(lenses.assignee).toEqual(ana);
    expect(lenses.initiator.displayName).toBe('Ana');
    expect(lenses.other).toEqual({ accountId: 'ben-2', displayName: 'Ben' });
    expect(ids(lenses.initiator.lens.objects)).toEqual([
      'jira:KAN-2',
      'jira:SEC-7',
      'jira-comment:10001',
      'jira-comment:10002',
      'confluence:501',
      'confluence:502',
      'confluence:503',
    ]);
    expect(lenses.initiator.lens.cardStatus).toBe('missing');
    expect(
      lenses.initiator.lens.objects.find((o) => o.objectId === 'jira-comment:10002'),
    ).toMatchObject({
      restricted: true,
      parentWorkItemKey: 'KAN-1',
      linkedToWorkItem: true,
    });
    expect(
      lenses.initiator.lens.objects.find((o) => o.objectId === 'confluence:503'),
    ).toMatchObject({
      linkedToWorkItem: false,
      excerpt: 'Quarterly roadmap & its notes.',
      sourceUrl: '/wiki/spaces/ENG/pages/503',
    });
    expect(site.calls).toHaveLength(7);
  });

  it('reads the invitee lens as the invitee at accept, and which of the initiator objects they can read', async () => {
    const { lenses: opened } = await openAsAna();
    if (opened.kind !== 'real') throw new Error('expected a real open');
    const site = recordedSite(asBen);
    const accepted = await createLensReads({
      request: site.request,
      scenarios: [],
      logger: quietLogger,
    }).readForAccept({
      workItemKey: 'KAN-1',
      invitee: ben.accountId,
      initiatorObjects: opened.initiator.lens.objects,
    });
    expect(site.unrecorded).toEqual([]);
    expect(ids(accepted.invitee.objects)).toEqual([
      'jira:KAN-2',
      'jira-comment:10001',
      'confluence:501',
      'confluence:503',
    ]);
    expect(accepted.initiatorReadable).toEqual([
      'jira:KAN-2',
      'jira-comment:10001',
      'confluence:501',
      'confluence:503',
    ]);
    expect(site.calls).toHaveLength(8);
  });

  it('checks as the initiator at approve which of the invitee objects they can read', async () => {
    const site = recordedSite(asAna);
    const inviteeObjects: readonly ReaderCheck[] = [
      { objectId: 'jira:KAN-2', restricted: false, parentWorkItemKey: null },
      { objectId: 'jira-comment:10001', restricted: false, parentWorkItemKey: 'KAN-1' },
      { objectId: 'confluence:501', restricted: false, parentWorkItemKey: null },
      { objectId: 'confluence:503', restricted: false, parentWorkItemKey: null },
    ];
    const approved = await createLensReads({
      request: site.request,
      scenarios: [],
      logger: quietLogger,
    }).readForApprove({ workItemKey: 'KAN-1', initiator: ana.accountId, inviteeObjects });
    expect(site.unrecorded).toEqual([]);
    expect(approved.inviteeReadable).toEqual(ids(inviteeObjects));
    expect(site.calls).toHaveLength(3);
  });

  it('puts no object in a lens or a readers set that its person cannot read', async () => {
    const { lenses: opened } = await openAsAna();
    if (opened.kind !== 'real') throw new Error('expected a real open');
    const accepted = await createLensReads({
      request: recordedSite(asBen).request,
      scenarios: [],
      logger: quietLogger,
    }).readForAccept({
      workItemKey: 'KAN-1',
      invitee: ben.accountId,
      initiatorObjects: opened.initiator.lens.objects,
    });
    for (const id of ids(opened.initiator.lens.objects)) expect(anaCanRead.has(id)).toBe(true);
    for (const id of ids(accepted.invitee.objects)) expect(benCanRead.has(id)).toBe(true);
    for (const id of accepted.initiatorReadable) expect(benCanRead.has(id)).toBe(true);
    expect(accepted.initiatorReadable).not.toContain('jira-comment:10002');
  });

  it('refuses to read for an account that is not the person present', async () => {
    const reads = createLensReads({
      request: recordedSite(asBen).request,
      scenarios: [],
      logger: quietLogger,
    });
    await expect(
      reads.readForAccept({ workItemKey: 'KAN-1', invitee: ana.accountId, initiatorObjects: [] }),
    ).rejects.toThrow(new LensError('not-the-present-user'));
    await expect(
      reads.readForApprove({ workItemKey: 'KAN-1', initiator: ana.accountId, inviteeObjects: [] }),
    ).rejects.toThrow(new LensError('not-the-present-user'));
  });

  it('degrades to a Jira-only lens with no_confluence when Confluence is absent', async () => {
    for (const absent of [status(404), status(403), 'rejected' as const]) {
      const site = recordedSite({ ...asBen, [cql('user', pageQuery, 'body.storage')]: absent });
      const accepted = await createLensReads({
        request: site.request,
        scenarios: [],
        logger: quietLogger,
      }).readForAccept({
        workItemKey: 'KAN-1',
        invitee: ben.accountId,
        initiatorObjects: [],
      });
      expect(site.unrecorded).toEqual([]);
      expect(ids(accepted.invitee.objects)).toEqual(['jira:KAN-2', 'jira-comment:10001']);
      expect(accepted.invitee.cardStatus).toBe('no_confluence');
    }
  });
});

describe('the reader check', () => {
  const check = (objectId: ObjectId, parentWorkItemKey: string | null = null): ReaderCheck => ({
    objectId,
    restricted: false,
    parentWorkItemKey,
  });
  const approve = (recorded: Recorded, inviteeObjects: readonly ReaderCheck[]) => {
    const site = recordedSite({
      [myself]: ok({ accountId: 'ana-1', displayName: 'Ana' }),
      ...recorded,
    });
    return createLensReads({ request: site.request, scenarios: [], logger: quietLogger })
      .readForApprove({ workItemKey: 'KAN-1', initiator: 'ana-1', inviteeObjects })
      .then((result) => ({ ...result, site }));
  };

  it('keeps a restricted comment owner-only even when its work item is readable', async () => {
    const { inviteeReadable, site } = await approve(
      { [bulkFetch('user', ['KAN-1'], ['summary'])]: ok({ issues: [issue('KAN-1', 'Retire')] }) },
      [check('jira-comment:7', 'KAN-1'), { ...check('jira-comment:8', 'KAN-1'), restricted: true }],
    );
    expect(inviteeReadable).toEqual(['jira-comment:7']);
    expect(site.unrecorded).toEqual([]);
  });

  it('reads nothing as readable when a check fails, is absent or returns another key', async () => {
    const objects = [check('jira:KAN-2'), check('confluence:501')];
    const failed = await approve(
      {
        [bulkFetch('user', ['KAN-2'], ['summary'])]: status(500),
        [cql('user', 'type = page and id in (501)', '')]: status(404),
      },
      objects,
    );
    expect(failed.inviteeReadable).toEqual([]);
    const moved = await approve(
      {
        [bulkFetch('user', ['KAN-2'], ['summary'])]: ok({ issues: [issue('OPS-9', 'Moved')] }),
        [cql('user', 'type = page and id in (501)', '')]: ok({ results: [page('502', 'Other')] }),
      },
      objects,
    );
    expect(moved.inviteeReadable).toEqual([]);
    expect(moved.site.unrecorded).toEqual([]);
  });

  it('sends nothing for ids that are never readable by the other seat', async () => {
    const { inviteeReadable, site } = await approve({}, [
      check('decision:4'),
      check('history:sync-1'),
      check('jira-comment:7'),
      check('jira-comment:abc', 'KAN-1'),
      check('jira:kan-1'),
      check('confluence:12a'),
    ]);
    expect(inviteeReadable).toEqual([]);
    expect(site.calls).toEqual([myself]);
  });
});

describe('the persona lenses of a demo open on recorded responses', () => {
  const tag = (seedKey: string, persona: string | null, readers: readonly string[]) => ({
    scenarioId: 'settings-sync',
    seedKey,
    persona,
    readers,
  });
  const comment = (id: string, words: string, seedTag: unknown, restricted = false) => ({
    id,
    body: doc(words),
    properties: [{ key: 'breakoutbubble_seed', value: seedTag }],
    ...(restricted ? { visibility: { type: 'group', value: 'backend' } } : {}),
  });
  const scenario: LensScenario = {
    id: 'settings-sync',
    personas: {
      alex: { displayName: 'Alex', domain: 'product', card: { seedKey: 'alex-card' } },
      sam: { displayName: 'Sam', domain: 'backend', card: { seedKey: 'sam-card' } },
    },
  };
  const tagged = (key: string, summary: string, seedTag: unknown, commentIds: string[] = []) => ({
    ...issue(key, summary, { comment: { comments: commentIds.map((id) => ({ id })) } }),
    properties: { breakoutbubble_seed: seedTag },
  });
  const demo1 = {
    ...issue('DEMO-1', 'Ship settings sync', {
      assignee: null,
      issuelinks: [{ outwardIssue: { key: 'DEMO-2' } }],
    }),
    properties: { breakoutbubble_seed: tag('sync-1', null, ['alex', 'sam']) },
  };
  const jql = {
    jql: 'breakoutbubble_scenario = "settings-sync" ORDER BY key ASC',
    fields: ['summary', 'description', 'comment'],
    properties: ['breakoutbubble_seed'],
    maxResults: 100,
  };
  const pagesCql = cql(
    'app',
    'type = page and breakoutbubble_scenario = "settings-sync"',
    'body.storage,metadata.properties.breakoutbubble_seed',
  );
  const recorded: Recorded = {
    [getWorkItem('user', 'DEMO-1')]: ok(demo1),
    [getRemoteLinks('app', 'DEMO-1')]: ok([remoteLink('601')]),
    [`app jira POST /rest/api/3/search/jql ${JSON.stringify(jql)}`]: ok({
      issues: [
        tagged('DEMO-1', 'Ship settings sync', tag('sync-1', null, ['alex', 'sam']), [
          '20001',
          '20002',
        ]),
        tagged('DEMO-2', 'Sync usage numbers', tag('sync-usage', 'alex', ['alex', 'sam'])),
        tagged('DEMO-3', 'Sync storage limits', tag('sync-storage', 'sam', ['sam']), ['20003']),
        tagged('DEMO-4', 'Untagged', { seedKey: 'x' }),
        tagged('DEMO-5', 'Other scenario', {
          ...tag('x', 'alex', ['alex']),
          scenarioId: 'release-go-no-go',
        }),
      ],
      isLast: true,
    }),
    [`app jira POST /rest/api/3/comment/list?expand=properties ${JSON.stringify({ ids: [20001, 20002, 20003] })}`]:
      ok({
        values: [
          comment('20001', 'Users asked for it.', tag('sync-ask', 'alex', ['alex', 'sam'])),
          comment('20002', 'Quota is tight.', tag('sync-quota', 'sam', ['alex', 'sam']), true),
          comment('20003', 'Limits stay.', tag('sync-limits', 'sam', ['alex', 'sam'])),
        ],
      }),
    [pagesCql]: ok({
      results: [
        page('601', 'Sync PRD', tag('sync-prd', 'alex', ['alex', 'sam'])),
        page('602', "Alex's agent card", tag('alex-card', 'alex', ['alex'])),
        page('603', "Sam's agent card", tag('sam-card', 'sam', ['sam'])),
        page('604', 'Storage cost sheet', tag('sync-cost', 'sam', ['sam'])),
        page('605', 'Sync API notes', tag('sync-api', 'sam', ['alex', 'sam'])),
      ],
      _links: {},
    }),
  };
  const alexCanRead: ReadonlySet<ObjectId> = new Set<ObjectId>([
    'jira:DEMO-2',
    'jira-comment:20001',
    'confluence:601',
    'confluence:602',
    'confluence:605',
  ]);
  const samCanRead: ReadonlySet<ObjectId> = new Set<ObjectId>([
    'jira:DEMO-2',
    'jira:DEMO-3',
    'jira-comment:20001',
    'jira-comment:20002',
    'jira-comment:20003',
    'confluence:601',
    'confluence:603',
    'confluence:604',
    'confluence:605',
  ]);

  const openDemo = async (site: ReturnType<typeof recordedSite>): Promise<OpenLenses> =>
    createLensReads({
      request: site.request,
      scenarios: [scenario],
      logger: quietLogger,
    }).readForOpen({
      workItemKey: 'DEMO-1',
      initiator: 'ana-1',
      other: { kind: 'persona', persona: 'sam' },
    });

  it('returns exactly each persona tagged objects, readers from the tags', async () => {
    const site = recordedSite(recorded);
    const lenses = await openDemo(site);
    expect(site.unrecorded).toEqual([]);
    if (lenses.kind !== 'demo') throw new Error('expected a demo open');
    expect(lenses.scenarioId).toBe('settings-sync');
    expect(lenses.workItem).toMatchObject({ objectId: 'jira:DEMO-1', seedKey: 'sync-1' });
    expect(lenses.initiator).toMatchObject({
      persona: 'alex',
      displayName: 'Alex',
      domain: 'product',
    });
    expect(lenses.other).toMatchObject({ persona: 'sam', displayName: 'Sam', domain: 'backend' });
    expect(ids(lenses.initiator.lens.objects)).toEqual([
      'jira:DEMO-2',
      'jira-comment:20001',
      'confluence:601',
      'confluence:602',
    ]);
    expect(ids(lenses.other.lens.objects)).toEqual([
      'jira:DEMO-3',
      'jira-comment:20002',
      'jira-comment:20003',
      'confluence:603',
      'confluence:604',
      'confluence:605',
    ]);
    expect(lenses.initiator.lens.objects.map((o) => o.seedKey)).toEqual([
      'sync-usage',
      'sync-ask',
      'sync-prd',
      'alex-card',
    ]);
    expect(lenses.initiator.lens.objects.map((o) => o.linkedToWorkItem)).toEqual([
      true,
      true,
      true,
      false,
    ]);
    expect([lenses.initiator.lens.cardStatus, lenses.other.lens.cardStatus]).toEqual([
      'present',
      'present',
    ]);
    expect(lenses.initiator.readableByOther).toEqual([
      'jira:DEMO-2',
      'jira-comment:20001',
      'confluence:601',
    ]);
    expect(lenses.other.readableByOther).toEqual(['confluence:605']);
    expect(site.calls).toHaveLength(5);
  });

  it('puts no object in a lens or a readers set that its persona cannot read', async () => {
    const lenses = await openDemo(recordedSite(recorded));
    if (lenses.kind !== 'demo') throw new Error('expected a demo open');
    for (const id of ids(lenses.initiator.lens.objects)) expect(alexCanRead.has(id)).toBe(true);
    for (const id of ids(lenses.other.lens.objects)) expect(samCanRead.has(id)).toBe(true);
    for (const id of lenses.initiator.readableByOther) expect(samCanRead.has(id)).toBe(true);
    for (const id of lenses.other.readableByOther) expect(alexCanRead.has(id)).toBe(true);
    expect(
      lenses.other.lens.objects.find((o) => o.objectId === 'jira-comment:20002'),
    ).toMatchObject({
      restricted: true,
      parentWorkItemKey: 'DEMO-1',
    });
  });

  it('degrades both persona lenses to Jira only with no_confluence when Confluence is absent', async () => {
    for (const absent of [status(404), 'rejected' as const]) {
      const lenses = await openDemo(recordedSite({ ...recorded, [pagesCql]: absent }));
      if (lenses.kind !== 'demo') throw new Error('expected a demo open');
      expect(ids(lenses.initiator.lens.objects)).toEqual(['jira:DEMO-2', 'jira-comment:20001']);
      expect(lenses.other.lens.cardStatus).toBe('no_confluence');
      expect(lenses.other.readableByOther).toEqual([]);
    }
  });

  it('opens no demo on a work item without a demo tag or a scenario the reads were not given', async () => {
    const untagged = recordedSite({
      ...recorded,
      [getWorkItem('user', 'DEMO-1')]: ok({ ...demo1, properties: {} }),
    });
    await expect(openDemo(untagged)).rejects.toThrow(new LensError('not-a-demo-work-item'));
    const site = recordedSite(recorded);
    await expect(
      createLensReads({ request: site.request, scenarios: [], logger: quietLogger }).readForOpen({
        workItemKey: 'DEMO-1',
        initiator: 'ana-1',
        other: { kind: 'persona', persona: 'sam' },
      }),
    ).rejects.toThrow(new LensError('scenario-not-cast'));
    expect(site.calls).toEqual([getWorkItem('user', 'DEMO-1')]);
  });
});
