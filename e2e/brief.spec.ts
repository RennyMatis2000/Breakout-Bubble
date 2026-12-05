import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openIssuePanel, required, watchAppErrors } from './site';

const ui = {
  start: 'Start a breakout',
  withSam: 'With Sam',
  brief: 'Brief',
  remove: (title: string) => `Remove ${title}`,
  approve: 'Approve brief',
  withheld: 'withheld',
  actAs: (seat: 'A' | 'B') => `Act as seat ${seat}`,
  couldSee: (name: string) => `What ${name} could see (position)`,
};

const phase = (page: Page, name: string) => page.getByText(name, { exact: true }).first();

test.beforeAll(() => {
  required('BB_SITE_URL');
  required('BB_STORAGE_STATE');
});

test('a brief item removed before approval reaches neither agent', async ({ page }) => {
  test.setTimeout(600_000);
  const errors = watchAppErrors(page);
  const workItemKey = required('BB_WORK_ITEM_KEY');
  const removed = required('BB_BRIEF_REMOVE_TITLE');
  await page.goto(`/browse/${workItemKey}`);
  await openIssuePanel(page);

  await page.getByRole('button', { name: ui.start, exact: true }).click();
  await page.getByRole('button', { name: ui.withSam, exact: true }).click();
  await expect(phase(page, 'briefing')).toBeVisible({ timeout: 60_000 });

  const items = page.getByRole('list', { name: ui.brief, exact: true }).getByRole('listitem');
  await expect(items.first()).toContainText(workItemKey);
  expect(await items.count()).toBeLessThanOrEqual(9);
  for (const item of await items.all()) {
    const withheld = await item.getByText(ui.withheld, { exact: true }).count();
    if (withheld === 0) await expect(item.getByRole('link')).toHaveCount(1);
  }
  await expect(items.getByText(ui.withheld, { exact: true }).first()).toBeVisible();

  await page.getByRole('button', { name: ui.remove(removed), exact: true }).click();
  await page.getByRole('button', { name: ui.approve, exact: true }).click();
  const revealed = phase(page, 'reviewing')
    .or(phase(page, 'escalated'))
    .or(phase(page, 'recording'))
    .or(phase(page, 'closed'));
  await expect(revealed.first()).toBeVisible({ timeout: 480_000 });

  for (const [seat, name] of [
    ['A', 'Alex'],
    ['B', 'Sam'],
  ] as const) {
    await page.getByRole('button', { name: ui.actAs(seat), exact: true }).click();
    await page.getByRole('button', { name: ui.couldSee(name), exact: true }).click();
    await expect(page.getByText(/^work_item: /).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(`page: ${removed}`, { exact: true })).toHaveCount(0);
    await expect(page.getByText(`work_item: ${removed}`, { exact: true })).toHaveCount(0);
    await expect(page.getByText(`comment: ${removed}`, { exact: true })).toHaveCount(0);
  }

  expect(errors).toEqual([]);
});
