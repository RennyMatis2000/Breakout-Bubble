import React from 'react';
import {
  Box,
  DynamicTable,
  Heading,
  Inline,
  Lozenge,
  SectionMessage,
  Stack,
  Text,
  xcss,
} from '@forge/react';
import type { ConnectivityView } from '../../../domain';
import { describeConfluence, describeRoute } from './format';

const cardStyles = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  padding: 'space.250',
});

const routesHead = {
  cells: [
    { key: 'route', content: 'Route' },
    { key: 'id', content: 'Key' },
    { key: 'status', content: 'Status' },
    { key: 'latency', content: 'Latency' },
  ],
};

/** Props for `ConnectivitySection`. */
export interface ConnectivitySectionProps {
  readonly connectivity: ConnectivityView | null;
}

/** Shows Confluence status, any active `REPLAY_SET` check set, and model-route ping results. */
export const ConnectivitySection = ({ connectivity }: ConnectivitySectionProps) => {
  const confluence = describeConfluence(connectivity?.confluence);
  const activeCheckSet = connectivity?.activeCheckSet ?? null;
  const routes = connectivity?.routes ?? [];

  const rows = routes.map((ping) => {
    const info = describeRoute(ping);
    return {
      key: ping.route,
      cells: [
        { key: 'route', content: <Text>{info.name}</Text> },
        { key: 'id', content: <Text>{ping.route}</Text> },
        {
          key: 'status',
          content: <Lozenge appearance={info.appearance}>{info.label}</Lozenge>,
        },
        { key: 'latency', content: <Text>{info.latency}</Text> },
      ],
    };
  });

  return (
    <Box xcss={cardStyles}>
      <Stack space="space.200">
        <Inline spread="space-between" alignBlock="center">
          <Heading size="small">Connectivity</Heading>
          {connectivity !== null ? (
            <Text size="small" color="color.text.subtle">
              {`Checked at ${connectivity.checkedAt}`}
            </Text>
          ) : null}
        </Inline>

        <Stack space="space.075">
          <Inline space="space.100" alignBlock="center">
            <Text>{`Confluence: ${confluence.label}`}</Text>
            <Lozenge appearance={confluence.appearance}>{confluence.label}</Lozenge>
          </Inline>
          <Text size="small" color="color.text.subtle">
            {confluence.detail}
          </Text>
        </Stack>

        <Inline space="space.100" alignBlock="center">
          <Text>{`Active check set: ${activeCheckSet ?? 'none'}`}</Text>
          {activeCheckSet !== null ? (
            <Lozenge appearance="inprogress">{activeCheckSet}</Lozenge>
          ) : null}
        </Inline>

        {activeCheckSet !== null ? (
          <SectionMessage appearance="warning" title="Replay check set is active">
            <Text>
              {`REPLAY_SET is set to "${activeCheckSet}". Every turn currently uses recorded check-set replies instead of live model providers. Unset REPLAY_SET before judging.`}
            </Text>
          </SectionMessage>
        ) : null}

        <DynamicTable
          head={routesHead}
          rows={rows}
          emptyView={<Text>No model routes reported.</Text>}
          label="Model route connectivity"
        />
      </Stack>
    </Box>
  );
};
