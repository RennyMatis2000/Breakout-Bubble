import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const allowedEgress = new Set(['api.cloudflare.com', 'api.groq.com']);

/** The REST calls the records give the app, each with the scope sets Atlassian's spec accepts for it; the manifest must declare one whole set. */
export const scopesForCalls: readonly {
  readonly call: string;
  readonly anyOf: readonly (readonly string[])[];
}[] = [
  {
    call: 'POST /wiki/rest/api/content/{id}/label, which labels each agent card',
    anyOf: [['write:confluence-content'], ['read:label:confluence', 'write:label:confluence']],
  },
  {
    call: 'the v2 page reads, creates, updates and content properties',
    anyOf: [['read:page:confluence', 'write:page:confluence']],
  },
  { call: 'GET /wiki/rest/api/search, the CQL searches', anyOf: [['search:confluence']] },
  { call: 'GET /wiki/api/v2/spaces', anyOf: [['read:space:confluence']] },
  {
    call: 'the work item, comment, entity property, issue link and remote link writes',
    anyOf: [['write:jira-work']],
  },
  { call: 'GET /rest/api/3/search/jql and the work item reads', anyOf: [['read:jira-work']] },
  {
    call: 'the lens reads: GET /rest/api/3/issue/{key}, its /comment and /remotelink, POST /rest/api/3/issue/bulkfetch and POST /rest/api/3/comment/list',
    anyOf: [['read:jira-work']],
  },
  {
    call: 'GET /rest/api/3/myself and GET /rest/api/3/user, the present user and the invitee',
    anyOf: [['read:jira-user']],
  },
  {
    call: 'GET /wiki/rest/api/content/search, the lens CQL searches',
    anyOf: [['search:confluence']],
  },
  {
    call: 'POST /graphql/twg as the present user, the Teamwork Graph lens query over JiraWorkItem and ConfluencePage nodes, where a missing scope returns empty results instead of an error',
    anyOf: [['read:graph:issue:jira', 'read:graph:page:confluence']],
  },
];

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const isRecord = (value: Json | undefined): value is { [key: string]: Json } =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Every way the manifest breaks the $0 billing rule or leaves a call the app makes without its scopes. */
export const manifestProblems = (manifest: Json): string[] => {
  if (!isRecord(manifest)) return ['manifest.yml does not hold a YAML mapping.'];
  const violations: string[] = [];
  const modules = manifest['modules'];
  if (isRecord(modules)) {
    for (const moduleType of Object.keys(modules)) {
      if (moduleType === 'llm') {
        violations.push('modules.llm is declared: Forge LLMs are billed to the developer.');
      }
      if (moduleType.toLowerCase().includes('container')) {
        violations.push(
          `modules.${moduleType} is declared: containers are billed to the developer.`,
        );
      }
    }
  }
  if ('services' in manifest) {
    violations.push('services is declared: Forge containers are billed to the developer.');
  }
  if ('remotes' in manifest) {
    violations.push(
      'remotes is declared: the app reaches no outside host but the two model providers.',
    );
  }

  const permissions = manifest['permissions'];
  const external = isRecord(permissions) ? permissions['external'] : undefined;
  const checkEntries = (where: string, entries: Json): void => {
    if (!Array.isArray(entries)) {
      return;
    }
    for (const entry of entries) {
      const address = typeof entry === 'string' ? entry : isRecord(entry) ? entry['address'] : null;
      if (isRecord(entry) && 'remote' in entry) {
        violations.push(`${where} names a remote: egress goes only to the two model providers.`);
      } else if (typeof address !== 'string') {
        violations.push(`${where} has an entry without an address.`);
      } else if (!allowedEgress.has(address.replace(/^https:\/\//, '').replace(/\/.*$/, ''))) {
        violations.push(
          `${where} allows ${address}: egress goes only to ${[...allowedEgress].join(' and ')}.`,
        );
      }
    }
  };
  if (isRecord(external)) {
    for (const [kind, value] of Object.entries(external)) {
      if (Array.isArray(value)) {
        checkEntries(`permissions.external.${kind}`, value);
      } else if (isRecord(value)) {
        for (const [side, entries] of Object.entries(value)) {
          checkEntries(`permissions.external.${kind}.${side}`, entries);
        }
      }
    }
  }

  const scopes = isRecord(permissions) ? permissions['scopes'] : undefined;
  const declared = new Set(Array.isArray(scopes) ? scopes : []);
  for (const { call, anyOf } of scopesForCalls) {
    if (!anyOf.some((set) => set.every((scope) => declared.has(scope)))) {
      violations.push(
        `permissions.scopes cannot authorise ${call}: declare ${anyOf.map((set) => set.join(' and ')).join(', or ')}.`,
      );
    }
  }

  const findImpersonation = (value: Json, path: string): void => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => findImpersonation(item, `${path}[${index}]`));
    } else if (isRecord(value)) {
      for (const [key, child] of Object.entries(value)) {
        if (key === 'allowImpersonation' && child !== false) {
          violations.push(
            `${path}.${key} is set: each person's data is read only while they are present.`,
          );
        }
        findImpersonation(child, `${path}.${key}`);
      }
    }
  };
  findImpersonation(manifest, 'manifest');
  return violations;
};

if (import.meta.main) {
  const violations = manifestProblems(parse(readFileSync('manifest.yml', 'utf8')) as Json);
  if (violations.length > 0) {
    process.stderr.write(
      [
        `check-manifest: ${violations.length} violation(s):`,
        ...violations.map((v) => `  ${v}`),
        '',
      ].join('\n'),
    );
    process.exitCode = 1;
  } else {
    process.stdout.write(
      'check-manifest: no llm or container module, no remote, egress only to the two model providers, no impersonation, and the scopes of every call the app makes.\n',
    );
  }
}
