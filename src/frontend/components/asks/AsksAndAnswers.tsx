import React from 'react';
import {
  Box,
  Heading,
  Inline,
  Link,
  List,
  ListItem,
  Lozenge,
  Stack,
  Text,
  xcss,
} from '@forge/react';
import type {
  AskView,
  DecisionView,
  GapView,
  HoldItemRef,
  ObjectRefView,
  SeatId,
} from '../../../domain';
import { HoldCard } from '../decision/HoldCard';
import { holdAppearance } from '../panel/format';
import { answersForDecision, answersForGap, askStatusAppearance, plainText } from './format';
import type { AttachedAskAnswer } from './format';

const cardStyles = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  padding: 'space.200',
});

const answerBoxStyles = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.small',
  padding: 'space.100',
});

const AnswerCitations = ({ citations }: { readonly citations: readonly ObjectRefView[] }) => {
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

const AttachedAnswersBlock = ({
  items,
  seatNames,
  heading,
  busy,
  onShare,
  onDecline,
}: {
  readonly items: readonly AttachedAskAnswer[];
  readonly seatNames: Readonly<Record<SeatId, string>>;
  readonly heading: string;
  readonly busy: boolean;
  readonly onShare: (item: HoldItemRef) => void;
  readonly onDecline: (item: HoldItemRef) => void;
}) => {
  if (items.length === 0) return null;
  return (
    <Box xcss={answerBoxStyles}>
      <Stack space="space.075">
        <Text size="small" weight="semibold">
          {heading}
        </Text>
        {items.map(({ ask, answer }) => {
          const responder = ask === null ? 'Agent' : seatNames[ask.toSeat];
          const asker = ask === null ? 'Peer' : seatNames[ask.fromSeat];
          return (
            <Stack key={answer.askId} space="space.050">
              {ask !== null ? (
                <Inline space="space.075" alignBlock="center" shouldWrap>
                  <Text size="small" color="color.text.subtle">
                    {`Q (${asker} → ${responder}):`}
                  </Text>
                  {ask.question.visibility === 'visible' ? (
                    <Text size="small">{ask.question.text}</Text>
                  ) : (
                    <Lozenge appearance="warning">withheld</Lozenge>
                  )}
                </Inline>
              ) : null}

              {answer.visibility === 'visible' ? (
                <Stack space="space.050">
                  <Inline space="space.075" alignBlock="center" shouldWrap>
                    <Text size="small" weight="medium">
                      {`A (${responder}):`}
                    </Text>
                    <Text size="small">{plainText(answer.text)}</Text>
                    {answer.hold !== null ? (
                      <Lozenge appearance={holdAppearance(answer.hold.status)}>
                        {answer.hold.status}
                      </Lozenge>
                    ) : null}
                  </Inline>
                  <AnswerCitations citations={answer.citations} />
                  {answer.hold !== null ? (
                    <HoldCard
                      item={{ itemKind: 'answer', itemId: answer.askId }}
                      label={`${responder}'s answer`}
                      hold={answer.hold}
                      busy={busy}
                      onShare={onShare}
                      onDecline={onDecline}
                    />
                  ) : null}
                </Stack>
              ) : (
                <Inline space="space.075" alignBlock="center" shouldWrap>
                  <Lozenge appearance="warning">withheld</Lozenge>
                  <Text size="small" color="color.text.subtle">
                    {`${responder}'s answer cites private evidence and is withheld until shared.`}
                  </Text>
                </Inline>
              )}
            </Stack>
          );
        })}
      </Stack>
    </Box>
  );
};

/** Renders answers attached to a single gap card, including owner-only share/decline controls. */
export const GapAnswersList = ({
  gap,
  asks,
  seatNames,
  busy,
  onShare,
  onDecline,
}: {
  readonly gap: GapView;
  readonly asks: readonly AskView[];
  readonly seatNames: Readonly<Record<SeatId, string>>;
  readonly busy: boolean;
  readonly onShare: (item: HoldItemRef) => void;
  readonly onDecline: (item: HoldItemRef) => void;
}) => (
  <AttachedAnswersBlock
    items={answersForGap(gap, asks)}
    seatNames={seatNames}
    heading="Attached answers"
    busy={busy}
    onShare={onShare}
    onDecline={onDecline}
  />
);

/** Renders answers attached to a decision card via its `gapIds`. */
export const DecisionAnswersList = ({
  decision,
  gaps,
  asks,
  seatNames,
  busy,
  onShare,
  onDecline,
}: {
  readonly decision: DecisionView;
  readonly gaps: readonly GapView[];
  readonly asks: readonly AskView[];
  readonly seatNames: Readonly<Record<SeatId, string>>;
  readonly busy: boolean;
  readonly onShare: (item: HoldItemRef) => void;
  readonly onDecline: (item: HoldItemRef) => void;
}) => (
  <AttachedAnswersBlock
    items={answersForDecision(decision, gaps, asks)}
    seatNames={seatNames}
    heading="Follow-up answers on linked gaps"
    busy={busy}
    onShare={onShare}
    onDecline={onDecline}
  />
);

/** Lists every post-reveal peer ask (at most 2 per side), showing withheld asks strictly as withheld. */
export const AsksSection = ({
  asks,
  seatNames,
}: {
  readonly asks: readonly AskView[];
  readonly seatNames: Readonly<Record<SeatId, string>>;
}) => {
  if (asks.length === 0) return null;

  return (
    <Box xcss={cardStyles}>
      <Stack space="space.150">
        <Inline spread="space-between" alignBlock="center">
          <Heading size="xsmall">Peer asks</Heading>
          <Text size="small" color="color.text.subtle">
            {`${asks.length} asked (max 2 per side)`}
          </Text>
        </Inline>
        <List type="unordered">
          {asks.map((ask) => (
            <ListItem key={ask.id}>
              <Inline space="space.075" alignBlock="center" shouldWrap>
                <Lozenge appearance={askStatusAppearance(ask.status)}>{ask.status}</Lozenge>
                <Text size="small" weight="medium">
                  {`${seatNames[ask.fromSeat]} → ${seatNames[ask.toSeat]}:`}
                </Text>
                {ask.question.visibility === 'visible' ? (
                  <Text size="small">{ask.question.text}</Text>
                ) : (
                  <Lozenge appearance="warning">withheld</Lozenge>
                )}
              </Inline>
            </ListItem>
          ))}
        </List>
      </Stack>
    </Box>
  );
};
