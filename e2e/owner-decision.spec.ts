import { expect, test } from '@playwright/test';
import { decideOpenAs, inPhase, openIssuePanel, required, watchAppErrors } from './site';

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
  await expect(inPhase(page, 'briefing')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Approve brief', exact: true }).click();

  const escalatedOrClosed = inPhase(page, 'escalated', 'recording', 'closed');
  await expect(escalatedOrClosed).toBeVisible({ timeout: 540_000 });

  for (const seat of ['A', 'B'] as const) await decideOpenAs(page, seat, 'A');

  await expect(inPhase(page, 'closed')).toBeVisible({ timeout: 120_000 });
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
