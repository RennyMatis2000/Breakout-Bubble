import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  ButtonGroup,
  Heading,
  Inline,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
} from '@forge/react';
import { makeInvoke } from '@forge/bridge';
import type { AgentView, CardStatus, CollabId, PanelCalls, PanelView, SeatId } from '../domain';

const invoke = makeInvoke<PanelCalls>();

const cardLine = (status: CardStatus | null): string => {
  switch (status) {
    case 'present':
      return 'agent card present.';
    case 'missing':
      return 'no agent card.';
    case 'no_confluence':
      return 'no agent card, since Confluence is not connected.';
    case null:
      return 'agent card not read yet.';
  }
};

const detail = (view: PanelView): readonly string[] => {
  switch (view.phase) {
    case 'none':
      return [
        view.start.allowed
          ? 'Start a breakout with Alex, Sam or a teammate.'
          : 'No breakout can start today.',
      ];
    case 'invited':
      return [`${view.seats.B.displayName} is invited.`];
    case 'declined':
      return ['The invitation was declined.'];
    case 'withdrawn':
      return ['The breakout was withdrawn.'];
    case 'briefing':
      return [
        `Brief: ${view.brief.length} items, ${view.brief.filter((item) => item.status === 'withheld').length} withheld.`,
      ];
    case 'sealing':
      return [
        `Sealed: Alex ${view.sealed.A ? 'yes' : 'not yet'}, Sam ${view.sealed.B ? 'yes' : 'not yet'}.`,
      ];
    case 'reviewing':
      return [
        `Gaps: ${view.gaps.length}. Asks: ${view.asks.length}.`,
        view.replayed ? 'This is a recorded run.' : '',
      ];
    case 'escalated':
      return [
        `Decisions: ${view.decisions.length}, ${view.decisions.filter((d) => d.status !== 'decided').length} open.`,
      ];
    case 'recording':
      return ['The decision page is being written.'];
    case 'closed':
      return [
        view.page.status === 'published'
          ? `Recorded in Confluence, version ${view.page.version}.`
          : 'Closed.',
      ];
  }
};

const App = () => {
  const [collabId, setCollabId] = useState<CollabId | null>(null);
  const [actAs, setActAs] = useState<SeatId | null>(null);
  const [view, setView] = useState<PanelView | null>(null);
  const [seen, setSeen] = useState<AgentView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSeen(null);
    void invoke('getPanel', { collabId, actAs }).then(setView, (cause: unknown) =>
      setError(String(cause)),
    );
  }, [collabId, actAs]);

  const showInputs = (turnId: string): void => {
    if (collabId === null) return;
    void invoke('getAgentView', { collabId, actAs, turnId }).then(
      (result) => (result.ok ? setSeen(result.value) : setError(result.error.message)),
      (cause: unknown) => setError(String(cause)),
    );
  };

  if (error !== null) {
    return (
      <SectionMessage appearance="error" title="Breakout Bubble could not load">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }
  if (view === null) return <Spinner label="Loading Breakout Bubble" />;

  return (
    <Stack space="space.150">
      <Heading size="small">Breakout Bubble</Heading>
      <Inline space="space.100" alignBlock="center">
        <Text>Phase</Text>
        <Lozenge appearance="inprogress">{view.phase}</Lozenge>
        <Text>{`${view.budget.startsLeft} of ${view.budget.startsPerDay} starts left today`}</Text>
      </Inline>
      {detail(view)
        .filter((line) => line !== '')
        .map((line) => (
          <Text key={line}>{line}</Text>
        ))}
      {view.phase === 'none' ? null : (
        <Stack space="space.050">
          {(['A', 'B'] as const).map((seat) => (
            <Text key={seat}>
              {`${view.seats[seat].displayName}: ${cardLine(view.seats[seat].cardStatus)}`}
            </Text>
          ))}
          <Inline space="space.100" shouldWrap>
            {view.turns.flatMap((turn) =>
              turn.canSeeInputs && turn.seat !== null
                ? [
                    <Button key={turn.turnId} onClick={() => showInputs(turn.turnId)}>
                      {`What ${view.seats[turn.seat].displayName} could see (${turn.kind})`}
                    </Button>,
                  ]
                : [],
            )}
          </Inline>
          {(seen?.objects ?? []).map((item, index) => (
            <Text key={`${seen?.turnId ?? ''}:${index}`}>
              {`${item.kind}: ${item.object.kind === 'object' ? item.object.title : 'private object'}`}
            </Text>
          ))}
        </Stack>
      )}
      {view.phase !== 'none' && view.kind === 'demo' ? (
        <ButtonGroup label="Act as">
          <Button isSelected={actAs === 'A'} onClick={() => setActAs('A')}>
            Act as seat A
          </Button>
          <Button isSelected={actAs === 'B'} onClick={() => setActAs('B')}>
            Act as seat B
          </Button>
        </ButtonGroup>
      ) : null}
      <Heading size="xsmall">Breakouts on this work item</Heading>
      <Inline space="space.100" shouldWrap>
        {view.breakouts.map((breakout) => (
          <Button
            key={breakout.collabId}
            isSelected={breakout.collabId === collabId}
            onClick={() => setCollabId(breakout.collabId)}
          >
            {`${breakout.phase}${breakout.replayed ? ' (recorded run)' : ''}`}
          </Button>
        ))}
      </Inline>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
