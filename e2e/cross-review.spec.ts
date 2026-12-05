import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openIssuePanel, required, watchAppErrors } from './site';

const ui = {
  start: 'Start a breakout',
  withSam: 'With Sam',
  approve: 'Approve brief',
  gaps: 'Gaps',
  caughtBy: (name: string) => `caught by ${name}`,
  withheld: 'withheld',
  showLog: 'Show log',
  log: 'Log',
  actAs: (seat: 'A' | 'B') => `Act as seat ${seat}`,
};

const phase = (page: Page, name: string) => page.getByText(name, { exact: true }).first();

const afterReview = (page: Page) =>
  phase(page, 'escalated').or(phase(page, 'recording')).or(phase(page, 'closed')).first();

const runScenarioOne = async (page: Page): Promise<void> => {
  await page.goto(`/browse/${required('BB_WORK_ITEM_KEY')}`);
  await openIssuePanel(page);
  await page.getByRole('button', { name: ui.start, exact: true }).click();
  await page.getByRole('button', { name: ui.withSam, exact: true }).click();
  await expect(phase(page, 'briefing')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: ui.approve, exact: true }).click();
  await expect(afterReview(page)).toBeVisible({ timeout: 540_000 });
};

const gapsOf = (page: Page) =>
  page.getByRole('list', { name: ui.gaps, exact: true }).getByRole('listitem');

test.beforeAll(() => {
  required('BB_SITE_URL');
  required('BB_STORAGE_STATE');
});

test('both seats’ cited gaps carry their raiser once the reviews are done, on the live routes', async ({
  page,
}) => {
  test.setTimeout(600_000);
  const errors = watchAppErrors(page);
  await runScenarioOne(page);
  for (const seat of ['A', 'B'] as const) {
    await page.getByRole('button', { name: ui.actAs(seat), exact: true }).click();
    const gaps = gapsOf(page);
    await expect(gaps.first()).toBeVisible();
    for (const gap of await gaps.all()) {
      if ((await gap.getByText(ui.withheld, { exact: true }).count()) > 0) continue;
      await expect(
        gap
          .getByText(ui.caughtBy('Alex'), { exact: true })
          .or(gap.getByText(ui.caughtBy('Sam'), { exact: true })),
      ).toHaveCount(1);
    }
  }
  expect(errors).toEqual([]);
});

test('with the held-gap check set, Sam’s gap citing his private cost sheet reaches Alex only as withheld', async ({
  page,
}) => {
  test.skip(
    process.env['REPLAY_SET'] !== 'held-gap',
    'Runs once the app is deployed with REPLAY_SET=held-gap; set REPLAY_SET=held-gap here too.',
  );
  test.setTimeout(600_000);
  const errors = watchAppErrors(page);
  const costSheet = required('BB_SAM_COST_SHEET_TITLE');
  await page.goto(required('BB_ADMIN_PAGE_URL'));
  await expect(page.getByText('held-gap', { exact: false }).first()).toBeVisible({
    timeout: 60_000,
  });
  await runScenarioOne(page);

  await page.getByRole('button', { name: ui.actAs('B'), exact: true }).click();
  const samsGap = gapsOf(page).filter({ hasText: costSheet });
  await expect(samsGap.getByText(ui.caughtBy('Sam'), { exact: true })).toBeVisible();

  await page.getByRole('button', { name: ui.actAs('A'), exact: true }).click();
  await expect(gapsOf(page).getByText(ui.withheld, { exact: true }).first()).toBeVisible();
  await expect(gapsOf(page).filter({ hasText: costSheet })).toHaveCount(0);
  await page.getByRole('button', { name: ui.showLog, exact: true }).click();
  await expect(
    page.getByRole('list', { name: ui.log, exact: true }).filter({ hasText: costSheet }),
  ).toHaveCount(0);

  expect(errors).toEqual([]);
});
