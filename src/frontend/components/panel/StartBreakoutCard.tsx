import React, { useState } from 'react';
import {
  Box,
  Button,
  Heading,
  Inline,
  LoadingButton,
  SectionMessage,
  Stack,
  Text,
  UserPicker,
  xcss,
} from '@forge/react';
import type { UserPickerValue } from '@forge/react';
import type { BudgetView, OtherSeat, PersonaId } from '../../../domain';
import { formatUtcTime } from './format';

const cardStyles = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  padding: 'space.200',
});

const defaultPersonas: readonly { readonly persona: PersonaId; readonly displayName: string }[] = [
  { persona: 'alex', displayName: 'Alex' },
  { persona: 'sam', displayName: 'Sam' },
];

/** Props for `StartBreakoutCard`. */
export interface StartBreakoutCardProps {
  readonly isOpen: boolean;
  readonly allowed: boolean;
  readonly budget: BudgetView;
  readonly busy: boolean;
  readonly personas?: readonly { readonly persona: PersonaId; readonly displayName: string }[];
  readonly onStart: (other: OtherSeat) => void;
  readonly onClose: () => void;
}

/** Inline seat picker to start a demo breakout (Alex/Sam) or invite a real Jira teammate. */
export const StartBreakoutCard = ({
  isOpen,
  allowed,
  budget,
  busy,
  personas = defaultPersonas,
  onStart,
  onClose,
}: StartBreakoutCardProps) => {
  const [pickingTeammate, setPickingTeammate] = useState(false);
  const [teammate, setTeammate] = useState<UserPickerValue | null>(null);
  const [pickerReset, setPickerReset] = useState<null | undefined>(undefined);

  if (!isOpen) return null;

  const handleUserChange = (value: UserPickerValue) => {
    setPickerReset(undefined);
    const id = typeof value?.id === 'string' ? value.id.trim() : '';
    setTeammate(id === '' ? null : value);
  };

  const resetAndClose = () => {
    setPickingTeammate(false);
    setTeammate(null);
    setPickerReset(null);
    onClose();
  };

  return (
    <Box xcss={cardStyles}>
      <Stack space="space.150">
        <Inline spread="space-between" alignBlock="center">
          <Heading size="xsmall">Choose the other seat</Heading>
          <Button appearance="subtle" isDisabled={busy} onClick={resetAndClose}>
            Cancel
          </Button>
        </Inline>

        {!allowed ? (
          <SectionMessage appearance="warning" title="Daily breakout limit reached">
            <Text>
              {`This site has used all ${budget.startsPerDay} starts for today. Next reset: ${formatUtcTime(budget.resetsAt)}.`}
            </Text>
          </SectionMessage>
        ) : (
          <Stack space="space.150">
            <Text size="small" color="color.text.subtle">
              Pick a demo persona on a seeded work item, or invite a teammate on any real work item.
            </Text>
            <Inline space="space.100" shouldWrap>
              {personas.map((item) => (
                <LoadingButton
                  key={item.persona}
                  appearance={item.persona === 'sam' ? 'primary' : 'default'}
                  isLoading={busy}
                  isDisabled={busy}
                  onClick={() => onStart({ kind: 'persona', persona: item.persona })}
                >
                  {`With ${item.displayName}`}
                </LoadingButton>
              ))}
              <Button
                isSelected={pickingTeammate}
                isDisabled={busy}
                onClick={() => setPickingTeammate((current) => !current)}
              >
                With a teammate
              </Button>
            </Inline>

            {pickingTeammate ? (
              <Stack space="space.100">
                <UserPicker
                  label="Teammate"
                  name="teammate"
                  placeholder="Search Jira users"
                  value={pickerReset}
                  onChange={handleUserChange}
                />
                <Inline space="space.100" alignBlock="center">
                  <LoadingButton
                    appearance="primary"
                    isLoading={busy}
                    isDisabled={busy || teammate === null}
                    onClick={() => {
                      if (teammate === null) return;
                      onStart({ kind: 'account', accountId: teammate.id });
                    }}
                  >
                    Invite
                  </LoadingButton>
                  {teammate !== null ? (
                    <Text size="small" color="color.text.subtle">
                      {`Selected: ${teammate.name}`}
                    </Text>
                  ) : null}
                </Inline>
              </Stack>
            ) : null}
          </Stack>
        )}
      </Stack>
    </Box>
  );
};
