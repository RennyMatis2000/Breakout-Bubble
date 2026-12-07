import { describe, expect, it } from 'vitest';
import { createLogger } from '../log';
import type { CollabNotice } from '../domain';
import { channelFor, claimsFor, createNotifier, subscriptionFor } from './index';

const silentLogger = () => {
  const entries: string[] = [];
  return {
    entries,
    logger: createLogger((_level, line) => entries.push(line)),
  };
};

describe('src/notify', () => {
  it('signs a publish token with matching claims and publishes a strictly content-free notice', async () => {
    const signedCalls: {
      channel: string;
      claims: { readonly collabId: string };
      permissions: readonly string[];
    }[] = [];
    const publishedCalls: {
      channel: string;
      payload: Record<string, unknown>;
      token: string;
    }[] = [];

    const notifier = createNotifier({
      signToken: (channel, claims, permissions) => {
        signedCalls.push({ channel, claims, permissions });
        return Promise.resolve({ token: 'signed-pub-jwt', expiresAt: '2026-12-07T12:00:00.000Z' });
      },
      publish: (channel, payload, options) => {
        publishedCalls.push({ channel, payload, token: options.token });
        return Promise.resolve({ eventId: 'evt-1', eventTimestamp: '2026-12-07T11:00:00.000Z' });
      },
      logger: silentLogger().logger,
    });

    const noticeWithExtra = {
      collabId: 'c-42',
      phase: 'reviewing',
      version: 3,
      secretExcerpt: 'never-publish-this',
    } as CollabNotice;
    await notifier.notify(noticeWithExtra);

    expect(signedCalls).toEqual([
      {
        channel: channelFor('c-42'),
        claims: claimsFor('c-42'),
        permissions: ['publish'],
      },
    ]);
    expect(publishedCalls).toEqual([
      {
        channel: 'breakout-bubble:collab:c-42',
        payload: { collabId: 'c-42', phase: 'reviewing', version: 3 },
        token: 'signed-pub-jwt',
      },
    ]);
    expect(Object.keys(publishedCalls[0]?.payload ?? {})).toEqual(['collabId', 'phase', 'version']);
  });

  it('throws and logs without leaking token when publish token signing or publishing fails', async () => {
    const { entries, logger } = silentLogger();
    const badSigner = createNotifier({
      signToken: () => Promise.resolve({ token: null, expiresAt: null, errors: ['denied'] }),
      publish: () => Promise.reject(new Error('must not publish without token')),
      logger,
    });
    await expect(
      badSigner.notify({ collabId: 'c-1', phase: 'briefing', version: 1 }),
    ).rejects.toThrow('Failed to sign Realtime publish token.');

    const badPublisher = createNotifier({
      signToken: () =>
        Promise.resolve({ token: 'secret-jwt-value', expiresAt: '2026-12-07T12:00:00.000Z' }),
      publish: () =>
        Promise.resolve({ eventId: null, eventTimestamp: null, errors: [{ message: 'rate' }] }),
      logger,
    });
    await expect(
      badPublisher.notify({ collabId: 'c-1', phase: 'briefing', version: 1 }),
    ).rejects.toThrow('Failed to publish Realtime notice.');

    expect(entries.join('\n')).not.toContain('secret-jwt-value');
  });

  it('rejects blank collab ids on publish and subscribe', async () => {
    const notifier = createNotifier({ logger: silentLogger().logger });
    await expect(
      notifier.notify({ collabId: '   ', phase: 'invited', version: 1 }),
    ).rejects.toThrow('collab id');

    const result = await subscriptionFor('  ', { logger: silentLogger().logger });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('invalid-input');
  });

  it('signs a subscribe-only token with matching claims and normalizes ISO and epoch expirations', async () => {
    const observedClaims: unknown[] = [];
    const observedPerms: unknown[] = [];
    const iso = await subscriptionFor('c-9', {
      signToken: (_channel, claims, permissions) => {
        observedClaims.push(claims);
        observedPerms.push(permissions);
        return Promise.resolve({ token: 'sub-jwt-1', expiresAt: '2026-12-07T15:30:00Z' });
      },
      logger: silentLogger().logger,
    });
    expect(iso).toEqual({
      ok: true,
      value: {
        channel: channelFor('c-9'),
        token: 'sub-jwt-1',
        expiresAt: '2026-12-07T15:30:00.000Z',
      },
    });
    expect(observedClaims).toEqual([claimsFor('c-9')]);
    expect(observedPerms).toEqual([['subscribe']]);

    const epochSec = await subscriptionFor('c-9', {
      signToken: () => Promise.resolve({ token: 'sub-jwt-2', expiresAt: 1_796_650_000 }),
      logger: silentLogger().logger,
    });
    expect(epochSec).toEqual({
      ok: true,
      value: {
        channel: channelFor('c-9'),
        token: 'sub-jwt-2',
        expiresAt: new Date(1_796_650_000_000).toISOString(),
      },
    });
  });

  it('fails closed as unavailable when subscribe signing throws or returns missing expiry', async () => {
    const { entries, logger } = silentLogger();
    const thrown = await subscriptionFor('c-9', {
      signToken: () => Promise.reject(new TypeError('Cannot destructure property jwt')),
      logger,
    });
    expect(thrown.ok).toBe(false);
    if (!thrown.ok) expect(thrown.error.code).toBe('unavailable');

    const missingExpiry = await subscriptionFor('c-9', {
      signToken: () => Promise.resolve({ token: 'secret-sub-jwt', expiresAt: null }),
      logger,
    });
    expect(missingExpiry.ok).toBe(false);
    if (!missingExpiry.ok) expect(missingExpiry.error.code).toBe('unavailable');
    expect(entries.join('\n')).not.toContain('secret-sub-jwt');
  });
});
