import { publishGlobal, signRealtimeToken } from '@forge/realtime';
import type { CollabId, CollabNotice, IsoTime, QueryResult, RealtimeSubscription } from '../domain';
import { createLogger } from '../log';
import type { Logger } from '../log';

/** Non-empty tuple of Realtime token permissions supported by `@forge/realtime`. */
export type RealtimePermissions = ['subscribe' | 'publish', ...('subscribe' | 'publish')[]];

/** Shape returned by `@forge/realtime`'s `signRealtimeToken`. */
export interface SignTokenResult {
  readonly token: unknown;
  readonly expiresAt: unknown;
  readonly errors?: unknown;
}

/** Shape returned by `@forge/realtime`'s `publishGlobal`. */
export interface PublishResult {
  readonly eventId: unknown;
  readonly eventTimestamp: unknown;
  readonly errors?: unknown;
}

/** Custom claims locking a collab's global Realtime channel; publisher and subscriber must match identically. */
export interface CollabChannelClaims {
  readonly collabId: CollabId;
}

/** Injectable Realtime dependencies for unit tests; production defaults to `@forge/realtime`. */
export interface RealtimeDeps {
  readonly signToken?: (
    channelName: string,
    claims: CollabChannelClaims,
    permissions: RealtimePermissions,
  ) => Promise<SignTokenResult>;
  readonly publish?: (
    channelName: string,
    payload: Record<string, unknown>,
    options: { readonly token: string },
  ) => Promise<PublishResult>;
  readonly logger?: Logger;
}

const hasErrors = (errors: unknown): boolean =>
  Array.isArray(errors) ? errors.length > 0 : errors !== undefined && errors !== null;

const normalizeToken = (raw: unknown): string | null =>
  typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : null;

const normalizeExpiresAt = (raw: unknown): IsoTime | null => {
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Date.parse(raw);
    return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const ms = raw < 1_000_000_000_000 ? raw * 1_000 : raw;
    return new Date(ms).toISOString();
  }
  return null;
};

const defaultSignToken: NonNullable<RealtimeDeps['signToken']> = (
  channelName,
  claims,
  permissions,
) => signRealtimeToken(channelName, claims, permissions);

const defaultPublish: NonNullable<RealtimeDeps['publish']> = (channelName, payload, { token }) =>
  publishGlobal(channelName, payload, { token });

const validateCollabId = (collabId: CollabId): string | null => {
  const trimmed = collabId.trim();
  return trimmed === '' ? null : trimmed;
};

/** The Realtime channel of one collab. */
export const channelFor = (collabId: CollabId): string => `breakout-bubble:collab:${collabId}`;

/** The exact custom claims passed to `signRealtimeToken` on both publish and subscribe. */
export const claimsFor = (collabId: CollabId): CollabChannelClaims => ({ collabId });

/** Publishes content-free notices (`collabId`, `phase`, `version`) using a signed `publish` Realtime token. */
export const createNotifier = (
  deps: RealtimeDeps = {},
): { notify(notice: CollabNotice): Promise<void> } => {
  const signToken = deps.signToken ?? defaultSignToken;
  const publish = deps.publish ?? defaultPublish;
  const logger = deps.logger ?? createLogger();

  return {
    notify: async (notice: CollabNotice): Promise<void> => {
      const collabId = validateCollabId(notice.collabId);
      if (collabId === null) {
        logger.warn('realtime.publish.invalid', { errorCode: 'empty-collab-id' });
        throw new Error('Cannot publish a notice without a collab id.');
      }
      const channel = channelFor(collabId);
      const signed = await signToken(channel, claimsFor(collabId), ['publish']);
      const token = hasErrors(signed.errors) ? null : normalizeToken(signed.token);
      if (token === null) {
        logger.warn('realtime.token.failed', { collabId, kind: 'publish' });
        throw new Error('Failed to sign Realtime publish token.');
      }
      const payload: Record<string, unknown> = {
        collabId,
        phase: notice.phase,
        version: notice.version,
      };
      const published = await publish(channel, payload, { token });
      if (hasErrors(published.errors)) {
        logger.warn('realtime.publish.failed', { collabId, phase: notice.phase });
        throw new Error('Failed to publish Realtime notice.');
      }
    },
  };
};

/** Signs a subscribe-only Realtime token for an already-authorized participant of `collabId`. */
export const subscriptionFor = async (
  collabId: CollabId,
  deps: RealtimeDeps = {},
): Promise<QueryResult<RealtimeSubscription>> => {
  const validId = validateCollabId(collabId);
  if (validId === null) {
    return {
      ok: false,
      error: {
        code: 'invalid-input',
        message: 'A breakout id is required to subscribe to live updates.',
        retryAt: null,
      },
    };
  }
  const signToken = deps.signToken ?? defaultSignToken;
  const logger = deps.logger ?? createLogger();
  const channel = channelFor(validId);

  try {
    // GOTCHA(@forge/realtime): signRealtimeToken@1.0.3 destructures forgeRealtimeToken without a null check when GraphQL returns nested mutation errors.
    const signed = await signToken(channel, claimsFor(validId), ['subscribe']);
    const token = hasErrors(signed.errors) ? null : normalizeToken(signed.token);
    const expiresAt = normalizeExpiresAt(signed.expiresAt);
    if (token === null || expiresAt === null) {
      logger.warn('realtime.token.failed', { collabId: validId, kind: 'subscribe' });
      return {
        ok: false,
        error: {
          code: 'unavailable',
          message: 'Live updates are temporarily unavailable.',
          retryAt: null,
        },
      };
    }
    return { ok: true, value: { channel, token, expiresAt } };
  } catch {
    logger.warn('realtime.token.failed', { collabId: validId, kind: 'subscribe' });
    return {
      ok: false,
      error: {
        code: 'unavailable',
        message: 'Live updates are temporarily unavailable.',
        retryAt: null,
      },
    };
  }
};
