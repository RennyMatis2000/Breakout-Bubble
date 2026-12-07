import { describe, expect, it } from 'vitest';
import type { LensObject, ObjectId, OpenLenses, ReaderCheck } from '../domain';
import { createLogger } from '../log';
import type { LensScenario } from './reads';
import { createCastLensReads, createLensReads } from './reads';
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
const cardSearch = `user confluence GET /wiki/rest/api/content/search?${q({
  cql: 'type = page and label = "breakout-bubble-card" and creator = currentUser() order by created desc',
  limit: '1',
  expand: 'body.storage',
})}`;
const noCard = ok({ results: [], _links: {} });
const myself = 'user jira GET /rest/api/3/myself';
const commentList = (
  as: string,
  commentIds: readonly number[],
  { tags = false, startAt = 0 }: { readonly tags?: boolean; readonly startAt?: number } = {},
) => {
  const query = q({
    ...(tags ? { expand: 'properties' } : {}),
    ...(startAt === 0 ? {} : { startAt: String(startAt) }),
  });
  return `${as} jira POST /rest/api/3/comment/list${query === '' ? '' : `?${query}`} ${JSON.stringify({ ids: commentIds })}`;
};
const commentPage = (values: readonly unknown[], startAt = 0, isLast = true): LensResponse =>
  ok({ startAt, maxResults: 1000, total: values.length, isLast, values });
const commentSelf = (issueId: string, commentId: string) =>
  `https://example.atlassian.net/rest/api/3/issue/${issueId}/comment/${commentId}`;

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
  const kan1Checked = { ...issue('KAN-1', 'Retire API v1'), id: '10100' };
  const ordinary = {
    id: '10001',
    self: commentSelf('10100', '10001'),
    body: doc('Clients move by March.'),
  };
  const internal = {
    id: '10002',
    self: commentSelf('10100', '10002'),
    body: doc('Legal hold on the v1 audit logs.'),
    visibility: { type: 'role', value: 'Administrators', identifier: 'Administrators' },
  };
  const pageQuery = 'type = page and (id in (501,502) or text ~ "\\"KAN-1\\"")';
  const open501 = page('501', 'Retirement plan');
  const restricted502 = page('502', 'Incident postmortem');
  const mention503 = page('503', 'Quarterly roadmap');

  const shared: Recorded = {
    [getRemoteLinks('user', 'KAN-1')]: ok([remoteLink('501'), remoteLink('502')]),
    [cardSearch]: noCard,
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
      issues: [kan1Checked, kan2],
    }),
    [cql('user', 'type = page and id in (501,503)', '')]: ok({
      results: [page('501', 'Retirement plan'), page('503', 'Quarterly roadmap')],
    }),
    [commentList('user', [10001])]: commentPage([ordinary]),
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
      issues: [kan1Checked, kan2],
    }),
    [cql('user', 'type = page and id in (501,502,503)', '')]: ok({
      results: [page('501', 'Retirement plan'), page('503', 'Quarterly roadmap')],
    }),
    [commentList('user', [10001])]: commentPage([ordinary]),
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
    expect(site.calls).toHaveLength(8);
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
    expect(site.calls).toHaveLength(10);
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
    expect(site.calls).toHaveLength(4);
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

  it('refuses a real open, an accept or an approve for an account that is not the person present', async () => {
    const reads = createLensReads({
      request: recordedSite({ ...asAna, ...asBen, [otherAccountQuery]: ok(ben) }).request,
      scenarios: [],
      logger: quietLogger,
    });
    await expect(
      reads.readForOpen({
        workItemKey: 'KAN-1',
        initiator: ana.accountId,
        other: { kind: 'account', accountId: ben.accountId },
      }),
    ).rejects.toThrow(new LensError('not-the-present-user'));
    await expect(
      reads.readForAccept({ workItemKey: 'KAN-1', invitee: ana.accountId, initiatorObjects: [] }),
    ).rejects.toThrow(new LensError('not-the-present-user'));
    await expect(
      reads.readForApprove({ workItemKey: 'KAN-1', initiator: ana.accountId, inviteeObjects: [] }),
    ).rejects.toThrow(new LensError('not-the-present-user'));
  });

  it('marks a JSM internal comment restricted in the lens, so it stays with its own seat', async () => {
    const jsdInternal = {
      id: '10003',
      self: commentSelf('10100', '10003'),
      body: doc('Customer is on the legacy plan.'),
      jsdPublic: false,
    };
    const site = recordedSite({
      ...asAna,
      [getComments('KAN-1')]: ok({ comments: [ordinary, jsdInternal], total: 2 }),
    });
    const lenses = await createLensReads({
      request: site.request,
      scenarios: [],
      logger: quietLogger,
    }).readForOpen({
      workItemKey: 'KAN-1',
      initiator: ana.accountId,
      other: { kind: 'account', accountId: ben.accountId },
    });
    if (lenses.kind !== 'real') throw new Error('expected a real open');
    const restrictedOf = (id: ObjectId) =>
      lenses.initiator.lens.objects.find((o) => o.objectId === id)?.restricted;
    expect([restrictedOf('jira-comment:10001'), restrictedOf('jira-comment:10003')]).toEqual([
      false,
      true,
    ]);
  });

  it('puts at most the first 100 remote-linked pages into one CQL', async () => {
    const linkedIds = Array.from({ length: 3000 }, (_, index) => String(700_000 + index));
    const firstHundred = linkedIds.slice(0, 100).join(',');
    const site = recordedSite({
      ...asAna,
      [getRemoteLinks('user', 'KAN-1')]: ok(linkedIds.map(remoteLink)),
      [cql(
        'user',
        `type = page and (id in (${firstHundred}) or text ~ "\\"KAN-1\\"")`,
        'body.storage',
      )]: ok({ results: [page('700000', 'First linked page'), mention503], _links: {} }),
    });
    const lenses = await createLensReads({
      request: site.request,
      scenarios: [],
      logger: quietLogger,
    }).readForOpen({
      workItemKey: 'KAN-1',
      initiator: ana.accountId,
      other: { kind: 'account', accountId: ben.accountId },
    });
    if (lenses.kind !== 'real') throw new Error('expected a real open');
    expect(site.unrecorded).toEqual([]);
    expect(site.calls).toHaveLength(8);
    expect(
      lenses.initiator.lens.objects
        .filter((o) => o.kind === 'page')
        .map((o) => [o.objectId, o.linkedToWorkItem]),
    ).toEqual([
      ['confluence:700000', true],
      ['confluence:503', false],
    ]);
  });

  it('fails the read when the work item has moved to another key or the page search fails', async () => {
    const open = (recorded: Recorded) =>
      createLensReads({
        request: recordedSite(recorded).request,
        scenarios: [],
        logger: quietLogger,
      }).readForOpen({
        workItemKey: 'KAN-1',
        initiator: ana.accountId,
        other: { kind: 'account', accountId: ben.accountId },
      });
    await expect(
      open({ ...asAna, [getWorkItem('user', 'KAN-1')]: ok({ ...kan1, key: 'OPS-9' }) }),
    ).rejects.toThrow(new LensError('work-item-moved'));
    await expect(
      open({ ...asAna, [cql('user', pageQuery, 'body.storage')]: status(500) }),
    ).rejects.toThrow(new LensError('pages-http-500'));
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

  it("puts the person's newest agent card first as kind card, once, with an excerpt of at most 1,500 characters", async () => {
    const card = {
      ...page('701', "Ana's agent card"),
      body: { storage: { value: `<p>${'Ship safely. '.repeat(200)}KAN-1</p>` } },
    };
    const site = recordedSite({
      ...asAna,
      [cardSearch]: ok({ results: [card], _links: {} }),
      [cql('user', pageQuery, 'body.storage')]: ok({
        results: [open501, restricted502, mention503, card],
        _links: {},
      }),
    });
    const lenses = await createLensReads({
      request: site.request,
      scenarios: [],
      logger: quietLogger,
    }).readForOpen({
      workItemKey: 'KAN-1',
      initiator: ana.accountId,
      other: { kind: 'account', accountId: ben.accountId },
    });
    if (lenses.kind !== 'real') throw new Error('expected a real open');
    expect(site.unrecorded).toEqual([]);
    expect(site.calls).toContain(cardSearch);
    const [first, ...rest] = lenses.initiator.lens.objects;
    expect(first).toMatchObject({
      objectId: 'confluence:701',
      kind: 'card',
      title: "Ana's agent card",
      linkedToWorkItem: false,
      seedKey: null,
    });
    expect(first?.excerpt).toHaveLength(1_500);
    expect(ids(rest)).not.toContain('confluence:701');
    expect(lenses.initiator.lens.cardStatus).toBe('present');
  });

  it('says why a seat has no card: no labelled page, or no Confluence for the card search, and fails the read when the search fails', async () => {
    const accept = (recorded: Recorded) =>
      createLensReads({
        request: recordedSite(recorded).request,
        scenarios: [],
        logger: quietLogger,
      }).readForAccept({ workItemKey: 'KAN-1', invitee: ben.accountId, initiatorObjects: [] });
    const missing = await accept(asBen);
    expect(missing.invitee.cardStatus).toBe('missing');
    expect(missing.invitee.objects.some((object) => object.kind === 'card')).toBe(false);
    for (const absent of [status(404), status(401), 'rejected' as const]) {
      const none = await accept({ ...asBen, [cardSearch]: absent });
      expect(none.invitee.cardStatus).toBe('no_confluence');
    }
    await expect(accept({ ...asBen, [cardSearch]: status(500) })).rejects.toThrow(
      new LensError('card-http-500'),
    );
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

  const kan1 = ok({ issues: [{ ...issue('KAN-1', 'Retire'), id: '10100' }] });
  const onKan1 = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    self: commentSelf('10100', id),
    body: doc('Clients move by March.'),
    ...extra,
  });

  it('keeps a restricted comment owner-only even when its work item is readable', async () => {
    const { inviteeReadable, site } = await approve(
      {
        [bulkFetch('user', ['KAN-1'], ['summary'])]: kan1,
        [commentList('user', [7])]: commentPage([onKan1('7')]),
      },
      [check('jira-comment:7', 'KAN-1'), { ...check('jira-comment:8', 'KAN-1'), restricted: true }],
    );
    expect(inviteeReadable).toEqual(['jira-comment:7']);
    expect(site.unrecorded).toEqual([]);
  });

  it('reads a comment as readable only when the comment list returns it now, unrestricted, on its work item', async () => {
    const objects = [check('jira-comment:10001', 'KAN-1')];
    const now = (answer: LensResponse) =>
      approve(
        {
          [bulkFetch('user', ['KAN-1'], ['summary'])]: kan1,
          [commentList('user', [10001])]: answer,
        },
        objects,
      ).then(({ inviteeReadable }) => inviteeReadable);
    expect(await now(commentPage([onKan1('10001')]))).toEqual(['jira-comment:10001']);
    const notReadable = [
      commentPage([]),
      commentPage([onKan1('10001', { visibility: { type: 'role', value: 'Administrators' } })]),
      commentPage([onKan1('10001', { visibility: { type: 'group', value: 'legal' } })]),
      commentPage([onKan1('10001', { jsdPublic: false })]),
      commentPage([onKan1('10001', { self: commentSelf('10200', '10001') })]),
      commentPage([onKan1('10001', { self: undefined })]),
      status(500),
      ok({ values: [onKan1('10001')] }),
      ok({ startAt: 0, isLast: true, values: 'none' }),
    ];
    for (const answer of notReadable) expect(await now(answer)).toEqual([]);
  });

  it('follows every page of the comment list and fails closed on a malformed page', async () => {
    const objects = [check('jira-comment:10001', 'KAN-1'), check('jira-comment:10002', 'KAN-1')];
    const firstPage = commentPage(
      [onKan1('10002', { visibility: { type: 'role', value: 'Administrators' } })],
      0,
      false,
    );
    const pages = (second: LensResponse) =>
      approve(
        {
          [bulkFetch('user', ['KAN-1'], ['summary'])]: kan1,
          [commentList('user', [10001, 10002])]: firstPage,
          [commentList('user', [10001, 10002], { startAt: 1 })]: second,
        },
        objects,
      );
    const followed = await pages(commentPage([onKan1('10001')], 1));
    expect(followed.inviteeReadable).toEqual(['jira-comment:10001']);
    expect(followed.site.unrecorded).toEqual([]);
    expect(followed.site.calls).toHaveLength(4);
    for (const malformed of [
      commentPage([onKan1('10001')], 0),
      ok({ startAt: 1, values: [onKan1('10001')] }),
      commentPage([], 1, false),
    ])
      expect((await pages(malformed)).inviteeReadable).toEqual([]);
  });

  it('fails closed after 10 pages of a comment list that never ends', async () => {
    const endless: Recorded = Object.fromEntries(
      Array.from({ length: 20 }, (_, startAt) => [
        commentList('user', [10001], { startAt }),
        commentPage([onKan1('10001')], startAt, false),
      ]),
    );
    const { inviteeReadable, site } = await approve(
      { [bulkFetch('user', ['KAN-1'], ['summary'])]: kan1, ...endless },
      [check('jira-comment:10001', 'KAN-1')],
    );
    expect(inviteeReadable).toEqual([]);
    expect(site.unrecorded).toEqual([]);
    expect(site.calls.filter((call) => call.includes('/comment/list'))).toHaveLength(10);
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
  const issueIds: Readonly<Record<string, string>> = {
    'DEMO-1': '30001',
    'DEMO-2': '30002',
    'DEMO-3': '30003',
    'DEMO-4': '30004',
    'DEMO-5': '30005',
    'HR-9': '40009',
  };
  const comment = (
    id: string,
    onKey: string,
    words: string,
    seedTag: unknown,
    restricted = false,
  ) => ({
    id,
    self: commentSelf(issueIds[onKey] ?? '0', id),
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
    objects: [
      { kind: 'work_item', seedKey: 'sync-usage' },
      { kind: 'comment', seedKey: 'sync-ask' },
      { kind: 'page', seedKey: 'sync-prd' },
      { kind: 'page', seedKey: 'sync-cost' },
      { kind: 'page', seedKey: 'sync-api' },
      { kind: 'page', seedKey: 'sync-misfiled' },
    ],
  };
  const tagged = (key: string, summary: string, seedTag: unknown, commentIds: string[] = []) => ({
    id: issueIds[key],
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
    'type = page and (breakoutbubble_scenario = "settings-sync" or breakoutbubble_seedkey in ("alex-card", "sam-card", "sync-prd", "sync-cost", "sync-api", "sync-misfiled"))',
    'body.storage,metadata.properties.breakoutbubble_seed',
  );
  const scenarioOnlyPagesCql = cql(
    'app',
    'type = page and breakoutbubble_scenario = "settings-sync"',
    'body.storage,metadata.properties.breakoutbubble_seed',
  );
  const seededComments = {
    ask: comment(
      '20001',
      'DEMO-1',
      'Users asked for it.',
      tag('sync-ask', 'alex', ['alex', 'sam']),
    ),
    quota: comment(
      '20002',
      'DEMO-1',
      'Quota is tight.',
      tag('sync-quota', 'sam', ['alex', 'sam']),
      true,
    ),
    limits: comment('20003', 'DEMO-3', 'Limits stay.', tag('sync-limits', 'sam', ['alex', 'sam'])),
    misfiled: comment(
      '20004',
      'DEMO-3',
      'Storage cap is 2 GB per tenant.',
      tag('sync-cap', 'alex', ['alex', 'sam']),
    ),
    unseen: comment(
      '20005',
      'DEMO-1',
      'Sam-only legal note the opener cannot see.',
      tag('sync-legal', 'sam', ['alex', 'sam']),
    ),
    moved: comment(
      '20006',
      'DEMO-1',
      'Board note on the launch budget.',
      tag('sync-budget', 'alex', ['alex', 'sam']),
    ),
  };
  const searchCall = `app jira POST /rest/api/3/search/jql ${JSON.stringify(jql)}`;
  const searchIssues = [
    tagged('DEMO-1', 'Ship settings sync', tag('sync-1', null, ['alex', 'sam']), [
      '20001',
      '20002',
      '20005',
      '20006',
    ]),
    tagged('DEMO-2', 'Sync usage numbers', tag('sync-usage', 'alex', ['alex', 'sam'])),
    tagged('DEMO-3', 'Sync storage limits', tag('sync-storage', 'sam', ['sam']), [
      '20003',
      '20004',
    ]),
    tagged('DEMO-4', 'Untagged', { seedKey: 'x' }),
    tagged('DEMO-5', 'Other scenario', {
      ...tag('x', 'alex', ['alex']),
      scenarioId: 'release-go-no-go',
    }),
    tagged('HR-9', 'Layoff list', tag('x-1', 'alex', ['alex', 'sam'])),
  ];
  const seededPages = [
    page('601', 'Sync PRD', tag('sync-prd', 'alex', ['alex', 'sam'])),
    page('602', "Alex's agent card", tag('alex-card', 'alex', ['alex'])),
    page('603', "Sam's agent card", tag('sam-card', 'sam', ['sam'])),
    page('604', 'Storage cost sheet', tag('sync-cost', 'sam', ['sam'])),
    page('605', 'Sync API notes', tag('sync-api', 'sam', ['alex', 'sam'])),
    page('606', 'Misfiled notes', tag('sync-misfiled', 'alex', ['sam'])),
    page('9001', 'Board-only salary bands', tag('x-2', 'alex', ['alex', 'sam'])),
    page('607', 'Release cost sheet', {
      ...tag('sync-cost', 'alex', ['alex', 'sam']),
      scenarioId: 'release-go-no-go',
    }),
  ];
  const userBulkFetch = bulkFetch('user', ['DEMO-2', 'DEMO-3', 'HR-9'], ['summary']);
  const userComments = commentList('user', [20001, 20002, 20003, 20005, 20006]);
  const userPages = cql('user', 'type = page and id in (601,602,603,604,605,9001)', '');
  const recorded: Recorded = {
    [myself]: ok({ accountId: 'ana-1', displayName: 'Ana' }),
    [getWorkItem('user', 'DEMO-1')]: ok(demo1),
    [getRemoteLinks('app', 'DEMO-1')]: ok([remoteLink('601')]),
    [searchCall]: ok({ issues: searchIssues, isLast: true }),
    [commentList('app', [20001, 20002, 20005, 20006, 20003, 20004], { tags: true })]: commentPage(
      Object.values(seededComments),
    ),
    [pagesCql]: ok({
      results: seededPages,
      _links: {},
    }),
    [userBulkFetch]: ok({
      issues: [
        tagged('DEMO-2', 'Sync usage numbers', null),
        tagged('DEMO-3', 'Sync storage limits', null),
      ],
    }),
    [userComments]: commentPage([
      seededComments.ask,
      seededComments.quota,
      seededComments.limits,
      { ...seededComments.moved, self: commentSelf(issueIds['DEMO-3'] ?? '0', '20006') },
    ]),
    [userPages]: ok({
      results: ['601', '602', '603', '604', '605'].map((id) => page(id, `Page ${id}`)),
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
      'confluence:602',
      'jira:DEMO-2',
      'jira-comment:20001',
      'confluence:601',
    ]);
    expect(ids(lenses.other.lens.objects)).toEqual([
      'confluence:603',
      'jira:DEMO-3',
      'jira-comment:20002',
      'jira-comment:20003',
      'confluence:604',
      'confluence:605',
    ]);
    expect(lenses.initiator.lens.objects.map((o) => o.seedKey)).toEqual([
      'alex-card',
      'sync-usage',
      'sync-ask',
      'sync-prd',
    ]);
    expect(lenses.initiator.lens.objects.map((o) => o.kind)).toEqual([
      'card',
      'work_item',
      'comment',
      'page',
    ]);
    expect(lenses.other.lens.objects[0]).toMatchObject({ kind: 'card', seedKey: 'sam-card' });
    expect(lenses.initiator.lens.objects.map((o) => o.linkedToWorkItem)).toEqual([
      false,
      true,
      true,
      true,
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
    expect(site.calls).toHaveLength(9);
  });

  it('finds a seeded page whose scenario Confluence indexed wrongly through its seed key', async () => {
    const indexedWrongly = new Set(['601', '607']);
    const site = recordedSite({
      ...recorded,
      [scenarioOnlyPagesCql]: ok({
        results: seededPages.filter((found) => !indexedWrongly.has(found.id)),
        _links: {},
      }),
    });
    const lenses = await openDemo(site);
    expect(site.unrecorded).toEqual([]);
    if (lenses.kind !== 'demo') throw new Error('expected a demo open');
    expect(ids(lenses.initiator.lens.objects)).toContain('confluence:601');
    expect(lenses.initiator.readableByOther).toContain('confluence:601');
  });

  it('keeps out of both lenses a page the seed-key search finds whose stored tag names another scenario', async () => {
    const site = recordedSite(recorded);
    const lenses = await openDemo(site);
    if (lenses.kind !== 'demo') throw new Error('expected a demo open');
    const everywhere = [
      ...ids(lenses.initiator.lens.objects),
      ...ids(lenses.other.lens.objects),
      ...lenses.initiator.readableByOther,
      ...lenses.other.readableByOther,
    ];
    expect(everywhere).not.toContain('confluence:607');
    expect(site.calls).toContain(userPages);
  });

  it('keeps out of both lenses a tagged object the person opening the demo cannot read now', async () => {
    const lenses = await openDemo(recordedSite(recorded));
    if (lenses.kind !== 'demo') throw new Error('expected a demo open');
    const everywhere = [
      ...ids(lenses.initiator.lens.objects),
      ...ids(lenses.other.lens.objects),
      ...lenses.initiator.readableByOther,
      ...lenses.other.readableByOther,
    ];
    expect(everywhere).not.toContain('jira:HR-9');
    expect(everywhere).not.toContain('confluence:9001');
    const texts = [...lenses.initiator.lens.objects, ...lenses.other.lens.objects].flatMap((o) => [
      o.title,
      o.excerpt,
    ]);
    expect(texts.join(' ')).not.toMatch(/Layoff|salary/);
  });

  it('keeps out of every lens and readers set a seeded comment the opener cannot read, or reads on another work item', async () => {
    const site = recordedSite(recorded);
    const lenses = await openDemo(site);
    if (lenses.kind !== 'demo') throw new Error('expected a demo open');
    expect(site.calls).toContain(userComments);
    const everywhere = [
      ...ids(lenses.initiator.lens.objects),
      ...ids(lenses.other.lens.objects),
      ...lenses.initiator.readableByOther,
      ...lenses.other.readableByOther,
    ];
    expect(everywhere).not.toContain('jira-comment:20005');
    expect(everywhere).not.toContain('jira-comment:20006');
    const texts = [...lenses.initiator.lens.objects, ...lenses.other.lens.objects].map(
      (o) => o.excerpt,
    );
    expect(texts.join(' ')).not.toMatch(/legal note|launch budget/);
  });

  it('holds a comment only in the lens of a persona its own tag and its work item both name', async () => {
    const lenses = await openDemo(recordedSite(recorded));
    if (lenses.kind !== 'demo') throw new Error('expected a demo open');
    expect(ids(lenses.initiator.lens.objects)).not.toContain('jira-comment:20004');
    expect(ids(lenses.other.lens.objects)).not.toContain('jira-comment:20004');
    expect(ids(lenses.initiator.lens.objects)).not.toContain('confluence:606');
  });

  it('fails the open when a present-user check fails, and drops pages when their Confluence is absent', async () => {
    for (const [call, answer, code] of [
      [userBulkFetch, status(500), 'work-items-http-500'],
      [userComments, status(500), 'comments-http-500'],
      [userComments, ok({ values: [] }), 'comments-malformed-page'],
      [userPages, status(500), 'pages-http-500'],
    ] as const)
      await expect(openDemo(recordedSite({ ...recorded, [call]: answer }))).rejects.toThrow(
        new LensError(code),
      );
    const lenses = await openDemo(recordedSite({ ...recorded, [userPages]: status(403) }));
    if (lenses.kind !== 'demo') throw new Error('expected a demo open');
    expect(ids(lenses.initiator.lens.objects)).toEqual(['jira:DEMO-2', 'jira-comment:20001']);
    expect(lenses.initiator.lens.cardStatus).toBe('no_confluence');
  });

  it('refuses a demo open for an initiator who is not the person present', async () => {
    const site = recordedSite({ ...recorded, [myself]: ok({ accountId: 'ben-2' }) });
    await expect(openDemo(site)).rejects.toThrow(new LensError('not-the-present-user'));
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

  it('opens no demo on a work item without a demo tag, one tagged for a persona, or a scenario the reads were not given', async () => {
    const untagged = recordedSite({
      ...recorded,
      [getWorkItem('user', 'DEMO-1')]: ok({ ...demo1, properties: {} }),
    });
    await expect(openDemo(untagged)).rejects.toThrow(new LensError('not-a-demo-work-item'));
    const personaTagged = recordedSite({
      ...recorded,
      [getWorkItem('user', 'DEMO-1')]: ok({
        ...demo1,
        properties: { breakoutbubble_seed: tag('sync-1', 'alex', ['alex', 'sam']) },
      }),
    });
    await expect(openDemo(personaTagged)).rejects.toThrow(new LensError('not-a-demo-work-item'));
    expect(personaTagged.calls).toEqual([myself, getWorkItem('user', 'DEMO-1')]);
    const site = recordedSite(recorded);
    await expect(
      createLensReads({ request: site.request, scenarios: [], logger: quietLogger }).readForOpen({
        workItemKey: 'DEMO-1',
        initiator: 'ana-1',
        other: { kind: 'persona', persona: 'sam' },
      }),
    ).rejects.toThrow(new LensError('scenario-not-cast'));
    expect(site.calls).toEqual([myself, getWorkItem('user', 'DEMO-1')]);
  });

  it('fails a demo open with scenario-not-cast before the cast, and reads both persona lenses after it', async () => {
    const site = recordedSite(recorded);
    const { reads, cast } = createCastLensReads({ request: site.request, logger: quietLogger });
    const { readForOpen } = reads;
    const request = {
      workItemKey: 'DEMO-1',
      initiator: 'ana-1',
      other: { kind: 'persona', persona: 'sam' },
    } as const;
    await expect(readForOpen(request)).rejects.toThrow(new LensError('scenario-not-cast'));
    cast([scenario]);
    const lenses = await readForOpen(request);
    if (lenses.kind !== 'demo') throw new Error('expected a demo open');
    expect(lenses.scenarioId).toBe('settings-sync');
    expect(ids(lenses.initiator.lens.objects)).toEqual([
      'confluence:602',
      'jira:DEMO-2',
      'jira-comment:20001',
      'confluence:601',
    ]);
    expect(ids(lenses.other.lens.objects)).toEqual([
      'confluence:603',
      'jira:DEMO-3',
      'jira-comment:20002',
      'jira-comment:20003',
      'confluence:604',
      'confluence:605',
    ]);
    expect(site.unrecorded).toEqual([]);
  });

  describe('comments past the ones the search embedded', () => {
    const issueComments = (key: string, startAt: number) =>
      `app jira GET /rest/api/3/issue/${key}/comment?${q({
        startAt: String(startAt),
        maxResults: '100',
        orderBy: 'created',
      })}`;
    const issueCommentPage = (commentIds: readonly string[], startAt: number, total: number) =>
      ok({ startAt, maxResults: 100, total, comments: commentIds.map((id) => ({ id })) });
    const embedded: Readonly<Record<string, readonly string[]>> = {
      'DEMO-1': ['20001', '20002', '20005', '20006'],
      'DEMO-3': ['20003', '20004'],
    };
    const withTotals = (totals: Readonly<Record<string, number>>) =>
      searchIssues.map((found) => {
        const total = totals[found.key];
        const comments = (embedded[found.key] ?? []).map((id) => ({ id }));
        return total === undefined
          ? found
          : { ...found, fields: { ...found.fields, comment: { comments, total } } };
      });
    const extra = comment(
      '20007',
      'DEMO-3',
      'Storage alerts fire at 80%.',
      tag('sync-alerts', 'sam', ['alex', 'sam']),
    );
    const appListAll = commentList('app', [20001, 20002, 20005, 20006, 20003, 20004, 20007], {
      tags: true,
    });
    const userListAll = commentList('user', [20001, 20002, 20003, 20005, 20006, 20007]);
    const pastEmbedded: Recorded = {
      ...recorded,
      [searchCall]: ok({ issues: withTotals({ 'DEMO-3': 3 }), isLast: true }),
      [issueComments('DEMO-3', 0)]: issueCommentPage(['20003', '20004', '20007'], 0, 3),
      [appListAll]: commentPage([...Object.values(seededComments), extra]),
      [userListAll]: commentPage([
        seededComments.ask,
        seededComments.quota,
        seededComments.limits,
        { ...seededComments.moved, self: commentSelf(issueIds['DEMO-3'] ?? '0', '20006') },
        extra,
      ]),
    };
    const pagedCalls = (site: ReturnType<typeof recordedSite>) =>
      site.calls.filter((call) => call.includes('/comment?startAt='));

    it('puts in its persona lens a seeded comment found only past the embedded ones', async () => {
      const site = recordedSite(pastEmbedded);
      const lenses = await openDemo(site);
      expect(site.unrecorded).toEqual([]);
      if (lenses.kind !== 'demo') throw new Error('expected a demo open');
      expect(ids(lenses.other.lens.objects)).toContain('jira-comment:20007');
      expect(
        lenses.other.lens.objects.find((o) => o.objectId === 'jira-comment:20007'),
      ).toMatchObject({ seedKey: 'sync-alerts', parentWorkItemKey: 'DEMO-3' });
      expect(ids(lenses.initiator.lens.objects)).not.toContain('jira-comment:20007');
      expect(pagedCalls(site)).toEqual([issueComments('DEMO-3', 0)]);
    });

    it('follows the comment pages until it reaches the total', async () => {
      const site = recordedSite({
        ...pastEmbedded,
        [issueComments('DEMO-3', 0)]: issueCommentPage(['20003', '20004'], 0, 3),
        [issueComments('DEMO-3', 2)]: issueCommentPage(['20007'], 2, 3),
      });
      const lenses = await openDemo(site);
      expect(site.unrecorded).toEqual([]);
      if (lenses.kind !== 'demo') throw new Error('expected a demo open');
      expect(ids(lenses.other.lens.objects)).toContain('jira-comment:20007');
      expect(pagedCalls(site)).toEqual([issueComments('DEMO-3', 0), issueComments('DEMO-3', 2)]);
    });

    it('makes no extra request when the search embedded every comment', async () => {
      const site = recordedSite({
        ...recorded,
        [searchCall]: ok({ issues: withTotals({ 'DEMO-1': 4, 'DEMO-3': 2 }), isLast: true }),
      });
      await openDemo(site);
      expect(site.unrecorded).toEqual([]);
      expect(pagedCalls(site)).toEqual([]);
      expect(site.calls).toHaveLength(9);
    });

    it('asks for at most 1,000 comment ids and pages no further once it has them', async () => {
      const fillers = Array.from({ length: 1000 }, (_, index) => String(21_000 + index));
      const demo2Pages = Object.fromEntries(
        Array.from({ length: 10 }, (_, page) => [
          issueComments('DEMO-2', page * 100),
          issueCommentPage(fillers.slice(page * 100, page * 100 + 100), page * 100, 5000),
        ]),
      );
      const asked = [
        20001,
        20002,
        20005,
        20006,
        20003,
        20004,
        ...fillers.slice(0, 994).map(Number),
      ];
      const appList = commentList('app', asked, { tags: true });
      const site = recordedSite({
        ...recorded,
        [searchCall]: ok({
          issues: withTotals({ 'DEMO-2': 5000, 'DEMO-3': 10 }),
          isLast: true,
        }),
        ...demo2Pages,
        [appList]: commentPage(Object.values(seededComments)),
      });
      await openDemo(site);
      expect(site.unrecorded).toEqual([]);
      expect(pagedCalls(site)).toEqual(Object.keys(demo2Pages));
      expect(site.calls).toContain(appList);
    });

    it('fails the open when a comment page fails or is malformed', async () => {
      for (const [answer, code] of [
        [status(500), 'http-500'],
        [ok({ startAt: 0, comments: 'none' }), 'comments-malformed-page'],
        [ok({ startAt: 5, comments: [] }), 'comments-malformed-page'],
      ] as const)
        await expect(
          openDemo(recordedSite({ ...pastEmbedded, [issueComments('DEMO-3', 0)]: answer })),
        ).rejects.toThrow(new LensError(code));
    });
  });
});
