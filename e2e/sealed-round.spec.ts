import { expect, test } from '@playwright/test';
import { auditLog, inPhase, openIssuePanel, required, watchAppErrors } from './site';

const ui = {
  start: 'Start a breakout',
  withSam: 'With Sam',
  approve: 'Approve brief',
  sealed: 'Sealed: Alex yes, Sam yes.',
  showLog: 'Show log',
  actAs: (seat: 'A' | 'B') => `Act as seat ${seat}`,
};

test.beforeAll(() => {
  required('BB_SITE_URL');
  required('BB_STORAGE_STATE');
});

test('both positions seal and reveal once, live, and Alex’s private object reaches Sam only as withheld', async ({
  page,
}) => {
  test.setTimeout(600_000);
  const errors = watchAppErrors(page);
  const alexPrivate = required('BB_ALEX_PRIVATE_TITLE');
  await page.goto(`/browse/${required('BB_WORK_ITEM_KEY')}`);
  await openIssuePanel(page);

  await page.getByRole('button', { name: ui.start, exact: true }).click();
  await page.getByRole('button', { name: ui.withSam, exact: true }).click();
  await expect(inPhase(page, 'briefing')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: ui.approve, exact: true }).click();
  await expect(inPhase(page, 'sealing')).toBeVisible({ timeout: 60_000 });

  const sealedOrLater = page
    .getByText(ui.sealed, { exact: true })
    .or(inPhase(page, 'reviewing', 'escalated', 'recording', 'closed'));
  await expect(sealedOrLater.first()).toBeVisible({ timeout: 480_000 });
  const reviewingThenOn = inPhase(page, 'reviewing', 'escalated', 'recording', 'closed');
  await expect(reviewingThenOn).toBeVisible({ timeout: 480_000 });

  await page.getByRole('button', { name: ui.actAs('A'), exact: true }).click();
  await page.getByRole('button', { name: ui.showLog, exact: true }).click();
  const log = auditLog(page).getByRole('listitem');
  await expect(log.filter({ has: page.getByText('reveal', { exact: true }) })).toHaveCount(1);
  await expect(log.filter({ has: page.getByText(/:position:[AB]$/) })).toHaveCount(2);

  await page.getByRole('button', { name: ui.actAs('B'), exact: true }).click();
  await expect(inPhase(page, 'reviewing', 'escalated', 'recording', 'closed')).toBeVisible();
  await expect(page.getByText(alexPrivate, { exact: false })).toHaveCount(0);

  expect(errors).toEqual([]);
});
