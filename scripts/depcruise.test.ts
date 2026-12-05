import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cruise } from 'dependency-cruiser';
import type { IForbiddenRuleType, IReporterOutput } from 'dependency-cruiser';
import { afterEach, describe, expect, it } from 'vitest';

const config = createRequire(import.meta.url)('../.dependency-cruiser.cjs') as {
  forbidden: IForbiddenRuleType[];
};

const made: string[] = [];

const project = (files: Readonly<Record<string, string>>): string => {
  const root = mkdtempSync(join(tmpdir(), 'depcruise-'));
  made.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
};

const violationsOf = async (root: string, rule: string) => {
  const result: IReporterOutput = await cruise(['src'], {
    baseDir: root,
    validate: true,
    ruleSet: { forbidden: config.forbidden },
  });
  if (typeof result.output === 'string') throw new Error('expected a cruise result');
  return result.output.summary.violations
    .filter((violation) => violation.rule.name === rule)
    .map((violation) => [violation.from, violation.to]);
};

afterEach(() => {
  for (const root of made.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('the dependency rules', () => {
  it('reject any src/testing import in the composition root', async () => {
    const root = project({
      'src/index.ts': "import { fake } from './testing';\nexport const app = fake;\n",
      'src/testing/index.ts': 'export const fake = 1;\n',
    });
    expect(await violationsOf(root, 'composition-root-imports-no-testing')).toEqual([
      ['src/index.ts', 'src/testing/index.ts'],
    ]);
  });

  it('let the composition root import the real modules', async () => {
    const root = project({
      'src/index.ts': "import { engine } from './engine';\nexport const app = engine;\n",
      'src/engine/index.ts': 'export const engine = 1;\n',
    });
    expect(await violationsOf(root, 'composition-root-imports-no-testing')).toEqual([]);
  });
});
