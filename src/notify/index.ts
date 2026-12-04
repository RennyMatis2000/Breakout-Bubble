import type { CollabId, CollabNotice, QueryResult, RealtimeSubscription } from '../domain';

/** The Realtime channel of one collab. */
export const channelFor = (collabId: CollabId): string => `breakout-bubble:collab:${collabId}`;

/** Publishes content-free notices; a stub until the collab-panel PR adds `publishGlobal` with a signed token. */
export const createNotifier = (): { notify(notice: CollabNotice): Promise<void> } => ({
  notify: () => Promise.resolve(),
});

/** A subscribe-only token for a participant; a stub until the collab-panel PR signs one. */
export const subscriptionFor = (collabId: CollabId): Promise<QueryResult<RealtimeSubscription>> =>
  Promise.resolve({
    ok: false,
    error: {
      code: 'unavailable',
      message: `Live updates for ${channelFor(collabId)} are built by the collab-panel PR.`,
      retryAt: null,
    },
  });
