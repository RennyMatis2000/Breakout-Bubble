import React, { useState } from 'react';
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
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  xcss,
} from '@forge/react';
import type { AgentView, CollabBase, LogView, TurnId } from '../../../domain';
import { evidenceKindAppearance, formatUtcTime, seenObjectLine } from '../panel/format';
import { effectAppearance, formatLogActor, logObjectLabel, sortLogEntries } from './format';

const cardStyles = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  padding: 'space.200',
});

const turnCardStyles = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.small',
  padding: 'space.150',
});

/** Props for `AuditLogSection`. */
export interface AuditLogSectionProps {
  readonly view: CollabBase;
  readonly log: LogView | null;
  readonly loadingLog: boolean;
  readonly turnViews: Readonly<Record<TurnId, AgentView>>;
  readonly loadingTurnViews: boolean;
  readonly onOpenLog: () => void;
  readonly onLoadAllTurnViews: () => void;
}

/** Expandable append-only audit log and "What each agent could see" tabbed viewer. */
export const AuditLogSection = ({
  view,
  log,
  loadingLog,
  turnViews,
  loadingTurnViews,
  onOpenLog,
  onLoadAllTurnViews,
}: AuditLogSectionProps) => {
  const [expanded, setExpanded] = useState(false);
  const [selectedTab, setSelectedTab] = useState(0);

  if (!view.canSeeLog) return null;

  const seatNames = { A: view.seats.A.displayName, B: view.seats.B.displayName } as const;
  const entries = log === null ? [] : sortLogEntries(log.entries);
  const inspectableTurns = view.turns.filter((turn) => turn.canSeeInputs && turn.seat !== null);

  const handleToggle = () => {
    if (expanded) {
      setExpanded(false);
      return;
    }
    setExpanded(true);
    onOpenLog();
    if (selectedTab === 1) onLoadAllTurnViews();
  };

  const handleTabChange = (index: number) => {
    setSelectedTab(index);
    if (index === 0) onOpenLog();
    if (index === 1) onLoadAllTurnViews();
  };

  return (
    <Box xcss={cardStyles}>
      <Stack space="space.150">
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Heading size="xsmall">Log</Heading>
          <Inline space="space.075" alignBlock="center">
            {expanded ? (
              <LoadingButton
                appearance="subtle"
                spacing="compact"
                isLoading={loadingLog || loadingTurnViews}
                isDisabled={loadingLog || loadingTurnViews}
                onClick={() => {
                  onOpenLog();
                  if (selectedTab === 1) onLoadAllTurnViews();
                }}
              >
                Reload log
              </LoadingButton>
            ) : null}
            <Button spacing="compact" onClick={handleToggle}>
              {expanded ? 'Hide log' : 'Show log'}
            </Button>
          </Inline>
        </Inline>

        {expanded ? (
          <Tabs
            id={`audit-tabs-${view.collabId}`}
            selected={selectedTab}
            onChange={handleTabChange}
          >
            <TabList>
              <Tab>Audit log</Tab>
              <Tab>What each agent could see</Tab>
            </TabList>

            <TabPanel>
              <Box paddingBlockStart="space.150">
                {loadingLog && log === null ? (
                  <Spinner label="Loading audit log" />
                ) : entries.length === 0 ? (
                  <Text size="small" color="color.text.subtle">
                    No audit log entries recorded yet.
                  </Text>
                ) : (
                  <Stack space="space.075">
                    <Text size="small" color="color.text.subtle">
                      {`${entries.length} append-only entries in chronological (time, id) order. Unreadable objects are shown as private object.`}
                    </Text>
                    <List type="ordered">
                      {entries.map((entry) => (
                        <ListItem key={entry.id}>
                          <Stack space="space.025">
                            <Inline space="space.075" alignBlock="center" shouldWrap>
                              <Lozenge appearance={effectAppearance(entry.effect)}>
                                {entry.effect}
                              </Lozenge>
                              <Text size="small" weight="medium">
                                {formatLogActor(entry.actor, seatNames)}
                              </Text>
                              <Text size="small" color="color.text.subtle">
                                {formatUtcTime(entry.at)}
                              </Text>
                              <Text size="small" color="color.text.subtle">
                                {`#${entry.id}`}
                              </Text>
                              {entry.refId !== null ? (
                                <Text size="small" color="color.text.subtle">
                                  {entry.refId}
                                </Text>
                              ) : null}
                            </Inline>
                            {entry.objects.length > 0 ? (
                              <Inline space="space.075" alignBlock="center" shouldWrap>
                                {entry.objects.map((obj, index) =>
                                  obj.kind === 'object' ? (
                                    <Text key={`${entry.id}:${obj.objectId}`} size="small">
                                      <Link href={obj.url} openNewTab>
                                        {logObjectLabel(obj)}
                                      </Link>
                                    </Text>
                                  ) : (
                                    <Lozenge
                                      key={`${entry.id}:private:${index}`}
                                      appearance="neutral"
                                    >
                                      private object
                                    </Lozenge>
                                  ),
                                )}
                              </Inline>
                            ) : null}
                          </Stack>
                        </ListItem>
                      ))}
                    </List>
                  </Stack>
                )}
              </Box>
            </TabPanel>

            <TabPanel>
              <Box paddingBlockStart="space.150">
                {inspectableTurns.length === 0 ? (
                  <Text size="small" color="color.text.subtle">
                    No completed agent turns are available to inspect yet.
                  </Text>
                ) : loadingTurnViews && Object.keys(turnViews).length === 0 ? (
                  <Spinner label="Loading prompt visibility lists" />
                ) : (
                  <Stack space="space.150">
                    <Text size="small" color="color.text.subtle">
                      Exact post-trimming evidence objects sent to each completed agent turn. Card
                      and memory items appear first; unreadable items are redacted.
                    </Text>
                    {inspectableTurns.map((turn) => {
                      const seatLabel = turn.seat === null ? 'Agent' : seatNames[turn.seat];
                      const loaded = turnViews[turn.turnId];
                      return (
                        <Box key={turn.turnId} xcss={turnCardStyles}>
                          <Stack space="space.075">
                            <Inline spread="space-between" alignBlock="center" shouldWrap>
                              <Inline space="space.075" alignBlock="center" shouldWrap>
                                <Text size="small" weight="semibold">
                                  {`${seatLabel} · ${turn.kind}`}
                                </Text>
                                {turn.route !== null ? (
                                  <Lozenge appearance="neutral">{turn.route}</Lozenge>
                                ) : null}
                              </Inline>
                              {loaded !== undefined ? (
                                <Text size="small" color="color.text.subtle">
                                  {`${loaded.objects.length} objects · ${loaded.tokensIn} in / ${loaded.tokensOut} out`}
                                </Text>
                              ) : null}
                            </Inline>

                            {loaded === undefined ? (
                              <Text size="small" color="color.text.subtle">
                                Loading turn inputs…
                              </Text>
                            ) : loaded.objects.length === 0 ? (
                              <Text size="small" color="color.text.subtle">
                                No evidence objects recorded.
                              </Text>
                            ) : (
                              <List type="unordered">
                                {loaded.objects.map((item, index) => (
                                  <ListItem key={`${turn.turnId}:${index}`}>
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
                      );
                    })}
                  </Stack>
                )}
              </Box>
            </TabPanel>
          </Tabs>
        ) : null}
      </Stack>
    </Box>
  );
};
