import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { openIssuePanel, required, watchAppErrors } from './site';

const ui = {
  start: 'Start a breakout',
  withSam: 'With Sam',
  approve: 'Approve brief',
  heading: 'Breakout Bubble',
  checkConnectivity: 'Check connectivity',
  routesTable: 'Model route connectivity',
  noCheckSet: 'Active check set: none',
  checkSet: (name: string) => `Active check set: ${name}`,
  waitingQuota: 'Waiting for free daily model quota',
  watchReplay: 'Watch a recorded run',
  recordedRun: 'This is a recorded run.',
  actAs: (seat: 'A' | 'B') => `Act as seat ${seat}`,
  confirm: 'Confirm decision',
  actionFailed: 'Action failed',
};

const freeRoutes = ['cloudflare', 'groq'] as const;
const modelTurnLabel = /^(Alex|Sam) · (position|review|answer)$/;
const attemptText = /^attempt \d+$/;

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
    .filter({ has: page.getByText(attemptText) })
    .last();

const modelTurnLabels = async (page: Page): Promise<string[]> =>
  (await page.getByText(modelTurnLabel).allInnerTexts()).map((label) => label.trim());

const openScenarioOne = async (page: Page): Promise<void> => {
  await page.goto(`/browse/${required('BB_WORK_ITEM_KEY')}`);
  await openIssuePanel(page);
  await page.getByRole('button', { name: ui.start, exact: true }).click();
  await page.getByRole('button', { name: ui.withSam, exact: true }).click();
  await expect(inPhase(page, 'briefing')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: ui.approve, exact: true }).click();
};

const decideEverything = async (page: Page): Promise<void> => {
  for (const seat of ['A', 'B'] as const) {
    await page.getByRole('button', { name: ui.actAs(seat), exact: true }).click();
    const pick = page.getByRole('button', { name: /^Pick .+ \(A\)$/ });
    for (let open = await pick.count(); open > 0; open = await pick.count()) {
      await pick.first().click();
      await page.getByRole('button', { name: ui.confirm, exact: true }).first().click();
      await expect(page.getByText(ui.actionFailed, { exact: true })).toHaveCount(0);
      await expect(pick).toHaveCount(open - 1, { timeout: 30_000 });
    }
  }
};

const screenshot = async (page: Page, name: string): Promise<void> => {
  const proofDir = process.env['BB_PROOF_DIR'];
  if (proofDir !== undefined && proofDir !== '') {
    await page.screenshot({ path: `${proofDir}/${name}.png`, fullPage: true });
  }
};

test.beforeAll(() => {
  required('BB_SITE_URL');
  required('BB_STORAGE_STATE');
});

test('every turn of a live demo breakout runs on Cloudflare or Groq, the only routes setup reports', async ({
  page,
}) => {
  test.skip(
    (process.env['REPLAY_SET'] ?? '') !== '' || process.env['BB_QUOTA_SPENT'] === 'true',
    'Runs on the live routes: deploy with REPLAY_SET unset and today’s free quota left, and leave REPLAY_SET and BB_QUOTA_SPENT unset here.',
  );
  test.setTimeout(600_000);
  const errors = watchAppErrors(page);

  await page.goto(required('BB_ADMIN_PAGE_URL'));
  await page.getByRole('button', { name: ui.checkConnectivity, exact: true }).click();
  await expect(page.getByText(/^Checked at /)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(ui.noCheckSet, { exact: true })).toBeVisible();
  const routeRows = page
    .getByRole('table', { name: ui.routesTable, exact: true })
    .getByRole('row')
    .filter({ has: page.getByRole('cell') });
  const routeIds = await Promise.all(
    (await routeRows.all()).map(async (row) =>
      (await row.getByRole('cell').nth(1).innerText()).trim(),
    ),
  );
  expect(routeIds.sort()).toEqual([...freeRoutes].sort());

  await openScenarioOne(page);
  await expect(inPhase(page, 'escalated', 'recording', 'closed')).toBeVisible({
    timeout: 540_000,
  });
  const labels = await modelTurnLabels(page);
  for (const turn of ['Alex · position', 'Sam · position', 'Alex · review', 'Sam · review']) {
    expect(labels).toContain(turn);
  }
  for (const label of labels) {
    const row = turnRow(page, label);
    await expect(row.getByText('done', { exact: true })).toBeVisible();
    await expect(row.getByText(/^attempt [12]$/)).toBeVisible();
    await expect(
      row
        .getByText(freeRoutes[0], { exact: true })
        .or(row.getByText(freeRoutes[1], { exact: true })),
    ).toHaveCount(1);
    await expect(row.getByText('replay', { exact: true })).toHaveCount(0);
  }

  await screenshot(page, 'model-adapter-live-routes');
  expect(errors).toEqual([]);
});

test('with the invalid-position check set, each schema-invalid position retries once and then fails', async ({
  page,
}) => {
  test.skip(
    process.env['REPLAY_SET'] !== 'invalid-position',
    'Runs once the app is deployed with REPLAY_SET=invalid-position; set REPLAY_SET=invalid-position here too.',
  );
  test.setTimeout(300_000);
  const errors = watchAppErrors(page);
  await page.goto(required('BB_ADMIN_PAGE_URL'));
  await expect(page.getByText(ui.checkSet('invalid-position'), { exact: true })).toBeVisible({
    timeout: 60_000,
  });

  await openScenarioOne(page);
  for (const label of ['Alex · position', 'Sam · position']) {
    const row = turnRow(page, label);
    await expect(row.getByText('failed', { exact: true })).toBeVisible({ timeout: 240_000 });
    await expect(row.getByText('attempt 2', { exact: true })).toBeVisible();
    await expect(row.getByText(/^\(reply:.+\)$/)).toBeVisible();
  }
  await expect(inPhase(page, 'sealing')).toBeVisible();

  await screenshot(page, 'model-adapter-invalid-position');
  expect(errors).toEqual([]);
});

test('with today’s free quota spent, a recorded run closes the breakout on the replay route alone', async ({
  page,
}) => {
  test.skip(
    process.env['BB_QUOTA_SPENT'] !== 'true' || (process.env['REPLAY_SET'] ?? '') !== '',
    'Runs once both free routes report today’s quota spent and REPLAY_SET is unset (verify-breakout-bubble, model-adapter, PR-23); then set BB_QUOTA_SPENT=true here.',
  );
  test.setTimeout(600_000);
  const errors = watchAppErrors(page);

  await openScenarioOne(page);
  await expect(page.getByText(ui.waitingQuota, { exact: true })).toBeVisible({
    timeout: 240_000,
  });
  await page.getByRole('button', { name: ui.watchReplay, exact: true }).click();
  await expect(page.getByText(ui.recordedRun, { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(header(page).getByText('recorded run', { exact: true })).toBeVisible();

  await expect(inPhase(page, 'escalated', 'recording', 'closed')).toBeVisible({
    timeout: 300_000,
  });
  await decideEverything(page);
  await expect(inPhase(page, 'closed')).toBeVisible({ timeout: 120_000 });

  const labels = await modelTurnLabels(page);
  for (const turn of ['Alex · position', 'Sam · position', 'Alex · review', 'Sam · review']) {
    expect(labels).toContain(turn);
  }
  for (const label of labels) {
    const row = turnRow(page, label);
    await expect(row.getByText('done', { exact: true })).toBeVisible();
    await expect(row.getByText('replay', { exact: true })).toBeVisible();
    for (const route of freeRoutes) {
      await expect(row.getByText(route, { exact: true })).toHaveCount(0);
    }
  }

  await screenshot(page, 'model-adapter-recorded-run');
  expect(errors).toEqual([]);
});
