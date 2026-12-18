import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { openIssuePanel, required, watchAppErrors } from './site';

const ui = {
  start: 'Start a breakout',
  withSam: 'With Sam',
  approve: 'Approve brief',
  heading: 'Breakout Bubble',
  checkSet: 'Active check set: echo',
  echoWarning: 'Echo warning: agents converged early',
  showLog: 'Show log',
  auditLog: 'Audit log',
  logEntries: /append-only entries in chronological/,
};

const modelTurns = ['Alex · position', 'Sam · position', 'Alex · review', 'Sam · review'] as const;
const modelTurnLabel = /^(Alex|Sam) · (position|review|answer)$/;

const header = (page: Page): Locator =>
  page
    .locator('div')
    .filter({ has: page.getByRole('heading', { name: ui.heading, exact: true }) })
    .last();

const inPhase = (page: Page, ...phases: readonly string[]): Locator => {
  const [first, ...rest] = phases.map((name) => header(page).getByText(name, { exact: true }));
  if (first === undefined) throw new Error('inPhase needs a phase');
  return rest.reduce((either, next) => either.or(next), first).first();
};

const turnRow = (page: Page, label: string): Locator =>
  page
    .locator('div')
    .filter({ has: page.getByText(label, { exact: true }) })
    .filter({ has: page.getByText(/^attempt \d+$/) })
    .last();

const logEntries = (page: Page, effect: string): Locator =>
  page.getByRole('listitem').filter({ has: page.getByText(effect, { exact: true }) });

test.beforeAll(() => {
  required('BB_SITE_URL');
  required('BB_STORAGE_STATE');
});

test('with the echo check set, matching sealed positions raise the echo warning and the review runs in devil’s-advocate mode with no extra model turn', async ({
  page,
}) => {
  test.skip(
    process.env['REPLAY_SET'] !== 'echo',
    'Runs once the app is deployed with REPLAY_SET=echo on Scenario 1’s work item; set REPLAY_SET=echo here too.',
  );
  test.setTimeout(600_000);
  const errors = watchAppErrors(page);
  const proofDir = process.env['BB_PROOF_DIR'];

  await page.goto(required('BB_ADMIN_PAGE_URL'));
  await expect(page.getByText(ui.checkSet, { exact: true })).toBeVisible({ timeout: 60_000 });

  await page.goto(`/browse/${required('BB_WORK_ITEM_KEY')}`);
  await openIssuePanel(page);
  await page.getByRole('button', { name: ui.start, exact: true }).click();
  await page.getByRole('button', { name: ui.withSam, exact: true }).click();
  await expect(inPhase(page, 'briefing')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: ui.approve, exact: true }).click();
  await expect(inPhase(page, 'escalated', 'recording', 'closed')).toBeVisible({
    timeout: 540_000,
  });

  await expect(page.getByText(ui.echoWarning, { exact: true })).toBeVisible();
  const labels = (await page.getByText(modelTurnLabel).allInnerTexts()).map((label) =>
    label.trim(),
  );
  expect(labels.sort()).toEqual([...modelTurns].sort());
  for (const label of modelTurns) {
    const row = turnRow(page, label);
    await expect(row.getByText('done', { exact: true })).toBeVisible();
    await expect(row.getByText('attempt 1', { exact: true })).toBeVisible();
    await expect(row.getByText('replay', { exact: true })).toBeVisible();
  }

  await page.getByRole('button', { name: ui.showLog, exact: true }).click();
  await expect(page.getByRole('tab', { name: ui.auditLog, exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText(ui.logEntries)).toBeVisible({ timeout: 30_000 });
  await expect(logEntries(page, 'reveal')).toHaveCount(1);
  await expect(logEntries(page, 'echo')).toHaveCount(1);

  if (proofDir !== undefined && proofDir !== '') {
    await page.screenshot({ path: `${proofDir}/echo-check.png`, fullPage: true });
  }
  expect(errors).toEqual([]);
});
