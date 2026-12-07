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
import type { MeasuredComparisonView } from '../../../domain';
import { formatUtcTime } from '../panel/format';
import {
  armDisplayLabel,
  formatGapsScore,
  scenarioDisplayTitle,
  totalMeasuredRuns,
} from './format';

const cardStyles = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  padding: 'space.200',
});

const head = {
  cells: [
    { key: 'scenario', content: 'Scenario' },
    { key: 'arm', content: 'Arm' },
    { key: 'runs', content: 'Runs' },
    { key: 'gaps', content: 'Mean gaps caught' },
    { key: 'tokens', content: 'Mean tokens' },
    { key: 'route', content: 'Route / model' },
  ],
};

/** Props for `MeasuredComparisonCard`. */
export interface MeasuredComparisonCardProps {
  readonly comparison: MeasuredComparisonView | null;
}

/** Shows the measured baseline comparison table on demo breakouts (or an honest empty state prior to live runs). */
export const MeasuredComparisonCard = ({ comparison }: MeasuredComparisonCardProps) => {
  if (comparison === null) return null;

  const hasData = comparison.measuredAt !== null && comparison.rows.length > 0;
  const totalRuns = totalMeasuredRuns(comparison.rows);
  const rows = comparison.rows.map((row) => ({
    key: `${row.scenarioId}:${row.arm}`,
    cells: [
      {
        key: 'scenario',
        content: <Text size="small">{scenarioDisplayTitle(row.scenarioId)}</Text>,
      },
      {
        key: 'arm',
        content: (
          <Lozenge appearance={row.arm === 'breakout-bubble' ? 'success' : 'default'}>
            {armDisplayLabel(row.arm)}
          </Lozenge>
        ),
      },
      { key: 'runs', content: <Text size="small">{String(row.runs)}</Text> },
      { key: 'gaps', content: <Text size="small">{formatGapsScore(row)}</Text> },
      {
        key: 'tokens',
        content: <Text size="small">{row.meanTokens.toLocaleString('en-US')}</Text>,
      },
      { key: 'route', content: <Text size="small">{`${row.route} · ${row.model}`}</Text> },
    ],
  }));

  return (
    <Box xcss={cardStyles}>
      <Stack space="space.150">
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Inline space="space.075" alignBlock="center">
            <Heading size="xsmall">Measured comparison</Heading>
            {hasData ? <Lozenge appearance="information">measured</Lozenge> : null}
          </Inline>
          {hasData && comparison.measuredAt !== null ? (
            <Text size="small" color="color.text.subtle">
              {`${totalRuns} runs · measured ${formatUtcTime(comparison.measuredAt)}`}
            </Text>
          ) : null}
        </Inline>

        {!hasData ? (
          <SectionMessage appearance="information" title="No baseline runs recorded yet">
            <Text>
              Run `npm run baseline -- --write-summary` with local free Cloudflare/Groq keys in
              `.env` to record the 30-run comparison (3 scenarios × 5 runs per arm) and populate
              this measured table.
            </Text>
          </SectionMessage>
        ) : (
          <Stack space="space.075">
            <Text size="small" color="color.text.subtle">
              Deterministic citation-ID scoring of planted gaps with both personas&apos; agent cards
              and seeded history supplied to both arms.
            </Text>
            <DynamicTable
              head={head}
              rows={rows}
              label="Measured baseline comparison"
              emptyView={<Text>No measured rows.</Text>}
            />
          </Stack>
        )}
      </Stack>
    </Box>
  );
};
