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
import type { ScenarioSetupView } from '../../../domain';
import { summarizeRun } from './format';

const cardStyles = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  padding: 'space.250',
});

const scenariosHead = {
  cells: [
    { key: 'title', content: 'Scenario' },
    { key: 'workItem', content: 'Work item' },
    { key: 'created', content: 'Created' },
    { key: 'unchanged', content: 'Unchanged' },
    { key: 'state', content: 'Result' },
  ],
};

/** Props for `ScenarioResultsTable`. */
export interface ScenarioResultsTableProps {
  readonly ranAt: string;
  readonly scenarios: readonly ScenarioSetupView[];
}

/** Shows what the latest `Set up demo` run created or left unchanged for each scenario. */
export const ScenarioResultsTable = ({ ranAt, scenarios }: ScenarioResultsTableProps) => {
  const totals = summarizeRun(scenarios);
  const rows = scenarios.map((row) => ({
    key: row.scenarioId,
    cells: [
      {
        key: 'title',
        content: (
          <Stack space="space.025">
            <Text weight="medium">{row.title}</Text>
            <Text size="small" color="color.text.subtle">
              {row.scenarioId}
            </Text>
          </Stack>
        ),
      },
      { key: 'workItem', content: <Text>{row.workItemKey ?? '—'}</Text> },
      { key: 'created', content: <Text>{String(row.created)}</Text> },
      { key: 'unchanged', content: <Text>{String(row.unchanged)}</Text> },
      {
        key: 'state',
        content: (
          <Lozenge appearance={row.created === 0 ? 'default' : 'success'}>
            {row.created === 0 ? 'unchanged' : `${String(row.created)} created`}
          </Lozenge>
        ),
      },
    ],
  }));

  return (
    <Box xcss={cardStyles}>
      <Stack space="space.200">
        <Inline spread="space-between" alignBlock="center">
          <Heading size="small">Seeded demo scenarios</Heading>
          <Text size="small" color="color.text.subtle">
            {`Last run ${ranAt}`}
          </Text>
        </Inline>

        <SectionMessage
          appearance={totals.allUnchanged ? 'information' : 'success'}
          title={totals.allUnchanged ? 'No changes made' : 'Demo scenarios ready'}
        >
          <Text>{totals.summary}</Text>
        </SectionMessage>

        <DynamicTable
          head={scenariosHead}
          rows={rows}
          emptyView={<Text>No scenarios configured.</Text>}
          label="Seeded demo scenarios"
        />
      </Stack>
    </Box>
  );
};
