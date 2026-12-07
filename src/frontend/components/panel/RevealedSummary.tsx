import React, { useState } from 'react';
import {
  Box,
  Button,
  Heading,
  Inline,
  Label,
  Link,
  List,
  ListItem,
  LoadingButton,
  Lozenge,
  SectionMessage,
  Stack,
  Text,
  Textfield,
  xcss,
} from '@forge/react';
import type {
  ClosedView,
  DecisionChoice,
  DecisionView,
  EscalatedView,
  GapView,
  HoldItemRef,
  ObjectRefView,
  RecordingView,
  ReviewingView,
} from '../../../domain';
import { DecisionSection } from '../decision/DecisionSection';
import { readInputValue } from '../decision/format';
import { HoldCard } from '../decision/HoldCard';
import { formatUtcTime, holdAppearance, severityAppearance } from './format';

const cardStyles = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  padding: 'space.200',
});

const subCardStyles = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.small',
  padding: 'space.150',
});

type AnyRevealedView = ReviewingView | EscalatedView | RecordingView | ClosedView;

const CitationsInline = ({ citations }: { readonly citations: readonly ObjectRefView[] }) => {
  if (citations.length === 0) return null;
  return (
    <Inline space="space.075" alignBlock="center" shouldWrap>
      <Text size="small" color="color.text.subtle">
        Sources:
      </Text>
      {citations.map((citation, index) =>
        citation.kind === 'object' ? (
          <Text key={citation.objectId} size="small">
            <Link href={citation.url} openNewTab>
              {citation.title}
            </Link>
          </Text>
        ) : (
          <Lozenge key={`private:${index}`} appearance="neutral">
            private object
          </Lozenge>
        ),
      )}
    </Inline>
  );
};

/** Props for `RevealedSummary`. */
export interface RevealedSummaryProps {
  readonly view: AnyRevealedView;
  readonly busy: boolean;
  readonly onShareHold: (item: HoldItemRef) => void;
  readonly onDeclineHold: (item: HoldItemRef) => void;
  readonly onDismissGap: (gapId: string, reason: string) => void;
  readonly onDecide: (decisionId: string, choice: DecisionChoice, ownText: string | null) => void;
  readonly onReassign: (decisionId: string) => void;
  readonly renderGapExtra?: (gap: GapView) => React.ReactNode;
  readonly renderDecisionFooter?: (decision: DecisionView) => React.ReactNode;
}

/** Renders the echo warning banner, revealed positions with hold controls, cross-review gaps, and decisions. */
export const RevealedSummary = ({
  view,
  busy,
  onShareHold,
  onDeclineHold,
  onDismissGap,
  onDecide,
  onReassign,
  renderGapExtra,
  renderDecisionFooter,
}: RevealedSummaryProps) => {
  const [dismissingGapId, setDismissingGapId] = useState<string | null>(null);
  const [dismissReason, setDismissReason] = useState('');
  const seatNames = { A: view.seats.A.displayName, B: view.seats.B.displayName } as const;

  return (
    <Stack space="space.150">
      {view.echo.detected ? (
        <SectionMessage appearance="warning" title="Echo warning: agents converged early">
          <Text>
            Both sealed positions took the same stance with high citation overlap. Cross-review ran
            in devil&apos;s-advocate mode using evidence outside the shared overlap.
          </Text>
        </SectionMessage>
      ) : null}

      <Box xcss={cardStyles}>
        <Stack space="space.150">
          <Inline spread="space-between" alignBlock="center" shouldWrap>
            <Heading size="xsmall">Claims</Heading>
            <Text size="small" color="color.text.subtle">
              {`Revealed ${formatUtcTime(view.revealedAt)}`}
            </Text>
          </Inline>

          {(['A', 'B'] as const).map((seatId) => {
            const position = view.positions[seatId];
            const seatName = view.seats[seatId].displayName;
            return (
              <Box key={seatId} xcss={subCardStyles}>
                <Stack space="space.100">
                  <Inline spread="space-between" alignBlock="center" shouldWrap>
                    <Inline space="space.075" alignBlock="center">
                      <Lozenge appearance="default">{`Seat ${seatId}`}</Lozenge>
                      <Text weight="semibold">{seatName}</Text>
                    </Inline>
                    <Text size="small" color="color.text.subtle">
                      {`Sealed ${formatUtcTime(position.sealedAt)}`}
                    </Text>
                  </Inline>

                  <Stack space="space.050">
                    <Inline space="space.075" alignBlock="center" shouldWrap>
                      <Text weight="medium">Stance:</Text>
                      {position.stance.visibility === 'visible' ? (
                        <Text>{position.stance.text}</Text>
                      ) : (
                        <Lozenge appearance="warning">withheld</Lozenge>
                      )}
                      {position.stance.hold !== null ? (
                        <Lozenge appearance={holdAppearance(position.stance.hold.status)}>
                          {position.stance.hold.status}
                        </Lozenge>
                      ) : null}
                    </Inline>
                    {position.stance.hold !== null ? (
                      <HoldCard
                        item={{ itemKind: 'claim', itemId: position.stance.id }}
                        label={`${seatName}'s stance`}
                        hold={position.stance.hold}
                        busy={busy}
                        onShare={onShareHold}
                        onDecline={onDeclineHold}
                      />
                    ) : null}
                  </Stack>

                  <List type="unordered">
                    {position.claims.map((claim) => (
                      <ListItem key={claim.id}>
                        {claim.visibility === 'visible' ? (
                          <Stack space="space.050">
                            <Inline space="space.075" alignBlock="center" shouldWrap>
                              <Text>{claim.text}</Text>
                              {claim.hold !== null ? (
                                <Lozenge appearance={holdAppearance(claim.hold.status)}>
                                  {claim.hold.status}
                                </Lozenge>
                              ) : null}
                            </Inline>
                            <CitationsInline citations={claim.citations} />
                            {claim.hold !== null ? (
                              <HoldCard
                                item={{ itemKind: 'claim', itemId: claim.id }}
                                label={`Claim ${claim.id}`}
                                hold={claim.hold}
                                busy={busy}
                                onShare={onShareHold}
                                onDecline={onDeclineHold}
                              />
                            ) : null}
                          </Stack>
                        ) : (
                          <Inline space="space.075" alignBlock="center">
                            <Lozenge appearance="warning">withheld</Lozenge>
                            <Text size="small" color="color.text.subtle">
                              Claim withheld pending owner review.
                            </Text>
                          </Inline>
                        )}
                      </ListItem>
                    ))}
                  </List>
                </Stack>
              </Box>
            );
          })}
        </Stack>
      </Box>

      <Box xcss={cardStyles}>
        <Stack space="space.150">
          <Inline spread="space-between" alignBlock="center">
            <Heading size="xsmall">Gaps</Heading>
            <Text size="small" color="color.text.subtle">
              {`${view.gaps.length} raised`}
            </Text>
          </Inline>

          {view.gaps.length === 0 ? (
            <Text size="small" color="color.text.subtle">
              {view.phase === 'reviewing'
                ? 'Cross-review is running; cited gaps appear here as each review finishes.'
                : 'No gaps raised.'}
            </Text>
          ) : (
            <List type="unordered">
              {view.gaps.map((gap) => {
                const raiserName = view.seats[gap.raisedBy].displayName;
                const isDismissing = dismissingGapId === gap.id;
                const dismissInputId = `dismiss-gap-${gap.id}`;
                return (
                  <ListItem key={gap.id}>
                    {gap.visibility === 'visible' ? (
                      <Stack space="space.075">
                        <Inline space="space.075" alignBlock="center" shouldWrap>
                          <Lozenge appearance="discovery">{`caught by ${raiserName}`}</Lozenge>
                          <Lozenge appearance={severityAppearance(gap.severity)}>
                            {gap.severity}
                          </Lozenge>
                          {gap.needsJudgement ? (
                            <Lozenge appearance="warning">needs judgement</Lozenge>
                          ) : null}
                          {gap.status === 'dismissed' ? (
                            <Lozenge appearance="neutral">dismissed</Lozenge>
                          ) : null}
                          {gap.hold !== null ? (
                            <Lozenge appearance={holdAppearance(gap.hold.status)}>
                              {gap.hold.status}
                            </Lozenge>
                          ) : null}
                        </Inline>
                        <Text>{gap.text}</Text>
                        {gap.dismissedReason !== null ? (
                          <Text size="small" color="color.text.subtle">
                            {`Dismissed reason: ${gap.dismissedReason}`}
                          </Text>
                        ) : null}
                        <CitationsInline citations={gap.citations} />
                        {gap.hold !== null ? (
                          <HoldCard
                            item={{ itemKind: 'gap', itemId: gap.id }}
                            label="This gap"
                            hold={gap.hold}
                            busy={busy}
                            onShare={onShareHold}
                            onDecline={onDeclineHold}
                          />
                        ) : null}
                        {gap.canDismiss && !isDismissing ? (
                          <Inline>
                            <Button
                              appearance="subtle"
                              spacing="compact"
                              isDisabled={busy}
                              onClick={() => {
                                setDismissingGapId(gap.id);
                                setDismissReason('');
                              }}
                            >
                              Dismiss gap
                            </Button>
                          </Inline>
                        ) : null}
                        {gap.canDismiss && isDismissing ? (
                          <Stack space="space.075">
                            <Label labelFor={dismissInputId}>Dismissal reason</Label>
                            <Textfield
                              id={dismissInputId}
                              name={dismissInputId}
                              placeholder="Why does this gap not block the decision?"
                              value={dismissReason}
                              isDisabled={busy}
                              onChange={(event) => setDismissReason(readInputValue(event))}
                            />
                            <Inline space="space.075">
                              <LoadingButton
                                appearance="warning"
                                spacing="compact"
                                isLoading={busy}
                                isDisabled={busy || dismissReason.trim() === ''}
                                onClick={() => {
                                  const reason = dismissReason.trim();
                                  if (reason === '') return;
                                  onDismissGap(gap.id, reason);
                                  setDismissingGapId(null);
                                  setDismissReason('');
                                }}
                              >
                                Confirm dismissal
                              </LoadingButton>
                              <Button
                                appearance="subtle"
                                spacing="compact"
                                isDisabled={busy}
                                onClick={() => {
                                  setDismissingGapId(null);
                                  setDismissReason('');
                                }}
                              >
                                Cancel
                              </Button>
                            </Inline>
                          </Stack>
                        ) : null}
                        {renderGapExtra !== undefined ? renderGapExtra(gap) : null}
                      </Stack>
                    ) : (
                      <Inline space="space.075" alignBlock="center">
                        <Lozenge appearance="warning">withheld</Lozenge>
                        <Text size="small" color="color.text.subtle">
                          {`Gap from ${raiserName} is withheld.`}
                        </Text>
                      </Inline>
                    )}
                  </ListItem>
                );
              })}
            </List>
          )}
        </Stack>
      </Box>

      {view.phase === 'escalated' || view.phase === 'recording' || view.phase === 'closed' ? (
        <DecisionSection
          decisions={view.decisions}
          seatNames={seatNames}
          page={view.phase === 'escalated' ? null : view.page}
          phase={view.phase}
          busy={busy}
          onDecide={onDecide}
          onReassign={onReassign}
          renderFooter={renderDecisionFooter}
        />
      ) : null}
    </Stack>
  );
};
