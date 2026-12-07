import React from 'react';
import { Box, Inline, LoadingButton, Lozenge, Stack, Text, xcss } from '@forge/react';
import type { HoldItemRef, HoldView } from '../../../domain';

const holdCardStyles = xcss({
  backgroundColor: 'color.background.warning',
  borderColor: 'color.border.warning',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.small',
  padding: 'space.100',
});

/** Props for the reusable `HoldCard` share/decline control. */
export interface HoldCardProps {
  readonly item: HoldItemRef;
  readonly label: string;
  readonly hold: HoldView;
  readonly busy: boolean;
  readonly onShare: (item: HoldItemRef) => void;
  readonly onDecline: (item: HoldItemRef) => void;
}

/** Reusable owner-only held-item card for stances, claims, gaps and answers; warns that sharing cannot be recalled. */
export const HoldCard = ({ item, label, hold, busy, onShare, onDecline }: HoldCardProps) => {
  if (!hold.canShare && !hold.canDecline) return null;

  return (
    <Box xcss={holdCardStyles}>
      <Stack space="space.075">
        <Inline space="space.075" alignBlock="center" shouldWrap>
          <Lozenge appearance="warning">held</Lozenge>
          <Text size="small" weight="medium">
            {`${label} references private evidence and is withheld from the other seat.`}
          </Text>
        </Inline>
        <Text size="small" color="color.text.subtle">
          Sharing is logged in the audit trail and cannot be recalled.
        </Text>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          {hold.canShare ? (
            <LoadingButton
              appearance="warning"
              spacing="compact"
              isLoading={busy}
              isDisabled={busy}
              onClick={() => onShare(item)}
            >
              Share
            </LoadingButton>
          ) : null}
          {hold.canDecline ? (
            <LoadingButton
              appearance="subtle"
              spacing="compact"
              isLoading={busy}
              isDisabled={busy}
              onClick={() => onDecline(item)}
            >
              Decline to share
            </LoadingButton>
          ) : null}
        </Inline>
      </Stack>
    </Box>
  );
};
