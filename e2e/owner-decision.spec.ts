import { expect, test } from '@playwright/test';
import { openIssuePanel, required, watchAppErrors } from './site';

test.beforeAll(() => {
  required('BB_SITE_URL');
  required('BB_STORAGE_STATE');
});

test('owner resolves escalated decisions and publishes a linked Confluence decision page', async ({
  page,
}) => {
  test.setTimeout(600_000);
  const errors = watchAppErrors(page);
  const workItemKey = required('BB_WORK_ITEM_KEY');
  const proofDir = process.env['BB_PROOF_DIR'];

  await page.goto(`/browse/${workItemKey}`);
  await openIssuePanel(page);

  await page.getByRole('button', { name: 'Start a breakout', exact: true }).click();
  await page.getByRole('button', { name: 'With Sam', exact: true }).click();
  await expect(page.getByText('briefing', { exact: true }).first()).toBeVisible({
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Approve brief', exact: true }).click();

  const escalatedOrClosed = page
    .getByText('escalated', { exact: true })
    .or(page.getByText('recording', { exact: true }))
    .or(page.getByText('closed', { exact: true }))
    .first();
  await expect(escalatedOrClosed).toBeVisible({ timeout: 540_000 });

  for (const seat of ['A', 'B'] as const) {
    await page.getByRole('button', { name: `Act as seat ${seat}`, exact: true }).click();
    const pickButtons = page.getByRole('button', { name: /^Pick .+ \(A\)$/ });
    while ((await pickButtons.count()) > 0) {
      await pickButtons.first().click();
      await page.getByRole('button', { name: 'Confirm decision', exact: true }).first().click();
      await expect(page.getByText('Action failed', { exact: true })).toHaveCount(0);
    }
  }

  await expect(page.getByText('closed', { exact: true }).first()).toBeVisible({ timeout: 120_000 });
  const pageLink = page.getByRole('link', { name: /^Open Confluence decision page \(v\d+\)$/ });
  const skipped = page.getByText(
    'Confluence decision page skipped because Confluence is not connected.',
    { exact: true },
  );
  await expect(pageLink.or(skipped).first()).toBeVisible({ timeout: 30_000 });

  if (proofDir !== undefined && proofDir !== '') {
    await page.screenshot({ path: `${proofDir}/owner-decision-closed.png`, fullPage: true });
  }
  expect(errors).toEqual([]);
});
