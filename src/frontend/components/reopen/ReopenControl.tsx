import React, { useState } from 'react';
import { Button, Inline, Label, LoadingButton, Stack, Text, TextArea } from '@forge/react';
import type { DecisionView } from '../../../domain';
import { readInputValue } from '../decision/format';
import { canSubmitReopen } from './format';

/** Props for `ReopenControl`. */
export interface ReopenControlProps {
  readonly decision: DecisionView;
  readonly busy: boolean;
  readonly onReopen: (decisionId: string, reason: string) => void;
}

/** Non-decider "I disagree" button and required-reason form for reopening a closed decision. */
export const ReopenControl = ({ decision, busy, onReopen }: ReopenControlProps) => {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');

  if (!decision.canReopen) return null;

  const inputId = `reopen-reason-${decision.id}`;

  if (!open) {
    return (
      <Inline>
        <Button
          appearance="subtle"
          spacing="compact"
          isDisabled={busy}
          onClick={() => {
            setOpen(true);
            setReason('');
          }}
        >
          I disagree
        </Button>
      </Inline>
    );
  }

  return (
    <Stack space="space.075">
      <Label labelFor={inputId}>Reason for reopening</Label>
      <Text size="small" color="color.text.subtle">
        Reopening returns this decision to its owner and updates the same Confluence page as a new
        version once re-decided.
      </Text>
      <TextArea
        id={inputId}
        name={inputId}
        minimumRows={2}
        placeholder="Explain what should be reconsidered"
        value={reason}
        isDisabled={busy}
        onChange={(event) => setReason(readInputValue(event))}
      />
      <Inline space="space.075" alignBlock="center">
        <LoadingButton
          appearance="warning"
          spacing="compact"
          isLoading={busy}
          isDisabled={busy || !canSubmitReopen(reason)}
          onClick={() => {
            const trimmed = reason.trim();
            if (trimmed === '') return;
            onReopen(decision.id, trimmed);
            setOpen(false);
            setReason('');
          }}
        >
          Reopen decision
        </LoadingButton>
        <Button
          appearance="subtle"
          spacing="compact"
          isDisabled={busy}
          onClick={() => {
            setOpen(false);
            setReason('');
          }}
        >
          Cancel
        </Button>
      </Inline>
    </Stack>
  );
};
