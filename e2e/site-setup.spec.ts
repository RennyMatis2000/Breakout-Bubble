import { expect, test } from '@playwright/test';
import { required, watchAppErrors } from './site';

const scenarioTitles = ['Settings sync', 'Retiring API v1', 'Release go/no-go'] as const;

test.beforeAll(() => {
  required('BB_SITE_URL');
  required('BB_STORAGE_STATE');
  required('BB_ADMIN_PAGE_URL');
});

test('Set up demo seeds all three scenarios, reports connectivity, and changes nothing on a second run', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors = watchAppErrors(page);

  await page.goto(required('BB_ADMIN_PAGE_URL'));
  await expect(
    page.getByRole('heading', { name: 'Breakout Bubble setup', exact: true }),
  ).toBeVisible({ timeout: 60_000 });

  const setUpButton = page.getByRole('button', { name: 'Set up demo', exact: true });
  await expect(setUpButton).toBeEnabled({ timeout: 30_000 });

  await setUpButton.click();
  await expect(
    page.getByRole('heading', { name: 'Seeded demo scenarios', exact: true }),
  ).toBeVisible({ timeout: 90_000 });

  for (const title of scenarioTitles) {
    await expect(page.getByText(title, { exact: true })).toBeVisible();
  }
  await expect(page.getByText(/^Confluence: (connected|not-installed|error)$/)).toBeVisible();
  await expect(page.getByText(/^Active check set: /)).toBeVisible();

  const lastRunText = page.getByText(/^Last run /);
  await expect(lastRunText).toBeVisible();
  const firstRunStamp = await lastRunText.innerText();

  await expect(setUpButton).toBeEnabled({ timeout: 30_000 });
  await setUpButton.click();
  await expect(lastRunText).not.toHaveText(firstRunStamp, { timeout: 90_000 });
  await expect(setUpButton).toBeEnabled({ timeout: 30_000 });
  await expect(page.getByText('No changes made', { exact: true })).toBeVisible();
  await expect(page.getByText('unchanged', { exact: true })).toHaveCount(scenarioTitles.length);

  expect(errors).toEqual([]);
});
