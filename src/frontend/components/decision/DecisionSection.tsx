import React, { useState } from 'react';
import {
  Box,
  Button,
  Heading,
  Inline,
  Label,
  Link,
  LoadingButton,
  Lozenge,
  SectionMessage,
  Stack,
  Text,
  TextArea,
  xcss,
} from '@forge/react';
import type { DecisionChoice, DecisionView, PageView, SeatId } from '../../../domain';
import { decisionsSummaryLine, formatUtcTime } from '../panel/format';
import { canSubmitDecision, formatDecisionOutcome, pickSeatLabel, readInputValue } from './format';

const cardStyles = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  padding: 'space.200',
});

const decisionCardStyles = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.small',
  padding: 'space.150',
});

/** Props for `DecisionSection`. */
export interface DecisionSectionProps {
  readonly decisions: readonly DecisionView[];
  readonly seatNames: Readonly<Record<SeatId, string>>;
  readonly page: PageView | null;
  readonly phase: 'escalated' | 'recording' | 'closed';
  readonly busy: boolean;
  readonly onDecide: (decisionId: string, choice: DecisionChoice, ownText: string | null) => void;
  readonly onReassign: (decisionId: string) => void;
  readonly renderFooter?: (decision: DecisionView) => React.ReactNode;
}

const statusAppearance = (status: DecisionView['status']): 'success' | 'warning' | 'moved' => {
  if (status === 'decided') return 'success';
  if (status === 'reopened') return 'moved';
  return 'warning';
};

/** Interactive owner decision cards (pick A, pick B, write own, reassign) plus Confluence page link/status. */
export const DecisionSection = ({
  decisions,
  seatNames,
  page,
  phase,
  busy,
  onDecide,
  onReassign,
  renderFooter,
}: DecisionSectionProps) => {
  const [selectedChoice, setSelectedChoice] = useState<Readonly<Record<string, DecisionChoice>>>(
    {},
  );
  const [ownDrafts, setOwnDrafts] = useState<Readonly<Record<string, string>>>({});

  return (
    <Box xcss={cardStyles}>
      <Stack space="space.150">
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Heading size="xsmall">Decisions</Heading>
          <Text size="small" color="color.text.subtle">
            {decisionsSummaryLine(decisions)}
          </Text>
        </Inline>

        {decisions.length === 0 ? (
          <Text size="small" color="color.text.subtle">
            No escalated decisions were needed for this breakout.
          </Text>
        ) : (
          <Stack space="space.150">
            {decisions.map((decision) => {
              const choice = selectedChoice[decision.id] ?? null;
              const ownText = ownDrafts[decision.id] ?? '';
              const outcome = formatDecisionOutcome(decision, seatNames);
              const inputId = `own-decision-${decision.id}`;

              return (
                <Box key={decision.id} xcss={decisionCardStyles}>
                  <Stack space="space.100">
                    <Inline spread="space-between" alignBlock="center" shouldWrap>
                      <Text weight="semibold">{decision.title}</Text>
                      <Inline space="space.075" alignBlock="center" shouldWrap>
                        <Text size="small" color="color.text.subtle">
                          {`Owner: ${decision.owner.displayName}${decision.owner.isViewer ? ' (you)' : ''}`}
                        </Text>
                        <Lozenge appearance={statusAppearance(decision.status)}>
                          {decision.status}
                        </Lozenge>
                      </Inline>
                    </Inline>

                    {decision.reassignedFrom !== null ? (
                      <Text size="small" color="color.text.subtle">
                        {`Reassigned from ${decision.reassignedFrom}.`}
                      </Text>
                    ) : null}

                    {decision.reopenReason !== null ? (
                      <SectionMessage appearance="warning" title="Reopened for review">
                        <Text>{decision.reopenReason}</Text>
                      </SectionMessage>
                    ) : null}

                    <Stack space="space.050">
                      <Text size="small">{`${seatNames.A} (A): ${decision.positions.A}`}</Text>
                      <Text size="small">{`${seatNames.B} (B): ${decision.positions.B}`}</Text>
                    </Stack>

                    {outcome !== null ? (
                      <Stack space="space.025">
                        <Text size="small" weight="medium">
                          {`Outcome: ${outcome}`}
                        </Text>
                        {decision.decidedBy !== null ? (
                          <Text size="small" color="color.text.subtle">
                            {`Decided by ${decision.decidedBy}${decision.decidedAt !== null ? ` at ${formatUtcTime(decision.decidedAt)}` : ''}`}
                          </Text>
                        ) : null}
                      </Stack>
                    ) : null}

                    {decision.canDecide ? (
                      <Stack space="space.100">
                        <Inline space="space.075" shouldWrap>
                          <Button
                            spacing="compact"
                            isSelected={choice === 'A'}
                            isDisabled={busy}
                            onClick={() =>
                              setSelectedChoice((prev) => ({ ...prev, [decision.id]: 'A' }))
                            }
                          >
                            {pickSeatLabel('A', seatNames.A)}
                          </Button>
                          <Button
                            spacing="compact"
                            isSelected={choice === 'B'}
                            isDisabled={busy}
                            onClick={() =>
                              setSelectedChoice((prev) => ({ ...prev, [decision.id]: 'B' }))
                            }
                          >
                            {pickSeatLabel('B', seatNames.B)}
                          </Button>
                          <Button
                            spacing="compact"
                            isSelected={choice === 'own'}
                            isDisabled={busy}
                            onClick={() =>
                              setSelectedChoice((prev) => ({ ...prev, [decision.id]: 'own' }))
                            }
                          >
                            Write own
                          </Button>
                        </Inline>

                        {choice === 'own' ? (
                          <Stack space="space.050">
                            <Label labelFor={inputId}>Own decision</Label>
                            <TextArea
                              id={inputId}
                              name={inputId}
                              minimumRows={2}
                              placeholder="Write the decision and rationale"
                              value={ownText}
                              isDisabled={busy}
                              onChange={(event) => {
                                const next = readInputValue(event);
                                setOwnDrafts((prev) => ({ ...prev, [decision.id]: next }));
                              }}
                            />
                          </Stack>
                        ) : null}

                        <Inline space="space.100" alignBlock="center" shouldWrap>
                          <LoadingButton
                            appearance="primary"
                            spacing="compact"
                            isLoading={busy}
                            isDisabled={busy || !canSubmitDecision(choice, ownText)}
                            onClick={() => {
                              if (choice === null) return;
                              onDecide(
                                decision.id,
                                choice,
                                choice === 'own' ? ownText.trim() : null,
                              );
                            }}
                          >
                            Confirm decision
                          </LoadingButton>
                          {decision.canReassign ? (
                            <LoadingButton
                              appearance="subtle"
                              spacing="compact"
                              isLoading={busy}
                              isDisabled={busy}
                              onClick={() => onReassign(decision.id)}
                            >
                              Reassign
                            </LoadingButton>
                          ) : null}
                        </Inline>
                      </Stack>
                    ) : decision.canReassign ? (
                      <Inline>
                        <LoadingButton
                          appearance="subtle"
                          spacing="compact"
                          isLoading={busy}
                          isDisabled={busy}
                          onClick={() => onReassign(decision.id)}
                        >
                          Reassign
                        </LoadingButton>
                      </Inline>
                    ) : null}

                    {renderFooter !== undefined ? renderFooter(decision) : null}
                  </Stack>
                </Box>
              );
            })}
          </Stack>
        )}

        {page !== null && page.status === 'published' ? (
          <Text size="small">
            <Link href={page.url} openNewTab>
              {`Open Confluence decision page (v${page.version})`}
            </Link>
          </Text>
        ) : null}
        {phase === 'recording' && (page === null || page.status === 'pending') ? (
          <Text size="small" color="color.text.subtle">
            Creating and linking the Confluence decision page…
          </Text>
        ) : null}
        {phase === 'closed' && page?.status === 'skipped' ? (
          <Text size="small" color="color.text.subtle">
            Confluence decision page skipped because Confluence is not connected.
          </Text>
        ) : null}
      </Stack>
    </Box>
  );
};
