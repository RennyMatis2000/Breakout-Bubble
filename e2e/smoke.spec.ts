import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const required = (name: string): string => {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(
      `Set ${name} to run the smoke spec against the development site (AGENTS.md, Verification).`,
    );
  }
  return value;
};

const forgeError = /forge|bridge|atlassian-dev\.net|breakout/i;

const watchForgeErrors = (page: Page): string[] => {
  const errors: string[] = [];
  page.on('console', (message) => {
    const where = `${message.text()} ${message.location().url}`;
    if (message.type() === 'error' && forgeError.test(where)) errors.push(message.text());
  });
  page.on('pageerror', (error) => {
    if (forgeError.test(`${error.message} ${error.stack ?? ''}`)) errors.push(error.message);
  });
  return errors;
};

test.beforeAll(() => {
  required('BB_SITE_URL');
  required('BB_STORAGE_STATE');
});

test('the issue panel renders the scripted phases', async ({ page }) => {
  const errors = watchForgeErrors(page);
  await page.goto(`/browse/${required('BB_WORK_ITEM_KEY')}`);

  const panel = page.getByRole('heading', { name: 'Breakouts on this work item' });
  const opener = page.getByRole('button', { name: 'Breakout Bubble' }).first();
  await expect(panel.or(opener)).toBeVisible({ timeout: 60_000 });
  if (!(await panel.isVisible())) await opener.click();
  await expect(panel).toBeVisible({ timeout: 60_000 });

  await page.getByRole('button', { name: 'briefing', exact: true }).click();
  await expect(page.getByText('Brief: 4 items, 1 withheld.')).toBeVisible();
  await page.getByRole('button', { name: 'escalated', exact: true }).click();
  await expect(page.getByText('Decisions: 2, 1 open.')).toBeVisible();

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
  const errors = watchForgeErrors(page);
  await page.goto(required('BB_ADMIN_PAGE_URL'));

  await expect(page.getByRole('heading', { name: 'Breakout Bubble setup' })).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByRole('button', { name: 'Set up demo' })).toBeVisible();

  expect(errors).toEqual([]);
});
