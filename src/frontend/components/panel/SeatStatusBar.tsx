import React from 'react';
import { Box, Button, ButtonGroup, Inline, Lozenge, Stack, Text, xcss } from '@forge/react';
import type { CollabBase, SeatId } from '../../../domain';
import { cardStatusLine, mcpSeatStatusLine } from './format';

const seatRowStyles = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  padding: 'space.150',
});

/** Props for `SeatStatusBar`. */
export interface SeatStatusBarProps {
  readonly view: CollabBase;
  readonly actAs: SeatId | null;
  readonly sealed?: Readonly<Record<SeatId, boolean>>;
  readonly busy: boolean;
  readonly onSwitchSeat: (seat: SeatId) => void;
}

/** Shows both seats, their agent-card statuses, external MCP status, and the demo persona switcher (never shown on real breakouts). */
export const SeatStatusBar = ({ view, actAs, sealed, busy, onSwitchSeat }: SeatStatusBarProps) => {
  const activeSeat = view.kind === 'demo' ? (actAs ?? view.viewer.actingAs) : view.viewer.actingAs;

  return (
    <Box xcss={seatRowStyles}>
      <Stack space="space.100">
        {(['A', 'B'] as const).map((seatId) => {
          const seat = view.seats[seatId];
          const isCurrent = activeSeat === seatId;
          const mcpLine = mcpSeatStatusLine(seat, sealed === undefined ? null : sealed[seatId]);
          return (
            <Inline key={seatId} spread="space-between" alignBlock="center" shouldWrap>
              <Stack space="space.025">
                <Inline space="space.075" alignBlock="center" shouldWrap>
                  <Lozenge appearance={isCurrent ? 'inprogress' : 'default'}>
                    {`Seat ${seatId}`}
                  </Lozenge>
                  <Text weight="semibold">{seat.displayName}</Text>
                  {seat.domain !== null ? (
                    <Lozenge appearance="neutral">{seat.domain}</Lozenge>
                  ) : null}
                  {seat.kind === 'mcp' ? (
                    <Lozenge appearance="discovery">external MCP</Lozenge>
                  ) : null}
                  {view.kind === 'real' && seat.actable ? (
                    <Lozenge appearance="success">your seat</Lozenge>
                  ) : null}
                </Inline>
                <Text size="small" color="color.text.subtle">
                  {cardStatusLine(seat.displayName, seat.cardStatus)}
                </Text>
                {mcpLine !== null ? (
                  <Text size="small" color="color.text.subtle">
                    {mcpLine}
                  </Text>
                ) : null}
              </Stack>
            </Inline>
          );
        })}

        {view.kind === 'demo' ? (
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Text size="small" color="color.text.subtle">
              Viewing as:
            </Text>
            <ButtonGroup label="Act as">
              <Button
                isSelected={activeSeat === 'A'}
                isDisabled={busy || !view.seats.A.actable}
                onClick={() => onSwitchSeat('A')}
              >
                Act as seat A
              </Button>
              <Button
                isSelected={activeSeat === 'B'}
                isDisabled={busy || !view.seats.B.actable}
                onClick={() => onSwitchSeat('B')}
              >
                Act as seat B
              </Button>
            </ButtonGroup>
          </Inline>
        ) : activeSeat === null ? (
          <Text size="small" color="color.text.subtle">
            Viewing as decision owner (no seat held).
          </Text>
        ) : null}
      </Stack>
    </Box>
  );
};
