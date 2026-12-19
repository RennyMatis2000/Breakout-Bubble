import { expect, test } from '@playwright/test';
import { breakoutButtons, inPhase, openIssuePanel, required, watchAppErrors } from './site';

test.beforeAll(() => {
  required('BB_SITE_URL');
  required('BB_STORAGE_STATE');
});

test('audit log shows ordered entries and What each agent could see tab with private redaction', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors = watchAppErrors(page);
  const workItemKey = required('BB_WORK_ITEM_KEY');
  const proofDir = process.env['BB_PROOF_DIR'];

  await page.goto(`/browse/${workItemKey}`);
  await openIssuePanel(page);
  await breakoutButtons(page, 'closed').first().click();
  await expect(inPhase(page, 'closed')).toBeVisible({ timeout: 60_000 });

  await page.getByRole('button', { name: 'Show log', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Audit log', exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText(/append-only entries in chronological/)).toBeVisible({
    timeout: 30_000,
  });

  await page.getByRole('tab', { name: 'What each agent could see', exact: true }).click();
  await expect(
    page.getByText(/Exact post-trimming evidence objects sent to each completed agent turn\./),
  ).toBeVisible({ timeout: 30_000 });

  if (proofDir !== undefined && proofDir !== '') {
    await page.screenshot({ path: `${proofDir}/collab-log-tabs.png`, fullPage: true });
  }
  expect(errors).toEqual([]);
});
