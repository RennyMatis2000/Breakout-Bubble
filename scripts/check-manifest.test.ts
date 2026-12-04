import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { manifestProblems } from './check-manifest';

const manifest = parse(readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8')) as {
  permissions: { scopes: string[] };
};

const withScopes = (keep: (scope: string) => boolean, ...added: string[]) => ({
  ...manifest,
  permissions: {
    ...manifest.permissions,
    scopes: [...manifest.permissions.scopes.filter(keep), ...added],
  },
});

describe('the manifest check', () => {
  it('passes the committed manifest', () => {
    expect(manifestProblems(manifest)).toEqual([]);
  });

  it('fails a manifest that cannot label the agent cards', () => {
    expect(manifestProblems(withScopes((scope) => !scope.includes(':label:')))).toEqual([
      expect.stringContaining('POST /wiki/rest/api/content/{id}/label'),
    ]);
    expect(manifestProblems(withScopes((scope) => scope !== 'read:label:confluence'))).toHaveLength(
      1,
    );
  });

  it('accepts the classic content scope in place of the granular label pair', () => {
    expect(
      manifestProblems(
        withScopes((scope) => !scope.includes(':label:'), 'write:confluence-content'),
      ),
    ).toEqual([]);
  });
});
