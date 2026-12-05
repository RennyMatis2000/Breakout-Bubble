import type { LensObject, ObjectId, ReaderCheck, SeatLens } from '../domain';
import type { AccountLensSource } from './account';
import { pageObject, workItemObject } from './account';
import type { SearchOutcome } from './confluence';
import { searchPages } from './confluence';
import type { BatchOutcome, IssueRead, WorkItemRead } from './jira';
import { bulkFetch, readWorkItem } from './jira';
import type { LensResponse, Rest } from './rest';
import { field, isOk, isWorkItemKey, list, text } from './rest';

/** The Forge environment variable holding the key the owner registered `teamworkGraphLensCypher` under; unset or blank turns the source off. */
export const teamworkGraphQueryKeyVariable = 'TWG_LENS_QUERY_KEY';

/** The bounds of the Teamwork Graph source: one query of at most `first` rows, `timeoutMs` for the query and its REST reads together, and at most `objects` objects added to a lens. */
export const teamworkGraphLimits = { first: 25, timeoutMs: 3_000, objects: 10 } as const;

const workItemRelationships = [
  'jira_work_item_links_jira_work_item',
  'jira_work_item_blocks_jira_work_item',
  'jira_work_item_has_child_jira_work_item',
  'content_entity_links_entity',
].join('|');

const neighbours = (pattern: string): string =>
  [
    `MATCH (item:JiraWorkItem {ari: $workItemAri})${pattern}`,
    'RETURN target',
    `LIMIT ${teamworkGraphLimits.first}`,
  ].join('\n');

/**
 * The persisted Cypher query the owner registers for the app, with `workItemAri` as a required
 * `ARI` parameter: the Jira work items and Confluence pages one hop from the collab's work item
 * through a link, a block, a parent or child, or a content link, in either direction. Teamwork
 * Graph's Cypher rejects an undirected relationship, a label alternative on a node
 * (`JiraWorkItem|ConfluencePage`) and a label test in `WHERE`, so each direction and target type
 * is its own branch, and `UNION` keeps a target that two branches find once.
 */
export const teamworkGraphLensCypher = [
  neighbours(`-[:${workItemRelationships}]->(target:JiraWorkItem)`),
  neighbours(`<-[:${workItemRelationships}]-(target:JiraWorkItem)`),
  neighbours('-[:content_entity_links_entity]->(target:ConfluencePage)'),
  neighbours('<-[:content_entity_links_entity]-(target:ConfluencePage)'),
].join('\nUNION\n');

/** The GraphQL request that runs the registered query by its key. */
export const teamworkGraphLensQuery = `query breakoutBubble_lensNeighbours($queryKey: String!, $queryParams: CypherRequestParams) {
  customQuery(queryKey: $queryKey, queryParams: $queryParams, first: ${teamworkGraphLimits.first}) {
    edges { node { columns { key value { __typename ... on CypherQueryResultNode { id data { __typename ... on JiraWorkItem { key } } } } } } }
  }
}`;

/** One Teamwork Graph request as the present user: the response status and its parsed JSON body, or null. */
export type TeamworkGraphRequest = (
  query: string,
  variables: Readonly<Record<string, unknown>>,
) => Promise<LensResponse>;

/** What the Teamwork Graph source needs: the request port, the registered query's key and this site's cloud id. */
export interface TeamworkGraphDeps {
  readonly request: TeamworkGraphRequest;
  readonly queryKey: string | undefined;
  /** This site's cloud id, or null when the runtime does not say. */
  readonly cloudId: () => string | null;
}

const documentedErrorCodes: ReadonlySet<string> = new Set([
  'INVALID_REQUEST',
  'QUERY_NOT_FOUND',
  'QUERY_NOT_ACTIVE',
  'QUERY_MALFORMED',
  'INSTALLATION_NOT_FOUND',
  'NOT_OWNER',
  'FEATURE_UNAVAILABLE',
  'STORAGE_UNAVAILABLE',
]);

type Candidate =
  | { readonly kind: 'work_item'; readonly id: string; readonly key: string }
  | { readonly kind: 'page'; readonly id: string };

type Outcome =
  | { readonly kind: 'found'; readonly objects: readonly LensObject[] }
  | { readonly kind: 'failed'; readonly code: string };

const noIssues: BatchOutcome<IssueRead> = { ok: true, found: new Map() };
const noPages: SearchOutcome = { kind: 'found', pages: [] };

const cloudIdPattern = /^[A-Za-z0-9-]{1,64}$/;
const ariPattern =
  /^ari:cloud:(jira|confluence):([A-Za-z0-9-]{1,64}):(issue|page)\/([1-9][0-9]{0,18})$/;

/** A graph node as a lens candidate: only a `JiraWorkItem` or `ConfluencePage` whose ARI names this site, and a work item only with a valid key. */
export const candidateOf = (value: unknown, cloudId: string): Candidate | null => {
  if (field(value, '__typename') !== 'CypherQueryResultNode') return null;
  const match = ariPattern.exec(text(field(value, 'id')) ?? '');
  if (match === null || match[2] !== cloudId) return null;
  const [, product, , type, id] = match;
  if (id === undefined) return null;
  const data = field(value, 'data');
  const typename = field(data, '__typename');
  if (product === 'confluence' && type === 'page' && typename === 'ConfluencePage')
    return { kind: 'page', id };
  const key = field(data, 'key');
  if (product === 'jira' && type === 'issue' && typename === 'JiraWorkItem' && isWorkItemKey(key))
    return { kind: 'work_item', id, key };
  return null;
};

const errorCodeOf = (errors: readonly unknown[]): string => {
  const code = field(field(errors[0], 'extensions'), 'code');
  return typeof code === 'string' && documentedErrorCodes.has(code)
    ? `twg-${code}`
    : 'twg-graphql-error';
};

const query = async (
  deps: TeamworkGraphDeps,
  queryKey: string,
  workItemAri: string,
  cloudId: string,
): Promise<{ readonly candidates: readonly Candidate[] } | { readonly code: string }> => {
  let response: LensResponse;
  try {
    response = await deps.request(teamworkGraphLensQuery, {
      queryKey,
      queryParams: { workItemAri },
    });
  } catch {
    return { code: 'twg-request-rejected' };
  }
  if (!isOk(response)) return { code: `twg-http-${response.status}` };
  const errors = list(field(response.body, 'errors'));
  if (errors.length > 0) return { code: errorCodeOf(errors) };
  const connection = field(field(response.body, 'data'), 'customQuery');
  if (typeof connection !== 'object' || connection === null) return { code: 'twg-malformed' };
  const candidates = list(field(connection, 'edges')).flatMap((edge) =>
    list(field(field(edge, 'node'), 'columns'))
      .map((column) => candidateOf(field(column, 'value'), cloudId))
      .filter((candidate): candidate is Candidate => candidate !== null),
  );
  return { candidates };
};

const discover = async (
  rest: Rest,
  deps: TeamworkGraphDeps,
  queryKey: string,
  workItem: WorkItemRead,
): Promise<Outcome> => {
  let cloudId: string | null;
  try {
    cloudId = deps.cloudId();
  } catch {
    cloudId = null;
  }
  if (cloudId === null || !cloudIdPattern.test(cloudId))
    return { kind: 'failed', code: 'twg-no-cloud-id' };
  if (workItem.id === null) return { kind: 'failed', code: 'twg-no-work-item-id' };
  const found = await query(
    deps,
    queryKey,
    `ari:cloud:jira:${cloudId}:issue/${workItem.id}`,
    cloudId,
  );
  if ('code' in found) return { kind: 'failed', code: found.code };

  const known = new Set([workItem.key, ...workItem.linkedKeys]);
  const candidates = found.candidates.filter(
    (candidate) =>
      candidate.kind === 'page' || (candidate.id !== workItem.id && !known.has(candidate.key)),
  );
  const keys = [...new Set(candidates.flatMap((c) => (c.kind === 'work_item' ? [c.key] : [])))];
  const pageIds = [...new Set(candidates.flatMap((c) => (c.kind === 'page' ? [c.id] : [])))];
  if (keys.length === 0 && pageIds.length === 0) return { kind: 'found', objects: [] };

  const [items, pages] = await Promise.all([
    keys.length === 0 ? noIssues : bulkFetch(rest, 'user', keys, ['summary', 'description']),
    pageIds.length === 0
      ? noPages
      : searchPages(rest, 'user', `type = page and id in (${pageIds.join(',')})`, 'body.storage'),
  ]);
  if (!items.ok) return { kind: 'failed', code: `twg-work-items-${items.code}` };
  if (pages.kind !== 'found') return { kind: 'failed', code: `twg-pages-${pages.code}` };
  const readablePages = new Map(pages.pages.map((page) => [page.id, page]));
  return {
    kind: 'found',
    objects: candidates.flatMap((candidate) => {
      if (candidate.kind === 'page') {
        const page = readablePages.get(candidate.id);
        return page === undefined ? [] : [pageObject(page, null, false)];
      }
      const item = items.found.get(candidate.key);
      return item?.id === candidate.id ? [workItemObject(item, null, false)] : [];
    }),
  };
};

const withTimeout = async (work: Promise<Outcome>, timeoutMs: number): Promise<Outcome> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<Outcome>((resolve) => {
    timer = setTimeout(() => resolve({ kind: 'failed', code: 'twg-timeout' }), timeoutMs);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Adds the graph's objects to a REST lens: every REST object keeps its place, then the graph
 * objects the lens lacks, in the graph's order, `teamworkGraphLimits.objects` at most.
 */
export const joinGraphObjects = (
  lens: readonly LensObject[],
  graph: readonly LensObject[],
): readonly LensObject[] => {
  const seen = new Set<ObjectId>(lens.map((object) => object.objectId));
  const added: LensObject[] = [];
  for (const object of graph) {
    if (added.length === teamworkGraphLimits.objects) break;
    if (seen.has(object.objectId)) continue;
    seen.add(object.objectId);
    added.push(object);
  }
  return [...lens, ...added];
};

/**
 * The present user's lens with Teamwork Graph beside REST. The graph only discovers ids: one
 * persisted query as the present user finds the Jira work items and Confluence pages one hop from
 * the work item, keeps those whose ARI names this site, and reads each through REST as the present
 * user, so an object joins only when they can read it now, with its title, excerpt and address from
 * REST. Any failure of the graph or its REST reads, or no answer within
 * `teamworkGraphLimits.timeoutMs`, leaves the REST lens as it was and logs one warning with a code
 * built from the status or a documented error code. Reader checks are REST's alone.
 */
export class TeamworkGraphLensSource {
  private readonly rest: Rest;
  private readonly fallback: AccountLensSource;
  private readonly deps: TeamworkGraphDeps;
  private readonly queryKey: string;

  constructor(rest: Rest, fallback: AccountLensSource, deps: TeamworkGraphDeps, queryKey: string) {
    this.rest = rest;
    this.fallback = fallback;
    this.deps = deps;
    this.queryKey = queryKey;
  }

  /** The source over a REST source, or null when no query key is set, so the lens is REST alone. */
  static over(
    rest: Rest,
    fallback: AccountLensSource,
    deps: TeamworkGraphDeps | undefined,
  ): TeamworkGraphLensSource | null {
    const queryKey = deps?.queryKey?.trim() ?? '';
    return deps === undefined || queryKey === ''
      ? null
      : new TeamworkGraphLensSource(rest, fallback, deps, queryKey);
  }

  /** Reads the lens on a work item. */
  async read(workItemKey: string): Promise<SeatLens> {
    return this.readOn(await readWorkItem(this.rest, 'user', workItemKey));
  }

  /** Reads the REST lens and the graph's objects together, the graph bounded by its timeout. */
  async readOn(workItem: WorkItemRead): Promise<SeatLens> {
    const [lens, graph] = await Promise.all([
      this.fallback.readOn(workItem),
      withTimeout(
        discover(this.rest, this.deps, this.queryKey, workItem).catch((): Outcome => ({
          kind: 'failed',
          code: 'twg-rest-rejected',
        })),
        teamworkGraphLimits.timeoutMs,
      ),
    ]);
    if (graph.kind === 'failed') {
      this.rest.logger.warn('lens.teamwork-graph-failed', { errorCode: graph.code });
      return lens;
    }
    return { ...lens, objects: joinGraphObjects(lens.objects, graph.objects) };
  }

  /** The REST reader check, unchanged: the graph never decides what crosses. */
  readableBy(objects: readonly ReaderCheck[]): Promise<readonly ObjectId[]> {
    return this.fallback.readableBy(objects);
  }
}
