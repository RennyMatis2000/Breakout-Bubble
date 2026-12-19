import { useEffect, useRef, useState } from 'react';
import { realtime } from '@forge/bridge';
import type { CollabId, Phase, QueryResult, RealtimeSubscription, SeatId } from '../../../domain';
import { parseRealtimeNotice, refreshDelayMs, shouldSubscribePhase } from './format';

/** How long after a subscription goes live the panel reads once more, since `subscribeGlobal` resolves before the server holds the subscription. */
export const subscribeSettleMs = 5_000;

/** Live connection status rendered quietly in the panel header. */
export type RealtimeState = 'idle' | 'connecting' | 'live' | 'offline';

/** Options for `useRealtimeCollab`. */
export interface UseRealtimeCollabOptions {
  readonly collabId: CollabId | null;
  readonly phase: Phase | 'none';
  readonly actAs: SeatId | null;
  readonly fetchSubscription: (input: {
    readonly collabId: CollabId;
    readonly actAs: SeatId | null;
  }) => Promise<QueryResult<RealtimeSubscription>>;
  readonly onNotice: () => void;
}

/** Subscribes to a token-locked global Realtime channel and triggers a resolver re-read on notice. */
export const useRealtimeCollab = ({
  collabId,
  phase,
  actAs,
  fetchSubscription,
  onNotice,
}: UseRealtimeCollabOptions): RealtimeState => {
  const [state, setState] = useState<RealtimeState>('idle');
  const onNoticeRef = useRef(onNotice);
  const fetchSubRef = useRef(fetchSubscription);
  const actAsRef = useRef(actAs);
  onNoticeRef.current = onNotice;
  fetchSubRef.current = fetchSubscription;
  actAsRef.current = actAs;

  const active = collabId !== null && shouldSubscribePhase(phase);

  useEffect(() => {
    if (!active || collabId === null) {
      setState('idle');
      return undefined;
    }

    let cancelled = false;
    let activeUnsubscribe: (() => Promise<void>) | null = null;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanupSubscription = () => {
      if (refreshTimer !== null) {
        clearTimeout(refreshTimer);
        refreshTimer = null;
      }
      if (settleTimer !== null) {
        clearTimeout(settleTimer);
        settleTimer = null;
      }
      if (activeUnsubscribe !== null) {
        const stop = activeUnsubscribe;
        activeUnsubscribe = null;
        void stop().catch(() => undefined);
      }
    };

    const connect = async (): Promise<void> => {
      cleanupSubscription();
      if (cancelled) return;
      setState('connecting');

      let result: QueryResult<RealtimeSubscription>;
      try {
        result = await fetchSubRef.current({ collabId, actAs: actAsRef.current });
      } catch {
        if (!cancelled) setState('offline');
        return;
      }
      if (cancelled) return;
      if (!result.ok) {
        setState('offline');
        return;
      }

      const { channel, token, expiresAt } = result.value;
      try {
        const subscription = await realtime.subscribeGlobal(
          channel,
          (payload, error) => {
            if (cancelled) return;
            if (error !== undefined) {
              setState('offline');
              return;
            }
            const notice = parseRealtimeNotice(payload);
            if (notice !== null && notice.collabId === collabId) {
              onNoticeRef.current();
            }
          },
          { token, replaySeconds: 30 },
        );
        if (cancelled) {
          void subscription.unsubscribe().catch(() => undefined);
          return;
        }
        activeUnsubscribe = () => subscription.unsubscribe();
        setState('live');
        // GOTCHA(@forge/bridge realtime): publishGlobal drops a notice sent while the channel
        // has no subscriber, replaySeconds does not bring it back, and subscribeGlobal resolves
        // about 2 s before the server holds the subscription. So the panel reads now and again
        // once that window has passed, and a notice lost at a first subscribe or a token refresh
        // still reaches it.
        onNoticeRef.current();
        settleTimer = setTimeout(() => {
          settleTimer = null;
          if (!cancelled) onNoticeRef.current();
        }, subscribeSettleMs);
        refreshTimer = setTimeout(
          () => {
            void connect();
          },
          refreshDelayMs(expiresAt, Date.now()),
        );
      } catch {
        if (!cancelled) setState('offline');
      }
    };

    void connect();

    return () => {
      cancelled = true;
      cleanupSubscription();
    };
  }, [active, collabId]);

  return state;
};
