import React from 'react';
import {
  Box,
  Heading,
  Inline,
  Link,
  List,
  ListItem,
  Lozenge,
  SectionMessage,
  Stack,
  Text,
  xcss,
} from '@forge/react';
import type {
  ClosedView,
  EscalatedView,
  ObjectRefView,
  RecordingView,
  ReviewingView,
} from '../../../domain';
import { decisionsSummaryLine, formatUtcTime, holdAppearance, severityAppearance } from './format';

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
}

/** Renders the echo warning banner, revealed positions, cross-review gaps, and post-review summaries. */
export const RevealedSummary = ({ view }: RevealedSummaryProps) => (
  <Stack space="space.150">
    {view.echo.detected ? (
      <SectionMessage appearance="warning" title="Echo warning: agents converged early">
        <Text>
          Both sealed positions took the same stance with high citation overlap. Cross-review ran in
          devil&apos;s-advocate mode using evidence outside the shared overlap.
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
              return (
                <ListItem key={gap.id}>
                  {gap.visibility === 'visible' ? (
                    <Stack space="space.050">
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
      <Box xcss={cardStyles}>
        <Stack space="space.100">
          <Inline spread="space-between" alignBlock="center">
            <Heading size="xsmall">Decisions</Heading>
            <Text size="small" color="color.text.subtle">
              {decisionsSummaryLine(view.decisions)}
            </Text>
          </Inline>
          {view.decisions.map((decision) => (
            <Inline key={decision.id} spread="space-between" alignBlock="center" shouldWrap>
              <Text>{decision.title}</Text>
              <Inline space="space.075" alignBlock="center">
                <Text size="small" color="color.text.subtle">
                  {`Owner: ${decision.owner.displayName}`}
                </Text>
                <Lozenge appearance={decision.status === 'decided' ? 'success' : 'warning'}>
                  {decision.status}
                </Lozenge>
              </Inline>
            </Inline>
          ))}
          {(view.phase === 'recording' || view.phase === 'closed') &&
          view.page.status === 'published' ? (
            <Text size="small">
              <Link href={view.page.url} openNewTab>
                {`Open Confluence decision page (v${view.page.version})`}
              </Link>
            </Text>
          ) : null}
          {view.phase === 'closed' && view.page.status === 'skipped' ? (
            <Text size="small" color="color.text.subtle">
              Confluence decision page skipped because Confluence is not connected.
            </Text>
          ) : null}
        </Stack>
      </Box>
    ) : null}
  </Stack>
);
