import { expect, test } from '@playwright/test';
import { openIssuePanel, required, watchAppErrors } from './site';

test.beforeAll(() => {
  required('BB_SITE_URL');
  required('BB_STORAGE_STATE');
});

test('the issue panel renders the scripted phases', async ({ page }) => {
  const errors = watchAppErrors(page);
  await page.goto(`/browse/${required('BB_WORK_ITEM_KEY')}`);
  await openIssuePanel(page);

  await page.getByRole('button', { name: 'briefing', exact: true }).click();
  await expect(page.getByText('Brief: 4 items, 1 withheld.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'escalated', exact: true }).click();
  await expect(page.getByText('Decisions: 2, 1 open.', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Act as seat A', exact: true }).click();
  await expect(page.getByText('Alex: agent card present.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'What Alex could see (position)', exact: true }).click();
  await expect(page.getByText("card: Alex's agent card", { exact: true })).toBeVisible();
  await expect(
    page.getByText('memory: Ship offline mode behind a flag', { exact: true }),
  ).toBeVisible();

  expect(errors).toEqual([]);
});

test('the admin page opens', async ({ page }) => {
  const errors = watchAppErrors(page);
  await page.goto(required('BB_ADMIN_PAGE_URL'));

  await expect(
    page.getByRole('heading', { name: 'Breakout Bubble setup', exact: true }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Set up demo', exact: true })).toBeVisible();

  expect(errors).toEqual([]);
});
