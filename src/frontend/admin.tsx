import React, { useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Heading,
  Inline,
  LoadingButton,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  xcss,
} from '@forge/react';
import { makeInvoke } from '@forge/bridge';
import type { AdminCalls, SetupView } from '../domain';
import { ConnectivitySection } from './components/setup/ConnectivitySection';
import { hasLiveRoute, mergeRefreshedView } from './components/setup/format';
import { ScenarioResultsTable } from './components/setup/ScenarioResultsTable';

const invoke = makeInvoke<AdminCalls>();

const pageStyles = xcss({
  padding: 'space.250',
});

const headerCardStyles = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  padding: 'space.250',
});

const errorTextOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

const App = () => {
  const [view, setView] = useState<SetupView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'idle' | 'refreshing' | 'seeding'>('idle');
  const mountedRef = useRef(true);

  const refresh = () => {
    setBusy('refreshing');
    setError(null);
    void invoke('getSetup').then(
      (next) => {
        if (!mountedRef.current) return;
        setView((current) => mergeRefreshedView(current, next));
        setBusy('idle');
      },
      (cause: unknown) => {
        if (!mountedRef.current) return;
        setError(errorTextOf(cause));
        setBusy('idle');
      },
    );
  };

  const runSetup = () => {
    setBusy('seeding');
    setError(null);
    void invoke('setUpDemo').then(
      (next) => {
        if (!mountedRef.current) return;
        setView(next);
        setBusy('idle');
      },
      (cause: unknown) => {
        if (!mountedRef.current) return;
        setError(errorTextOf(cause));
        setBusy('idle');
      },
    );
  };

  useEffect(() => {
    mountedRef.current = true;
    void invoke('getSetup').then(
      (next) => {
        if (mountedRef.current) setView((current) => mergeRefreshedView(current, next));
      },
      (cause: unknown) => {
        if (mountedRef.current) setError(errorTextOf(cause));
      },
    );
    return () => {
      mountedRef.current = false;
    };
  }, []);

  if (view === null && error !== null) {
    return (
      <Box xcss={pageStyles}>
        <SectionMessage appearance="error" title="Setup could not load">
          <Text>{error}</Text>
        </SectionMessage>
      </Box>
    );
  }
  if (view === null) {
    return (
      <Box xcss={pageStyles}>
        <Spinner label="Loading setup" />
      </Box>
    );
  }

  return (
    <Box xcss={pageStyles}>
      <Stack space="space.250">
        <Box xcss={headerCardStyles}>
          <Stack space="space.150">
            <Heading size="medium">Breakout Bubble setup</Heading>
            <Text color="color.text.subtle">
              Create the three demo scenarios (Settings sync, Retiring API v1, and Release go/no-go)
              with Alex and Sam persona tags, private objects, and agent card pages. Running setup
              more than once reuses existing items without duplicating them.
            </Text>
            <Inline space="space.150" alignBlock="center">
              <LoadingButton
                appearance="primary"
                isLoading={busy === 'seeding'}
                isDisabled={!view.canSetUp || busy !== 'idle'}
                onClick={runSetup}
              >
                Set up demo
              </LoadingButton>
              <Button isDisabled={busy !== 'idle'} onClick={refresh}>
                Check connectivity
              </Button>
            </Inline>
            {!view.canSetUp ? (
              <SectionMessage appearance="warning" title="Jira administrator access required">
                <Text>
                  Only a Jira administrator can run demo setup. Sign in with an admin account to
                  enable the button.
                </Text>
              </SectionMessage>
            ) : null}
          </Stack>
        </Box>

        {error !== null ? (
          <SectionMessage appearance="error" title="Setup request failed">
            <Text>{error}</Text>
          </SectionMessage>
        ) : null}

        {view.connectivity !== null &&
        view.connectivity.activeCheckSet === null &&
        !hasLiveRoute(view) ? (
          <SectionMessage appearance="information" title="No live model route configured">
            <Text>
              Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID (and optionally GROQ_API_KEY) as
              encrypted Forge variables in this environment so live agent turns can run.
            </Text>
          </SectionMessage>
        ) : null}

        {view.lastRun !== null ? (
          <ScenarioResultsTable ranAt={view.lastRun.ranAt} scenarios={view.lastRun.scenarios} />
        ) : null}

        <ConnectivitySection connectivity={view.connectivity} />
      </Stack>
    </Box>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
