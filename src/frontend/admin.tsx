import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  Heading,
  Inline,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
} from '@forge/react';
import { makeInvoke } from '@forge/bridge';
import type { AdminCalls, SetupView } from '../domain';

const invoke = makeInvoke<AdminCalls>();

const App = () => {
  const [view, setView] = useState<SetupView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void invoke('getSetup').then(setView, (cause: unknown) => setError(String(cause)));
  }, []);

  if (error !== null) {
    return (
      <SectionMessage appearance="error" title="Setup could not load">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }
  if (view === null) return <Spinner label="Loading setup" />;

  return (
    <Stack space="space.150">
      <Heading size="medium">Breakout Bubble setup</Heading>
      <Button
        appearance="primary"
        isDisabled={!view.canSetUp}
        onClick={() =>
          void invoke('setUpDemo').then(setView, (cause: unknown) => setError(String(cause)))
        }
      >
        Set up demo
      </Button>
      <Text>{`Confluence: ${view.connectivity?.confluence ?? 'not checked'}`}</Text>
      <Text>{`Active check set: ${view.connectivity?.activeCheckSet ?? 'none'}`}</Text>
      {(view.connectivity?.routes ?? []).map((ping) => (
        <Inline key={ping.route} space="space.100">
          <Text>{ping.route}</Text>
          <Lozenge appearance={ping.ok ? 'success' : 'removed'}>
            {ping.ok ? 'answers' : (ping.error ?? 'down')}
          </Lozenge>
        </Inline>
      ))}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
