import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const allowedEgress = new Set(['api.cloudflare.com', 'api.groq.com']);

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const isRecord = (value: Json | undefined): value is { [key: string]: Json } =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const manifest = parse(readFileSync('manifest.yml', 'utf8')) as Json;
const violations: string[] = [];

if (!isRecord(manifest)) {
  violations.push('manifest.yml does not hold a YAML mapping.');
} else {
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
}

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
    'check-manifest: no llm or container module, no remote, egress only to the two model providers, no impersonation.\n',
  );
}
