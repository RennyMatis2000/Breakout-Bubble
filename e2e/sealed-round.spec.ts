import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openIssuePanel, required, watchAppErrors } from './site';

const ui = {
  start: 'Start a breakout',
  withSam: 'With Sam',
  approve: 'Approve brief',
  sealed: 'Sealed: Alex yes, Sam yes.',
  showLog: 'Show log',
  log: 'Log',
  withheld: 'withheld',
  actAs: (seat: 'A' | 'B') => `Act as seat ${seat}`,
};

const phase = (page: Page, name: string) => page.getByText(name, { exact: true }).first();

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
  await expect(phase(page, 'briefing')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: ui.approve, exact: true }).click();
  await expect(phase(page, 'sealing')).toBeVisible({ timeout: 60_000 });

  const sealedOrLater = page
    .getByText(ui.sealed, { exact: true })
    .or(phase(page, 'reviewing'))
    .or(phase(page, 'escalated'))
    .or(phase(page, 'recording'))
    .or(phase(page, 'closed'));
  await expect(sealedOrLater.first()).toBeVisible({ timeout: 480_000 });
  const reviewingThenOn = phase(page, 'reviewing')
    .or(phase(page, 'escalated'))
    .or(phase(page, 'recording'))
    .or(phase(page, 'closed'));
  await expect(reviewingThenOn.first()).toBeVisible({ timeout: 480_000 });

  await page.getByRole('button', { name: ui.actAs('A'), exact: true }).click();
  await page.getByRole('button', { name: ui.showLog, exact: true }).click();
  const log = page.getByRole('list', { name: ui.log, exact: true }).getByRole('listitem');
  await expect(log.filter({ hasText: /\breveal\b/ })).toHaveCount(1);
  await expect(log.filter({ hasText: /\bposition\b/ })).toHaveCount(2);

  await page.getByRole('button', { name: ui.actAs('B'), exact: true }).click();
  await expect(page.getByText(/^(reviewing|escalated|recording|closed)$/).first()).toBeVisible();
  await expect(page.getByText(alexPrivate, { exact: false })).toHaveCount(0);

  expect(errors).toEqual([]);
});
