import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { echo, parsePosition, recordedSeats, replyParsers, resolveSeedRefs } from '../../domain';
import { checkSetFiles, parseCheckSet } from './index';

const reply = { kind: 'position', persona: 'alex', index: 0, mode: 'normal', output: {} };

const gapTargets = (output: unknown): readonly unknown[] => {
  const gaps = typeof output === 'object' && output !== null && 'gaps' in output ? output.gaps : [];
  return Array.isArray(gaps)
    ? gaps.map((gap: unknown) =>
        typeof gap === 'object' && gap !== null && 'targetClaim' in gap ? gap.targetClaim : null,
      )
    : [];
};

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

  it('hold in echo two positions that echo and review replies only for devil’s-advocate prompts', () => {
    const set = parseCheckSet(checkSetFiles['echo']);
    const seedObjects = { 'sync-1': 'jira:KAN-1', 'sync-cost': 'confluence:200' } as const;
    const [alex, sam] = (set?.replies ?? [])
      .filter((row) => row.kind === 'position')
      .map((row) => parsePosition(resolveSeedRefs(row.output, seedObjects)));
    if (!alex?.ok || !sam?.ok) throw new Error('the echo set holds no two valid positions');
    expect(echo(alex.value, sam.value)).toMatchObject({ echo: true, sameStance: true });
    expect(
      set?.replies
        .filter((row) => row.kind === 'review')
        .map(({ persona, mode }) => [persona, mode]),
    ).toEqual([
      ['alex', 'devils-advocate'],
      ['sam', 'devils-advocate'],
    ]);
  });

  it('target in every review a claim of the seat recordedSeats gives the other persona', () => {
    const targets = Object.values(checkSetFiles).flatMap((file) =>
      (parseCheckSet(file)?.replies ?? [])
        .filter((row) => row.kind === 'review')
        .flatMap((row) => {
          const other = recordedSeats[row.persona === 'alex' ? 'sam' : 'alex'];
          return gapTargets(row.output).map((target) => [target, other]);
        }),
    );
    expect(targets).not.toHaveLength(0);
    for (const [target, other] of targets) {
      expect([target, other]).toEqual([expect.stringMatching(/^[AB]:\d+$/), String(target)[0]]);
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
