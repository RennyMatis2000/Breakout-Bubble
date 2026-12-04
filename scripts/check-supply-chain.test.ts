import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { dependabotProblems, workflowProblems } from './check-supply-chain';

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const ci = read('.github/workflows/ci.yml');
const dependabot = read('.github/dependabot.yml');

const ciWith = (...edits: (readonly [string, string])[]): string[] => {
  let text = ci;
  for (const [from, to] of edits) {
    expect(text).toContain(from);
    text = text.replace(from, to);
  }
  return workflowProblems('ci.yml', parse(text));
};

const dependabotWith = (from: string, to: string): string[] => {
  expect(dependabot).toContain(from);
  return dependabotProblems(parse(dependabot.replace(from, to)));
};

describe('the supply chain check', () => {
  it('passes the committed workflow and Dependabot config', () => {
    expect(workflowProblems('ci.yml', parse(ci))).toEqual([]);
    expect(dependabotProblems(parse(dependabot))).toEqual([]);
  });

  it.each([
    ['npm install --package-lock=false', 2],
    ['npm install', 1],
    ['npm i', 1],
    ['npm --no-audit install', 1],
    ['npm update', 1],
    ['npm ci --no-package-lock', 1],
    ['npm ci --package-lock=false', 1],
  ])('fails a step that runs %s', (command, count) => {
    const problems = ciWith(['run: npm ci', `run: ${command}`]);
    expect(problems).toHaveLength(count);
    expect(problems.every((problem) => problem.includes('npm ci'))).toBe(true);
  });

  it.each([
    ['cancel-in-progress: true', 'cancel-in-progress: false'],
    ['  cancel-in-progress: true\n', ''],
    [
      'concurrency:\n  group: ${{ github.workflow }}-${{ github.ref }}\n  cancel-in-progress: true\n',
      'concurrency: ci-${{ github.ref }}\n',
    ],
  ])('fails a pull request workflow that lets a stale run finish (%j)', (from, to) => {
    expect(ciWith([from, to])).toEqual([expect.stringContaining('cancel-in-progress: true')]);
  });

  it('leaves the cancel setting to a workflow that never runs on pull requests', () => {
    expect(
      ciWith(['  pull_request:\n', ''], ['cancel-in-progress: true', 'cancel-in-progress: false']),
    ).toEqual([]);
  });

  it.each([
    ['default-days: 7', 'default-days: 14'],
    ['default-days: 7', 'default-days: 2'],
    ['    cooldown:\n      default-days: 7\n', ''],
    ['default-days: 7', 'default-days: 7\n      semver-major-days: 30'],
  ])('fails a Dependabot cooldown outside 3 to 7 days (%j)', (from, to) => {
    expect(dependabotWith(from, to)).toEqual([expect.stringContaining('3 to 7 days')]);
  });

  it('passes a 3-day cooldown', () => {
    expect(dependabotWith('default-days: 7', 'default-days: 3')).toEqual([]);
  });
});
