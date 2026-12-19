import { expect, test } from '@playwright/test';
import { breakoutButtons, inPhase, openIssuePanel, required, watchAppErrors } from './site';

test.beforeAll(() => {
  required('BB_SITE_URL');
  required('BB_STORAGE_STATE');
});

test('demo breakout panel displays the Measured comparison card with honest run status', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = watchAppErrors(page);
  const workItemKey = required('BB_WORK_ITEM_KEY');
  const requireMeasured = process.env['BB_REQUIRE_MEASURED'] === '1';
  const proofDir = process.env['BB_PROOF_DIR'];

  await page.goto(`/browse/${workItemKey}`);
  await openIssuePanel(page);
  await breakoutButtons(page, 'closed').first().click();
  await expect(inPhase(page, 'closed')).toBeVisible({ timeout: 60_000 });

  await expect(page.getByRole('heading', { name: 'Measured comparison', exact: true })).toBeVisible(
    { timeout: 60_000 },
  );

  if (requireMeasured) {
    await expect(page.getByText('measured', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('30 runs ·', { exact: false })).toBeVisible();
  } else {
    const populated = page.getByText('measured', { exact: true }).first();
    const empty = page.getByText('No baseline runs recorded yet', { exact: true });
    await expect(populated.or(empty).first()).toBeVisible();
  }

  if (proofDir !== undefined && proofDir !== '') {
    await page.screenshot({ path: `${proofDir}/baseline-comparison.png`, fullPage: true });
  }
  expect(errors).toEqual([]);
});
