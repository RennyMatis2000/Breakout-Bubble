import { expect, test } from '@playwright/test';
import { openIssuePanel, required, watchAppErrors } from './site';

test.beforeAll(() => {
  required('BB_SITE_URL');
  required('BB_STORAGE_STATE');
});

test('non-decider reopens a closed decision with a reason and updates the same Confluence page version', async ({
  page,
}) => {
  test.skip(
    process.env['REPLAY_SET'] !== 'two-decisions',
    'Runs once the app is deployed with REPLAY_SET=two-decisions; set REPLAY_SET=two-decisions here too.',
  );
  test.setTimeout(300_000);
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
  await expect(page.getByText('escalated', { exact: true }).first()).toBeVisible({
    timeout: 240_000,
  });

  for (const seat of ['A', 'B'] as const) {
    await page.getByRole('button', { name: `Act as seat ${seat}`, exact: true }).click();
    const pick = page.getByRole('button', { name: /^Pick .+ \(A\)$/ });
    while ((await pick.count()) > 0) {
      await pick.first().click();
      await page.getByRole('button', { name: 'Confirm decision', exact: true }).first().click();
    }
  }
  await expect(page.getByText('closed', { exact: true }).first()).toBeVisible({ timeout: 120_000 });
  const initialLink = page.getByRole('link', {
    name: 'Open Confluence decision page (v1)',
    exact: true,
  });
  await expect(initialLink).toBeVisible({ timeout: 30_000 });
  const initialHref = await initialLink.getAttribute('href');

  await page.getByRole('button', { name: 'Act as seat B', exact: true }).click();
  await page.getByRole('button', { name: 'I disagree', exact: true }).first().click();
  await page
    .getByRole('textbox', { name: 'Reason for reopening', exact: true })
    .fill('Staging load test showed higher write amplification.');
  await page.getByRole('button', { name: 'Reopen decision', exact: true }).click();
  await expect(page.getByText('escalated', { exact: true }).first()).toBeVisible({
    timeout: 60_000,
  });

  await page.getByRole('button', { name: 'Act as seat A', exact: true }).click();
  await page
    .getByRole('button', { name: /^Pick .+ \(B\)$/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Confirm decision', exact: true }).first().click();
  await expect(page.getByText('closed', { exact: true }).first()).toBeVisible({ timeout: 120_000 });

  const updatedLink = page.getByRole('link', {
    name: 'Open Confluence decision page (v2)',
    exact: true,
  });
  await expect(updatedLink).toBeVisible({ timeout: 30_000 });
  expect(await updatedLink.getAttribute('href')).toBe(initialHref);

  if (proofDir !== undefined && proofDir !== '') {
    await page.screenshot({ path: `${proofDir}/review-reopen-v2.png`, fullPage: true });
  }
  expect(errors).toEqual([]);
});
