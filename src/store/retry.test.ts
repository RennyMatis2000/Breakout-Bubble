import { describe, expect, it } from 'vitest';
import { retryRefused } from './retry';
import type { SqlExecutor } from './sql-store';

class Refused extends Error {}

const flaky = (refusals: number) => {
  let calls = 0;
  const executor: SqlExecutor = {
    select: () => {
      calls += 1;
      return calls <= refusals
        ? Promise.reject(new Refused('limit'))
        : Promise.resolve([{ id: 1 }]);
    },
    modify: () => {
      calls += 1;
      return calls <= refusals ? Promise.reject(new Refused('limit')) : Promise.resolve(1);
    },
  };
  return { executor, calls: () => calls };
};

const policyOf = (waits: number[]) => ({
  isRefused: (error: unknown) => error instanceof Refused,
  delaysMs: [100, 400, 1600],
  sleep: (ms: number) => {
    waits.push(ms);
    return Promise.resolve();
  },
});

describe('retryRefused', () => {
  it('repeats a refused read after each delay until it runs', async () => {
    const waits: number[] = [];
    const site = flaky(2);
    const rows = await retryRefused(site.executor, policyOf(waits)).select('SELECT 1', []);
    expect(rows).toEqual([{ id: 1 }]);
    expect(site.calls()).toBe(3);
    expect(waits).toEqual([100, 400]);
  });

  it('repeats a refused write the same way', async () => {
    const waits: number[] = [];
    const site = flaky(1);
    expect(await retryRefused(site.executor, policyOf(waits)).modify('UPDATE x', [])).toBe(1);
    expect(waits).toEqual([100]);
  });

  it('gives up with the refusal once the delays run out', async () => {
    const waits: number[] = [];
    const site = flaky(10);
    await expect(
      retryRefused(site.executor, policyOf(waits)).select('SELECT 1', []),
    ).rejects.toBeInstanceOf(Refused);
    expect(site.calls()).toBe(4);
    expect(waits).toEqual([100, 400, 1600]);
  });

  it('throws any other error at once', async () => {
    const waits: number[] = [];
    const executor: SqlExecutor = {
      select: () => Promise.reject(new Error('syntax')),
      modify: () => Promise.resolve(0),
    };
    await expect(retryRefused(executor, policyOf(waits)).select('SELEC', [])).rejects.toThrow(
      'syntax',
    );
    expect(waits).toEqual([]);
  });
});
