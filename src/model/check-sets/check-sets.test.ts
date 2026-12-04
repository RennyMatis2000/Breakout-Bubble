import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { replyParsers, resolveSeedRefs } from '../../domain';
import { checkSetFiles, parseCheckSet } from './index';

const reply = { kind: 'position', persona: 'alex', index: 0, mode: 'normal', output: {} };

describe('the check sets', () => {
  it('list every file in src/model/check-sets under its name, and each parses', () => {
    const files = readdirSync(new URL('.', import.meta.url))
      .filter((file) => file.endsWith('.json'))
      .map((file) => file.slice(0, -'.json'.length));
    expect(Object.keys(checkSetFiles).sort()).toEqual(files.sort());
    for (const file of Object.values(checkSetFiles)) expect(parseCheckSet(file)).not.toBeNull();
  });

  it('hold in invalid-position only replies that fail their parser, so the turn retries once and fails', () => {
    const set = parseCheckSet(checkSetFiles['invalid-position']);
    expect(set?.replies.map(({ kind, persona }) => `${kind}/${persona}`)).toEqual([
      'position/alex',
      'position/sam',
    ]);
    for (const { kind, output } of set?.replies ?? []) {
      expect(replyParsers[kind](resolveSeedRefs(output, { 'sync-1': 'jira:KAN-1' })).ok).toBe(
        false,
      );
    }
  });

  it.each([
    ['an unknown scenario', { scenarioId: 'settings', replies: [] }],
    [
      'a reply of an unknown persona',
      { scenarioId: 'settings-sync', replies: [{ ...reply, persona: 'kim' }] },
    ],
    [
      'a reply without its output',
      {
        scenarioId: 'settings-sync',
        replies: [{ kind: 'position', persona: 'alex', index: 0, mode: 'normal' }],
      },
    ],
    ['two replies for one key', { scenarioId: 'settings-sync', replies: [reply, reply] }],
  ])('reject a set with %s', (_name, file) => {
    expect(parseCheckSet(file)).toBeNull();
  });
});
