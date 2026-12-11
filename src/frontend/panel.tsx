import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Heading,
  Inline,
  LoadingButton,
  Lozenge,
  ProgressTracker,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  xcss,
} from '@forge/react';
import { makeInvoke } from '@forge/bridge';
import type {
  AgentView,
  CollabId,
  CommandResult,
  LogView,
  MeasuredComparisonView,
  ObjectId,
  OtherSeat,
  PanelCalls,
  PanelView,
  SeatId,
  TurnId,
} from '../domain';
import { AsksSection, DecisionAnswersList, GapAnswersList } from './components/asks/AsksAndAnswers';
import { MeasuredComparisonCard } from './components/baseline/MeasuredComparisonCard';
import { AuditLogSection } from './components/log/AuditLogSection';
import { ReopenControl } from './components/reopen/ReopenControl';
import { BriefSection } from './components/panel/BriefSection';
import {
  breakoutButtonLabel,
  buildPhaseStages,
  errorTextOf,
  formatCommandError,
  mcpSealingNotice,
  phaseAppearance,
  phaseGuidance,
  pickInitialCollabId,
  resolveDemoSeat,
} from './components/panel/format';
import { RevealedSummary } from './components/panel/RevealedSummary';
import {
  ackReadRetries,
  ackRecheckMs,
  ackSettleWindowMs,
  isBridgeAckTimeout,
  newBreakoutOf,
  pendingSaveOf,
  settleSave,
  unconfirmedSaveText,
} from './components/panel/settle';
import type { PendingSave, SaveTarget } from './components/panel/settle';
import { SeatStatusBar } from './components/panel/SeatStatusBar';
import { StartBreakoutCard } from './components/panel/StartBreakoutCard';
import { TurnsAndInputsSection } from './components/panel/TurnsAndInputsSection';
import { useRealtimeCollab } from './components/panel/useRealtimeCollab';
import type { RealtimeState } from './components/panel/useRealtimeCollab';

const invoke = makeInvoke<PanelCalls>();

const rootStyles = xcss({
  padding: 'space.150',
});

const cardStyles = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  padding: 'space.200',
});

const liveBadgeOf = (
  state: RealtimeState,
): { readonly label: string; readonly appearance: 'success' | 'inprogress' | 'warning' } | null => {
  switch (state) {
    case 'live':
      return { label: 'live', appearance: 'success' };
    case 'connecting':
      return { label: 'connecting', appearance: 'inprogress' };
    case 'offline':
      return { label: 'manual refresh', appearance: 'warning' };
    case 'idle':
      return null;
  }
};

const App = () => {
  const [collabId, setCollabId] = useState<CollabId | null>(null);
  const [actAs, setActAs] = useState<SeatId | null>(null);
  const [view, setView] = useState<PanelView | null>(null);
  const [seen, setSeen] = useState<AgentView | null>(null);
  const [loadingTurnId, setLoadingTurnId] = useState<TurnId | null>(null);
  const [log, setLog] = useState<LogView | null>(null);
  const [loadingLog, setLoadingLog] = useState(false);
  const [turnViews, setTurnViews] = useState<Readonly<Record<TurnId, AgentView>>>({});
  const [loadingTurnViews, setLoadingTurnViews] = useState(false);
  const [comparison, setComparison] = useState<MeasuredComparisonView | null>(null);
  const [removedIds, setRemovedIds] = useState<readonly ObjectId[]>([]);
  const [showStart, setShowStart] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingSave, setPendingSave] = useState<PendingSave | null>(null);

  const viewRef = useRef<PanelView | null>(view);
  viewRef.current = view;
  const pendingSaveRef = useRef<PendingSave | null>(pendingSave);
  pendingSaveRef.current = pendingSave;
  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  const autoSelectedRef = useRef(false);
  const inFlightRefreshRef = useRef(false);
  const queuedRefreshRef = useRef(false);
  const collabIdRef = useRef<CollabId | null>(collabId);
  const actAsRef = useRef<SeatId | null>(actAs);
  collabIdRef.current = collabId;
  actAsRef.current = actAs;
  const reloadRef = useRef<() => void>(() => undefined);
  const ackReadRetriesRef = useRef(0);
  const ackReadRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadPanel = useCallback(
    async (
      targetCollabId: CollabId | null,
      targetActAs: SeatId | null,
      options: { readonly silent?: boolean } = {},
    ): Promise<void> => {
      const seq = ++requestSeqRef.current;
      if (!options.silent) setRefreshing(true);
      try {
        const next = await invoke('getPanel', { collabId: targetCollabId, actAs: targetActAs });
        if (!mountedRef.current || seq !== requestSeqRef.current) return;
        ackReadRetriesRef.current = 0;

        if (!autoSelectedRef.current && targetCollabId === null && next.phase === 'none') {
          autoSelectedRef.current = true;
          const initial = pickInitialCollabId(next.breakouts);
          if (initial !== null) {
            setView(next);
            setCollabId(initial);
            return;
          }
        }

        if (next.phase !== 'none' && next.kind === 'demo' && targetActAs === null) {
          const defaultSeat = resolveDemoSeat(next, null);
          if (defaultSeat !== null) {
            setView(next);
            setActAs(defaultSeat);
            return;
          }
        }

        setView(next);
        setError(null);
      } catch (cause: unknown) {
        if (!mountedRef.current || seq !== requestSeqRef.current) return;
        if (options.silent === true && viewRef.current !== null) {
          if (isBridgeAckTimeout(cause)) {
            if (ackReadRetryRef.current === null && ackReadRetriesRef.current < ackReadRetries) {
              ackReadRetriesRef.current += 1;
              ackReadRetryRef.current = setTimeout(() => {
                ackReadRetryRef.current = null;
                if (mountedRef.current) reloadRef.current();
              }, ackRecheckMs);
            }
            return;
          }
          if (pendingSaveRef.current !== null) return;
        }
        setError(errorTextOf(cause));
      } finally {
        if (mountedRef.current && seq === requestSeqRef.current) {
          setRefreshing(false);
        }
      }
    },
    [],
  );

  const triggerRealtimeReload = useCallback(() => {
    if (inFlightRefreshRef.current) {
      queuedRefreshRef.current = true;
      return;
    }
    const run = async (): Promise<void> => {
      inFlightRefreshRef.current = true;
      try {
        await loadPanel(collabIdRef.current, actAsRef.current, { silent: true });
      } finally {
        inFlightRefreshRef.current = false;
        if (queuedRefreshRef.current && mountedRef.current) {
          queuedRefreshRef.current = false;
          void run();
        }
      }
    };
    void run();
  }, [loadPanel]);
  reloadRef.current = triggerRealtimeReload;

  const fetchSubscription = useCallback(
    (input: { readonly collabId: CollabId; readonly actAs: SeatId | null }) =>
      invoke('getSubscription', input),
    [],
  );

  const realtimeState = useRealtimeCollab({
    collabId: view !== null && view.phase !== 'none' ? view.collabId : null,
    phase: view?.phase ?? 'none',
    actAs,
    fetchSubscription,
    onNotice: triggerRealtimeReload,
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (ackReadRetryRef.current !== null) clearTimeout(ackReadRetryRef.current);
      ackReadRetryRef.current = null;
    };
  }, []);

  const isDemoBreakout = view !== null && view.phase !== 'none' && view.kind === 'demo';

  useEffect(() => {
    if (!isDemoBreakout || comparison !== null) return;
    void invoke('getMeasuredComparison').then(
      (data) => {
        if (mountedRef.current) setComparison(data);
      },
      () => undefined,
    );
  }, [isDemoBreakout, comparison]);

  useEffect(() => {
    setRemovedIds([]);
  }, [collabId]);

  useEffect(() => {
    setSeen(null);
    setLog(null);
    setTurnViews({});
    void loadPanel(collabId, actAs);
  }, [collabId, actAs, loadPanel]);

  useEffect(() => {
    if (pendingSave === null) return;
    const outcome = settleSave(pendingSave, view);
    if (outcome === 'waiting') return;
    setPendingSave(null);
    setBusy(false);
    if (outcome === 'failed') {
      setError(unconfirmedSaveText);
      return;
    }
    setError(null);
    setRemovedIds([]);
    setSeen(null);
    if (pendingSave.target.kind !== 'breakouts') return;
    const created = newBreakoutOf(pendingSave, view);
    if (created === null) return;
    setShowStart(false);
    autoSelectedRef.current = true;
    setCollabId(created);
    setActAs(pendingSave.target.demoSeat);
  }, [pendingSave, view]);

  const awaitingSave = pendingSave !== null && !pendingSave.expired;
  useEffect(() => {
    if (!awaitingSave) return undefined;
    const recheck = setInterval(triggerRealtimeReload, ackRecheckMs);
    const expiry = setTimeout(() => {
      setPendingSave((current) => (current === null ? null : { ...current, expired: true }));
    }, ackSettleWindowMs);
    return () => {
      clearInterval(recheck);
      clearTimeout(expiry);
    };
  }, [awaitingSave, triggerRealtimeReload]);

  const runCommand = async (
    target: SaveTarget,
    execute: () => Promise<CommandResult>,
    options: { readonly selectResult?: boolean; readonly demoSeat?: SeatId | null } = {},
  ): Promise<void> => {
    const before = viewRef.current;
    let settling = false;
    setBusy(true);
    setError(null);
    try {
      const result = await execute();
      if (!mountedRef.current) return;
      if (!result.ok) {
        setError(formatCommandError(result.error));
        return;
      }
      setRemovedIds([]);
      setSeen(null);
      if (options.selectResult) {
        setShowStart(false);
        autoSelectedRef.current = true;
        const nextSeat = options.demoSeat === undefined ? actAs : options.demoSeat;
        const targetChanged = result.collabId !== collabId || nextSeat !== actAs;
        setCollabId(result.collabId);
        if (options.demoSeat !== undefined) setActAs(options.demoSeat);
        if (!targetChanged) {
          await loadPanel(result.collabId, nextSeat, { silent: true });
        }
      } else {
        await loadPanel(collabId, actAs, { silent: true });
      }
    } catch (cause: unknown) {
      if (!mountedRef.current) return;
      const pending = pendingSaveOf(cause, target, before);
      if (pending !== null) {
        settling = true;
        setPendingSave(pending);
        triggerRealtimeReload();
        return;
      }
      setError(errorTextOf(cause));
    } finally {
      if (mountedRef.current && !settling) setBusy(false);
    }
  };

  const handleStart = (other: OtherSeat) => {
    void runCommand({ kind: 'breakouts', demoSeat: null }, () => invoke('openCollab', { other }), {
      selectResult: true,
      demoSeat: null,
    });
  };

  const handleSelectBreakout = (id: CollabId) => {
    autoSelectedRef.current = true;
    setShowStart(false);
    setError(null);
    setCollabId(id);
    setActAs(null);
  };

  const handleInspectTurn = (turnId: TurnId) => {
    if (view === null || view.phase === 'none') return;
    if (seen?.turnId === turnId) {
      setSeen(null);
      return;
    }
    setLoadingTurnId(turnId);
    setError(null);
    const activeCollabId = view.collabId;
    const effectiveSeat = view.kind === 'demo' ? (actAs ?? view.viewer.actingAs) : null;
    void invoke('getAgentView', { collabId: activeCollabId, actAs: effectiveSeat, turnId }).then(
      (result) => {
        if (!mountedRef.current || collabIdRef.current !== activeCollabId) return;
        if (result.ok) {
          setSeen(result.value);
        } else {
          setError(formatCommandError(result.error));
        }
        setLoadingTurnId(null);
      },
      (cause: unknown) => {
        if (!mountedRef.current) return;
        setError(errorTextOf(cause));
        setLoadingTurnId(null);
      },
    );
  };

  const handleOpenLog = () => {
    if (view === null || view.phase === 'none' || !view.canSeeLog) return;
    const activeCollabId = view.collabId;
    const targetSeat = view.kind === 'demo' ? (actAs ?? view.viewer.actingAs) : null;
    setLoadingLog(true);
    setError(null);
    void invoke('getLog', { collabId: activeCollabId, actAs: targetSeat }).then(
      (result) => {
        if (!mountedRef.current || collabIdRef.current !== activeCollabId) return;
        if (result.ok) setLog(result.value);
        else setError(formatCommandError(result.error));
        setLoadingLog(false);
      },
      (cause: unknown) => {
        if (!mountedRef.current) return;
        setError(errorTextOf(cause));
        setLoadingLog(false);
      },
    );
  };

  const handleLoadAllTurnViews = () => {
    if (view === null || view.phase === 'none') return;
    const activeCollabId = view.collabId;
    const targetSeat = view.kind === 'demo' ? (actAs ?? view.viewer.actingAs) : null;
    const inspectable = view.turns.filter((turn) => turn.canSeeInputs && turn.seat !== null);
    if (inspectable.length === 0) return;
    setLoadingTurnViews(true);
    setError(null);
    void Promise.all(
      inspectable.map(async (turn) => ({
        turnId: turn.turnId,
        result: await invoke('getAgentView', {
          collabId: activeCollabId,
          actAs: targetSeat,
          turnId: turn.turnId,
        }),
      })),
    ).then(
      (results) => {
        if (!mountedRef.current || collabIdRef.current !== activeCollabId) return;
        const collected: Record<TurnId, AgentView> = {};
        for (const entry of results) {
          if (entry.result.ok) {
            collected[entry.turnId] = entry.result.value;
          } else {
            setError(formatCommandError(entry.result.error));
          }
        }
        setTurnViews(collected);
        setLoadingTurnViews(false);
      },
      (cause: unknown) => {
        if (!mountedRef.current) return;
        setError(errorTextOf(cause));
        setLoadingTurnViews(false);
      },
    );
  };

  const handleToggleRemove = (objectId: ObjectId) => {
    setRemovedIds((current) =>
      current.includes(objectId)
        ? current.filter((item) => item !== objectId)
        : [...current, objectId],
    );
  };

  if (view === null && error !== null) {
    return (
      <Box xcss={rootStyles}>
        <SectionMessage appearance="error" title="Breakout Bubble could not load">
          <Stack space="space.100">
            <Text>{error}</Text>
            <Inline>
              <Button onClick={() => void loadPanel(collabId, actAs)}>Retry loading</Button>
            </Inline>
          </Stack>
        </SectionMessage>
      </Box>
    );
  }

  if (view === null) {
    return (
      <Box xcss={rootStyles}>
        <Spinner label="Loading Breakout Bubble" />
      </Box>
    );
  }

  const startAllowed = view.phase === 'none' ? view.start.allowed : view.budget.startsLeft > 0;
  const personas = view.phase === 'none' ? view.start.personas : undefined;
  const effectiveActAs =
    view.phase !== 'none' && view.kind === 'demo' ? (actAs ?? view.viewer.actingAs) : null;
  const stages = view.phase === 'none' ? null : buildPhaseStages(view.phase);
  const liveBadge = liveBadgeOf(realtimeState);
  const showHeaderGuidance = view.phase !== 'briefing' && view.phase !== 'escalated';

  return (
    <Box xcss={rootStyles}>
      <Stack space="space.200">
        <Box xcss={cardStyles}>
          <Stack space="space.150">
            <Inline spread="space-between" alignBlock="center" shouldWrap>
              <Inline space="space.100" alignBlock="center" shouldWrap>
                <Heading size="small">Breakout Bubble</Heading>
                <Lozenge appearance={phaseAppearance(view.phase)}>{view.phase}</Lozenge>
                {view.phase !== 'none' && view.replayed ? (
                  <Lozenge appearance="discovery">recorded run</Lozenge>
                ) : null}
                {liveBadge !== null ? (
                  <Lozenge appearance={liveBadge.appearance}>{liveBadge.label}</Lozenge>
                ) : null}
              </Inline>

              <Inline space="space.100" alignBlock="center" shouldWrap>
                <Button
                  appearance={view.phase === 'none' ? 'primary' : 'default'}
                  spacing="compact"
                  isDisabled={busy}
                  onClick={() => setShowStart((current) => !current)}
                >
                  Start a breakout
                </Button>
                <LoadingButton
                  appearance="subtle"
                  spacing="compact"
                  isLoading={refreshing}
                  isDisabled={busy || refreshing}
                  onClick={() => void loadPanel(collabId, actAs)}
                >
                  Refresh
                </LoadingButton>
              </Inline>
            </Inline>

            <Inline spread="space-between" alignBlock="center" shouldWrap>
              <Text size="small" color="color.text.subtle">
                {`${view.budget.startsLeft} of ${view.budget.startsPerDay} starts left today`}
              </Text>
              {view.phase !== 'none' ? (
                <Text size="small" color="color.text.subtle">
                  {`v${view.version} · ${view.kind === 'demo' ? 'demo breakout' : 'real breakout'}`}
                </Text>
              ) : null}
            </Inline>

            {stages !== null ? (
              <ProgressTracker items={stages} label="Breakout progress" spacing="compact" />
            ) : null}

            {showHeaderGuidance ? <Text>{phaseGuidance(view)}</Text> : null}

            {view.phase !== 'none' && view.replayed ? (
              <SectionMessage appearance="information" title="Recorded replay">
                <Text>This is a recorded run.</Text>
              </SectionMessage>
            ) : null}

            {view.phase === 'invited' && (view.canAccept || view.canDecline) ? (
              <Inline space="space.100" alignBlock="center" shouldWrap>
                {view.canAccept ? (
                  <LoadingButton
                    appearance="primary"
                    isLoading={busy}
                    isDisabled={busy}
                    onClick={() =>
                      void runCommand({ kind: 'phase' }, () =>
                        invoke('acceptInvite', {
                          collabId: view.collabId,
                          actAs: effectiveActAs,
                        }),
                      )
                    }
                  >
                    Accept
                  </LoadingButton>
                ) : null}
                {view.canDecline ? (
                  <LoadingButton
                    appearance="danger"
                    isLoading={busy}
                    isDisabled={busy}
                    onClick={() =>
                      void runCommand({ kind: 'phase' }, () =>
                        invoke('declineInvite', {
                          collabId: view.collabId,
                          actAs: effectiveActAs,
                        }),
                      )
                    }
                  >
                    Decline
                  </LoadingButton>
                ) : null}
              </Inline>
            ) : null}

            {view.phase !== 'none' && view.canWithdraw ? (
              <Inline>
                <LoadingButton
                  appearance="subtle"
                  spacing="compact"
                  isLoading={busy}
                  isDisabled={busy}
                  onClick={() =>
                    void runCommand({ kind: 'phase' }, () =>
                      invoke('withdraw', {
                        collabId: view.collabId,
                        actAs: effectiveActAs,
                      }),
                    )
                  }
                >
                  Withdraw
                </LoadingButton>
              </Inline>
            ) : null}
          </Stack>
        </Box>

        {pendingSave !== null ? (
          <Inline space="space.100" alignBlock="center">
            <Spinner size="small" label="Saving" />
            <Text color="color.text.subtle">Saving…</Text>
          </Inline>
        ) : null}

        {pendingSave === null && error !== null ? (
          <SectionMessage appearance="error" title="Action failed">
            <Text>{error}</Text>
          </SectionMessage>
        ) : null}

        <StartBreakoutCard
          isOpen={showStart}
          allowed={startAllowed}
          budget={view.budget}
          busy={busy}
          personas={personas}
          onStart={handleStart}
          onClose={() => setShowStart(false)}
        />

        {view.phase !== 'none' ? (
          <SeatStatusBar
            view={view}
            actAs={effectiveActAs}
            {...(view.phase === 'sealing' ? { sealed: view.sealed } : {})}
            busy={busy}
            onSwitchSeat={(seat) => {
              setSeen(null);
              setActAs(seat);
            }}
          />
        ) : null}

        {view.phase === 'briefing' ||
        view.phase === 'sealing' ||
        view.phase === 'reviewing' ||
        view.phase === 'escalated' ||
        view.phase === 'recording' ||
        view.phase === 'closed' ? (
          <BriefSection
            view={view}
            canEditBrief={view.phase === 'briefing' && view.canEditBrief}
            canApprove={view.phase === 'briefing' && view.canApprove}
            removedIds={removedIds}
            busy={busy}
            onToggleRemove={handleToggleRemove}
            onApprove={() =>
              void runCommand({ kind: 'phase' }, () =>
                invoke('approveBrief', {
                  collabId: view.collabId,
                  actAs: effectiveActAs,
                  removedObjectIds: removedIds,
                }),
              )
            }
          />
        ) : null}

        {view.phase === 'sealing' ? (
          <SectionMessage appearance="information" title="Sealed positions in progress">
            <Stack space="space.075">
              <Text>
                Neither side can see the other&apos;s position until both agents finish sealing.
                This panel updates live when the round reveals.
              </Text>
              {(() => {
                const notice = mcpSealingNotice(view);
                return notice !== null ? <Text>{notice}</Text> : null;
              })()}
            </Stack>
          </SectionMessage>
        ) : null}

        {view.phase === 'reviewing' ||
        view.phase === 'escalated' ||
        view.phase === 'recording' ||
        view.phase === 'closed' ? (
          <Stack space="space.150">
            <RevealedSummary
              view={view}
              busy={busy}
              onShareHold={(item) =>
                void runCommand({ kind: 'hold', item }, () =>
                  invoke('share', {
                    collabId: view.collabId,
                    actAs: effectiveActAs,
                    itemKind: item.itemKind,
                    itemId: item.itemId,
                  }),
                )
              }
              onDeclineHold={(item) =>
                void runCommand({ kind: 'hold', item }, () =>
                  invoke('decline', {
                    collabId: view.collabId,
                    actAs: effectiveActAs,
                    itemKind: item.itemKind,
                    itemId: item.itemId,
                  }),
                )
              }
              onDismissGap={(gapId, reason) =>
                void runCommand({ kind: 'gap', gapId }, () =>
                  invoke('dismissGap', {
                    collabId: view.collabId,
                    actAs: effectiveActAs,
                    gapId,
                    reason,
                  }),
                )
              }
              onDecide={(decisionId, choice, ownText) =>
                void runCommand({ kind: 'decision', decisionId }, () =>
                  invoke('decide', {
                    collabId: view.collabId,
                    actAs: effectiveActAs,
                    decisionId,
                    choice,
                    ownText,
                  }),
                )
              }
              onReassign={(decisionId) =>
                void runCommand({ kind: 'decision', decisionId }, () =>
                  invoke('reassign', {
                    collabId: view.collabId,
                    actAs: effectiveActAs,
                    decisionId,
                  }),
                )
              }
              renderGapExtra={(gap) => (
                <GapAnswersList
                  gap={gap}
                  asks={view.asks}
                  seatNames={{ A: view.seats.A.displayName, B: view.seats.B.displayName }}
                  busy={busy}
                  onShare={(item) =>
                    void runCommand({ kind: 'hold', item }, () =>
                      invoke('share', {
                        collabId: view.collabId,
                        actAs: effectiveActAs,
                        itemKind: item.itemKind,
                        itemId: item.itemId,
                      }),
                    )
                  }
                  onDecline={(item) =>
                    void runCommand({ kind: 'hold', item }, () =>
                      invoke('decline', {
                        collabId: view.collabId,
                        actAs: effectiveActAs,
                        itemKind: item.itemKind,
                        itemId: item.itemId,
                      }),
                    )
                  }
                />
              )}
              renderDecisionFooter={(decision) => (
                <Stack space="space.075">
                  <DecisionAnswersList
                    decision={decision}
                    gaps={view.gaps}
                    asks={view.asks}
                    seatNames={{ A: view.seats.A.displayName, B: view.seats.B.displayName }}
                    busy={busy}
                    onShare={(item) =>
                      void runCommand({ kind: 'hold', item }, () =>
                        invoke('share', {
                          collabId: view.collabId,
                          actAs: effectiveActAs,
                          itemKind: item.itemKind,
                          itemId: item.itemId,
                        }),
                      )
                    }
                    onDecline={(item) =>
                      void runCommand({ kind: 'hold', item }, () =>
                        invoke('decline', {
                          collabId: view.collabId,
                          actAs: effectiveActAs,
                          itemKind: item.itemKind,
                          itemId: item.itemId,
                        }),
                      )
                    }
                  />
                  <ReopenControl
                    decision={decision}
                    busy={busy}
                    onReopen={(decisionId, reason) =>
                      void runCommand({ kind: 'decision', decisionId }, () =>
                        invoke('reopen', {
                          collabId: view.collabId,
                          actAs: effectiveActAs,
                          decisionId,
                          reason,
                        }),
                      )
                    }
                  />
                </Stack>
              )}
            />
            <AsksSection
              asks={view.asks}
              seatNames={{ A: view.seats.A.displayName, B: view.seats.B.displayName }}
            />
          </Stack>
        ) : null}

        {view.phase !== 'none' ? (
          <TurnsAndInputsSection
            view={view}
            seen={seen}
            loadingTurnId={loadingTurnId}
            busy={busy}
            onInspectTurn={handleInspectTurn}
            onClearSeen={() => setSeen(null)}
            onRetryTurn={(turnId) =>
              void runCommand({ kind: 'turn', turnId }, () =>
                invoke('retryTurn', {
                  collabId: view.collabId,
                  actAs: effectiveActAs,
                  turnId,
                }),
              )
            }
            onWatchReplay={() =>
              void runCommand(
                { kind: 'breakouts', demoSeat: effectiveActAs },
                () => invoke('openReplay', { collabId: view.collabId, actAs: effectiveActAs }),
                { selectResult: true, demoSeat: effectiveActAs },
              )
            }
          />
        ) : null}

        {view.phase !== 'none' ? (
          <AuditLogSection
            view={view}
            log={log}
            loadingLog={loadingLog}
            turnViews={turnViews}
            loadingTurnViews={loadingTurnViews}
            onOpenLog={handleOpenLog}
            onLoadAllTurnViews={handleLoadAllTurnViews}
          />
        ) : null}

        {view.phase !== 'none' && view.kind === 'demo' ? (
          <MeasuredComparisonCard comparison={comparison} />
        ) : null}

        <Box xcss={cardStyles}>
          <Stack space="space.100">
            <Heading size="xsmall">Breakouts on this work item</Heading>
            {view.breakouts.length === 0 ? (
              <Text size="small" color="color.text.subtle">
                No breakouts yet on this work item.
              </Text>
            ) : (
              <Inline space="space.100" shouldWrap>
                {view.breakouts.map((breakout) => (
                  <Button
                    key={breakout.collabId}
                    spacing="compact"
                    isSelected={view.phase !== 'none' && breakout.collabId === view.collabId}
                    isDisabled={busy}
                    onClick={() => handleSelectBreakout(breakout.collabId)}
                  >
                    {breakoutButtonLabel(breakout)}
                  </Button>
                ))}
              </Inline>
            )}
          </Stack>
        </Box>
      </Stack>
    </Box>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
