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
  Stack,
  Text,
  xcss,
} from '@forge/react';
import type { BriefedBase, ObjectId } from '../../../domain';
import { briefSummaryLine, evidenceKindAppearance } from './format';

const sectionStyles = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  padding: 'space.200',
});

/** Props for `BriefSection`. */
export interface BriefSectionProps {
  readonly view: BriefedBase;
  readonly canEditBrief: boolean;
  readonly canApprove: boolean;
  readonly removedIds: readonly ObjectId[];
  readonly busy: boolean;
  readonly onToggleRemove: (objectId: ObjectId) => void;
  readonly onApprove: () => void;
}

/** Renders the shared brief with links, withheld markers, pre-approval item removal, and approval control. */
export const BriefSection = ({
  view,
  canEditBrief,
  canApprove,
  removedIds,
  busy,
  onToggleRemove,
  onApprove,
}: BriefSectionProps) => {
  const removedSet = new Set(removedIds);
  const workItem = view.workItem;

  return (
    <Box xcss={sectionStyles}>
      <Stack space="space.150">
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Heading size="xsmall">Brief</Heading>
          <Text size="small" color="color.text.subtle">
            {briefSummaryLine(view)}
          </Text>
        </Inline>

        <List type="unordered">
          <ListItem>
            <Inline space="space.075" alignBlock="center" shouldWrap>
              <Lozenge appearance="inprogress">work item</Lozenge>
              {workItem.kind === 'object' ? (
                <Text>
                  <Link href={workItem.url} openNewTab>
                    {`${view.workItemKey}: ${workItem.title}`}
                  </Link>
                </Text>
              ) : (
                <Text>{view.workItemKey}</Text>
              )}
            </Inline>
          </ListItem>

          {view.brief.map((item, index) => {
            const readable = item.object.kind === 'object' ? item.object : null;
            const locallyRemoved = readable !== null && removedSet.has(readable.objectId);
            const isRemoved = item.status === 'removed' || locallyRemoved;
            const isWithheld = item.status === 'withheld';
            const key = readable === null ? `private:${index}` : readable.objectId;

            return (
              <ListItem key={key}>
                <Inline spread="space-between" alignBlock="center" shouldWrap>
                  <Inline space="space.075" alignBlock="center" shouldWrap>
                    {readable !== null ? (
                      <>
                        <Lozenge appearance={evidenceKindAppearance(readable.objectKind)}>
                          {readable.objectKind.replace('_', ' ')}
                        </Lozenge>
                        <Text>
                          <Link href={readable.url} openNewTab>
                            {readable.title}
                          </Link>
                        </Text>
                      </>
                    ) : (
                      <Text color="color.text.subtle">private object</Text>
                    )}
                    {isWithheld ? <Lozenge appearance="warning">withheld</Lozenge> : null}
                    {isRemoved ? <Lozenge appearance="removed">removed</Lozenge> : null}
                    {item.linkedToWorkItem && !isRemoved ? (
                      <Lozenge appearance="default">linked</Lozenge>
                    ) : null}
                  </Inline>

                  {canEditBrief && readable !== null && item.status !== 'removed' ? (
                    <Button
                      appearance="subtle"
                      spacing="compact"
                      isDisabled={busy}
                      onClick={() => onToggleRemove(readable.objectId)}
                    >
                      {locallyRemoved ? `Restore ${readable.title}` : `Remove ${readable.title}`}
                    </Button>
                  ) : null}
                </Inline>
              </ListItem>
            );
          })}
        </List>

        {canApprove ? (
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <LoadingButton
              appearance="primary"
              isLoading={busy}
              isDisabled={busy}
              onClick={onApprove}
            >
              Approve brief
            </LoadingButton>
            {removedIds.length > 0 ? (
              <Text size="small" color="color.text.subtle">
                {`${removedIds.length} item${removedIds.length === 1 ? '' : 's'} will be excluded from both agents.`}
              </Text>
            ) : (
              <Text size="small" color="color.text.subtle">
                Withheld items stay in their owner&apos;s lens only.
              </Text>
            )}
          </Inline>
        ) : null}
      </Stack>
    </Box>
  );
};
