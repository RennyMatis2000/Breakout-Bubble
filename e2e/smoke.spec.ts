import { expect, test } from '@playwright/test';
import { openIssuePanel, panel, required, watchAppErrors } from './site';

test.beforeAll(() => {
  required('BB_SITE_URL');
  required('BB_STORAGE_STATE');
});

test('the issue panel opens to its breakouts list and the start button', async ({ page }) => {
  const errors = watchAppErrors(page);
  await page.goto(`/browse/${required('BB_WORK_ITEM_KEY')}`);
  await openIssuePanel(page);

  await expect(
    panel(page).getByRole('heading', { name: 'Breakouts on this work item', exact: true }),
  ).toBeVisible();
  await expect(
    panel(page).getByRole('button', { name: 'Start a breakout', exact: true }),
  ).toBeVisible();

  expect(errors).toEqual([]);
});

test('the admin page opens', async ({ page }) => {
  const errors = watchAppErrors(page);
  await page.goto(required('BB_ADMIN_PAGE_URL'));

  await expect(
    page.getByRole('heading', { name: 'Breakout Bubble setup', level: 3, exact: true }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Set up demo', exact: true })).toBeVisible();

  expect(errors).toEqual([]);
});
