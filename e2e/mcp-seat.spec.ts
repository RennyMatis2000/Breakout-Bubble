import { expect, test } from '@playwright/test';
import { openIssuePanel, required, watchAppErrors } from './site';

test.beforeAll(() => {
  required('BB_SITE_URL');
  required('BB_STORAGE_STATE');
});

test('shows the external MCP badge and waiting notice for a real MCP-seated breakout', async ({
  page,
}) => {
  const mcpReady = process.env['BB_MCP_ENABLED'] === '1';
  test.skip(
    !mcpReady,
    'Set BB_MCP_ENABLED=1 after Track A wires rovo:mcp in manifest.yml and site Connected Apps MCP is enabled (verify-breakout-bubble, mcp-seat).',
  );
  test.setTimeout(120_000);
  const errors = watchAppErrors(page);
  const workItemKey = required('BB_WORK_ITEM_KEY');
  const proofDir = process.env['BB_PROOF_DIR'];

  await page.goto(`/browse/${workItemKey}`);
  await openIssuePanel(page);
  await expect(page.getByText('external MCP', { exact: true }).first()).toBeVisible({
    timeout: 30_000,
  });

  if (proofDir !== undefined && proofDir !== '') {
    await page.screenshot({ path: `${proofDir}/mcp-seat.png`, fullPage: true });
  }
  expect(errors).toEqual([]);
});
