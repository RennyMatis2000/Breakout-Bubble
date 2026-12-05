import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { echo, echoThreshold } from './echo';
import type { Claim, ObjectId } from './types';

const ids = (prefix: string, count: number): ObjectId[] =>
  Array.from({ length: count }, (_, at) => `jira:${prefix}-${String(at)}` as const);

const claimsCiting = (citations: readonly ObjectId[], perClaim: number): Claim[] => {
  const claims: Claim[] = [];
  for (let at = 0; at < citations.length; at += perClaim) {
    claims.push({ id: String(at), text: 'A claim', citations: citations.slice(at, at + perClaim) });
  }
  return claims;
};

const pair = (shared: number, onlyA: number, onlyB: number, perClaim = 1) => {
  const both = ids('S', shared);
  return {
    a: {
      stance: 'Ship it behind a flag.',
      claims: claimsCiting([...both, ...ids('A', onlyA)], perClaim),
    },
    b: {
      stance: 'ship it, behind a FLAG',
      claims: claimsCiting([...ids('B', onlyB), ...both, ...both], perClaim),
    },
  };
};

const counts = fc
  .tuple(fc.nat(8), fc.nat(8), fc.nat(8), fc.integer({ min: 1, max: 3 }))
  .filter(([shared, onlyA, onlyB]) => shared + onlyA + onlyB > 0);

describe('echo', () => {
  it.each([
    ['1 of 2', 1, 1, 0, true],
    ['2 of 4', 2, 1, 1, true],
    ['3 of 5', 3, 1, 1, true],
    ['1 of 3', 1, 1, 1, false],
    ['2 of 5', 2, 2, 1, false],
    ['3 of 7', 3, 2, 2, false],
  ])('treats a same-stance citation Jaccard of %s as echo: %s', (_name, s, a, b, echoed) => {
    const { a: left, b: right } = pair(s, a, b);
    expect(echo(left, right).echo).toBe(echoed);
  });

  it('fires exactly when the stances match and the citation Jaccard is at least 0.5', () => {
    fc.assert(
      fc.property(counts, ([shared, onlyA, onlyB, perClaim]) => {
        const { a, b } = pair(shared, onlyA, onlyB, perClaim);
        const exact = shared / (shared + onlyA + onlyB);
        const result = echo(a, b);
        expect(result.jaccard).toBe(exact);
        expect(result.sameStance).toBe(true);
        expect(result.echo).toBe(2 * shared >= shared + onlyA + onlyB);
        expect(result.echo).toBe(exact >= echoThreshold);
        expect(echo(b, a)).toEqual(result);
      }),
    );
  });

  it('never fires when the stances differ, whatever the citations share', () => {
    fc.assert(
      fc.property(
        counts,
        fc.string({ minLength: 1 }).filter((word) => /[\p{L}\p{N}]/u.test(word)),
        ([shared, onlyA, onlyB, perClaim], extra) => {
          const { a, b } = pair(shared, onlyA, onlyB, perClaim);
          const result = echo(a, { ...b, stance: `${b.stance} ${extra} not` });
          expect(result.sameStance).toBe(false);
          expect(result.echo).toBe(false);
        },
      ),
    );
    const { a, b } = pair(3, 0, 0);
    expect(echo(a, { ...b, stance: 'Hold it until the next release.' })).toEqual({
      echo: false,
      sameStance: false,
      jaccard: 1,
    });
  });
});
