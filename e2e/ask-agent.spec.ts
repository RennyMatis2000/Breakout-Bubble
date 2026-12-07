import { expect, test } from '@playwright/test';
import { openIssuePanel, required, watchAppErrors } from './site';

test.beforeAll(() => {
  required('BB_SITE_URL');
  required('BB_STORAGE_STATE');
});

test('held answer stays withheld from asker until its owner shares it from the panel', async ({
  page,
}) => {
  test.skip(
    process.env['REPLAY_SET'] !== 'held-answer',
    'Runs once the app is deployed with REPLAY_SET=held-answer; set REPLAY_SET=held-answer here too.',
  );
  test.setTimeout(300_000);
  const errors = watchAppErrors(page);
  const workItemKey = required('BB_WORK_ITEM_KEY');
  const costSheet = required('BB_SAM_COST_SHEET_TITLE');
  const proofDir = process.env['BB_PROOF_DIR'];

  await page.goto(`/browse/${workItemKey}`);
  await openIssuePanel(page);
  await page.getByRole('button', { name: 'Start a breakout', exact: true }).click();
  await page.getByRole('button', { name: 'With Sam', exact: true }).click();
  await expect(page.getByText('briefing', { exact: true }).first()).toBeVisible({
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Approve brief', exact: true }).click();
  await expect(page.getByText('escalated', { exact: true }).first()).toBeVisible({
    timeout: 240_000,
  });

  await page.getByRole('button', { name: 'Act as seat A', exact: true }).click();
  await expect(page.getByText('withheld', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(costSheet, { exact: false })).toHaveCount(0);

  await page.getByRole('button', { name: 'Act as seat B', exact: true }).click();
  await expect(
    page
      .getByText('Sharing is logged in the audit trail and cannot be recalled.', { exact: true })
      .first(),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Share', exact: true }).first().click();

  await page.getByRole('button', { name: 'Act as seat A', exact: true }).click();
  await expect(page.getByText('shared', { exact: true }).first()).toBeVisible({ timeout: 30_000 });

  if (proofDir !== undefined && proofDir !== '') {
    await page.screenshot({ path: `${proofDir}/ask-agent-shared.png`, fullPage: true });
  }
  expect(errors).toEqual([]);
});
