import React from 'react';
import {
  Box,
  Button,
  Heading,
  Inline,
  Link,
  List,
  ListItem,
  LoadingButton,
  Lozenge,
  SectionMessage,
  Stack,
  Text,
  xcss,
} from '@forge/react';
import type { AgentView, CollabBase, TurnId } from '../../../domain';
import {
  evidenceKindAppearance,
  formatUtcTime,
  seenObjectLine,
  turnAppearance,
  turnInputsButtonLabel,
  turnStatusLabel,
} from './format';

const cardStyles = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  padding: 'space.200',
});

const seenBoxStyles = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.small',
  padding: 'space.150',
});

/** Props for `TurnsAndInputsSection`. */
export interface TurnsAndInputsSectionProps {
  readonly view: CollabBase;
  readonly seen: AgentView | null;
  readonly loadingTurnId: TurnId | null;
  readonly busy: boolean;
  readonly onInspectTurn: (turnId: TurnId) => void;
  readonly onClearSeen: () => void;
  readonly onRetryTurn: (turnId: TurnId) => void;
  readonly onWatchReplay: () => void;
}

/** Shows turn progress, Retry and `waiting_quota` replay controls, and "What this agent could see" lists. */
export const TurnsAndInputsSection = ({
  view,
  seen,
  loadingTurnId,
  busy,
  onInspectTurn,
  onClearSeen,
  onRetryTurn,
  onWatchReplay,
}: TurnsAndInputsSectionProps) => {
  const waitingQuota = view.turns.find((turn) => turn.status === 'waiting_quota') ?? null;
  const seatNames = { A: view.seats.A.displayName, B: view.seats.B.displayName } as const;

  if (view.turns.length === 0 && !view.canWatchReplay) return null;

  return (
    <Box xcss={cardStyles}>
      <Stack space="space.150">
        <Heading size="xsmall">Agent turns and inputs</Heading>

        {waitingQuota !== null ? (
          <SectionMessage appearance="warning" title="Waiting for free daily model quota">
            <Stack space="space.100">
              <Text>
                {waitingQuota.quota !== null
                  ? `Free routes have spent today's quota. Turns resume automatically after ${formatUtcTime(waitingQuota.quota.resumesAt)}.`
                  : 'Free routes have spent today\u2019s quota and will resume at the next 00:00 UTC reset.'}
              </Text>
              {view.canWatchReplay ? (
                <Inline>
                  <LoadingButton
                    appearance="primary"
                    isLoading={busy}
                    isDisabled={busy}
                    onClick={onWatchReplay}
                  >
                    Watch a recorded run
                  </LoadingButton>
                </Inline>
              ) : null}
            </Stack>
          </SectionMessage>
        ) : view.canWatchReplay ? (
          <Inline>
            <LoadingButton
              appearance="primary"
              isLoading={busy}
              isDisabled={busy}
              onClick={onWatchReplay}
            >
              Watch a recorded run
            </LoadingButton>
          </Inline>
        ) : null}

        <Stack space="space.075">
          {view.turns.map((turn) => {
            const seatLabel = turn.seat === null ? 'Publish' : seatNames[turn.seat];
            return (
              <Inline key={turn.turnId} spread="space-between" alignBlock="center" shouldWrap>
                <Inline space="space.075" alignBlock="center" shouldWrap>
                  <Text size="small" weight="medium">
                    {`${seatLabel} · ${turn.kind}`}
                  </Text>
                  <Lozenge appearance={turnAppearance(turn.status)}>
                    {turnStatusLabel(turn.status)}
                  </Lozenge>
                  {turn.route !== null ? (
                    <Lozenge appearance="neutral">{turn.route}</Lozenge>
                  ) : null}
                  {turn.attempts > 0 ? (
                    <Text size="small" color="color.text.subtle">
                      {`attempt ${turn.attempts}`}
                    </Text>
                  ) : null}
                  {turn.errorCode !== null ? (
                    <Text size="small" color="color.text.subtle">
                      {`(${turn.errorCode})`}
                    </Text>
                  ) : null}
                </Inline>

                <Inline space="space.075" alignBlock="center" shouldWrap>
                  {turn.retry !== null ? (
                    turn.retry.allowed ? (
                      <LoadingButton
                        appearance="warning"
                        spacing="compact"
                        isLoading={busy}
                        isDisabled={busy}
                        onClick={() => onRetryTurn(turn.turnId)}
                      >
                        Retry
                      </LoadingButton>
                    ) : (
                      <Text size="small" color="color.text.subtle">
                        {turn.retry.availableAt !== null
                          ? `Retry at ${formatUtcTime(turn.retry.availableAt)}`
                          : 'Retry unavailable'}
                      </Text>
                    )
                  ) : null}

                  {turn.canSeeInputs && turn.seat !== null ? (
                    <LoadingButton
                      spacing="compact"
                      isSelected={seen?.turnId === turn.turnId}
                      isLoading={loadingTurnId === turn.turnId}
                      isDisabled={loadingTurnId !== null}
                      onClick={() => onInspectTurn(turn.turnId)}
                    >
                      {turnInputsButtonLabel(seatNames, turn)}
                    </LoadingButton>
                  ) : null}
                </Inline>
              </Inline>
            );
          })}
        </Stack>

        {seen !== null ? (
          <Box xcss={seenBoxStyles}>
            <Stack space="space.100">
              <Inline spread="space-between" alignBlock="center" shouldWrap>
                <Inline space="space.075" alignBlock="center" shouldWrap>
                  <Heading size="xxsmall">What this agent could see</Heading>
                  <Text size="small" color="color.text.subtle">
                    {`${seen.objects.length} items · ${seen.tokensIn} in / ${seen.tokensOut} out`}
                  </Text>
                </Inline>
                <Button appearance="subtle" spacing="compact" onClick={onClearSeen}>
                  Hide
                </Button>
              </Inline>
              {seen.objects.length === 0 ? (
                <Text size="small" color="color.text.subtle">
                  No evidence objects recorded for this turn.
                </Text>
              ) : (
                <List type="unordered">
                  {seen.objects.map((item, index) => (
                    <ListItem key={`${seen.turnId}:${index}`}>
                      <Inline space="space.075" alignBlock="center" shouldWrap>
                        <Lozenge appearance={evidenceKindAppearance(item.kind)}>
                          {item.kind.replace('_', ' ')}
                        </Lozenge>
                        <Text size="small">{seenObjectLine(item)}</Text>
                        {item.object.kind === 'object' ? (
                          <Text size="small">
                            <Link href={item.object.url} openNewTab>
                              Open
                            </Link>
                          </Text>
                        ) : null}
                      </Inline>
                    </ListItem>
                  ))}
                </List>
              )}
            </Stack>
          </Box>
        ) : null}
      </Stack>
    </Box>
  );
};
