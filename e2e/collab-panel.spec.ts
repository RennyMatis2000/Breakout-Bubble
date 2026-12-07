import { expect, test } from '@playwright/test';
import { openIssuePanel, required, watchAppErrors } from './site';

test.beforeAll(() => {
  required('BB_SITE_URL');
  required('BB_STORAGE_STATE');
});

test('demo breakout switches between Alex and Sam and advances live via Realtime without reload', async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);
  const errors = watchAppErrors(page);
  const workItemKey = required('BB_WORK_ITEM_KEY');
  const proofDir = process.env['BB_PROOF_DIR'];

  await page.goto(`/browse/${workItemKey}`);
  await openIssuePanel(page);

  await page.getByRole('button', { name: 'Start a breakout', exact: true }).click();
  await page.getByRole('button', { name: 'With Sam', exact: true }).click();
  await expect(page.getByText('briefing', { exact: true }).first()).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByText('live', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Alex: agent card present.', { exact: true })).toBeVisible();
  await expect(page.getByText('Sam: agent card present.', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Act as seat B', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Approve brief', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Act as seat A', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Approve brief', exact: true })).toBeVisible();

  const watcher = await context.newPage();
  const watcherErrors = watchAppErrors(watcher);
  try {
    await watcher.goto(`/browse/${workItemKey}`);
    await openIssuePanel(watcher);
    await expect(watcher.getByText('briefing', { exact: true }).first()).toBeVisible({
      timeout: 60_000,
    });
    await expect(watcher.getByText('live', { exact: true }).first()).toBeVisible({
      timeout: 30_000,
    });

    await page.getByRole('button', { name: 'Approve brief', exact: true }).click();
    const afterBriefing = (target: typeof page) =>
      target
        .getByText('sealing', { exact: true })
        .or(target.getByText('reviewing', { exact: true }))
        .or(target.getByText('escalated', { exact: true }))
        .or(target.getByText('recording', { exact: true }))
        .or(target.getByText('closed', { exact: true }))
        .first();

    await expect(afterBriefing(page)).toBeVisible({ timeout: 60_000 });
    await expect(afterBriefing(watcher)).toBeVisible({ timeout: 60_000 });

    if (proofDir !== undefined && proofDir !== '') {
      await watcher.screenshot({ path: `${proofDir}/collab-panel-realtime.png`, fullPage: true });
    }
    expect(watcherErrors).toEqual([]);
  } finally {
    await watcher.close();
  }

  expect(errors).toEqual([]);
});

test('two real accounts see only their own seat actions with no persona switcher', async ({
  page,
  browser,
}) => {
  const workItemKey = process.env['BB_REAL_WORK_ITEM_KEY'] ?? '';
  const nameB = process.env['BB_ACCOUNT_B_NAME'] ?? '';
  const stateB = process.env['BB_STORAGE_STATE_B'] ?? '';
  test.skip(
    workItemKey === '' || nameB === '' || stateB === '',
    'Set BB_REAL_WORK_ITEM_KEY, BB_ACCOUNT_B_NAME and BB_STORAGE_STATE_B to run the two-account panel check.',
  );

  test.setTimeout(180_000);
  const errors = watchAppErrors(page);
  await page.goto(`/browse/${workItemKey}`);
  await openIssuePanel(page);

  await page.getByRole('button', { name: 'Start a breakout', exact: true }).click();
  await page.getByRole('button', { name: 'With a teammate', exact: true }).click();
  await page.getByRole('textbox', { name: 'Teammate', exact: true }).fill(nameB);
  await page.getByRole('option', { name: nameB, exact: true }).click();
  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(page.getByText('invited', { exact: true }).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Act as seat A', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Accept', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Withdraw', exact: true })).toBeVisible();

  const asB = await browser.newContext({ storageState: stateB });
  try {
    const pageB = await asB.newPage();
    const errorsB = watchAppErrors(pageB);
    await pageB.goto(`/browse/${workItemKey}`);
    await openIssuePanel(pageB);
    await expect(pageB.getByText('invited', { exact: true }).first()).toBeVisible({
      timeout: 60_000,
    });
    await expect(pageB.getByRole('button', { name: 'Act as seat B', exact: true })).toHaveCount(0);
    await expect(pageB.getByRole('button', { name: 'Withdraw', exact: true })).toHaveCount(0);
    await expect(pageB.getByRole('button', { name: 'Accept', exact: true })).toBeVisible();
    await expect(pageB.getByRole('button', { name: 'Decline', exact: true })).toBeVisible();
    await pageB.getByRole('button', { name: 'Accept', exact: true }).click();
    await expect(page.getByText('briefing', { exact: true }).first()).toBeVisible({
      timeout: 60_000,
    });
    expect(errorsB).toEqual([]);
  } finally {
    await asB.close();
  }

  expect(errors).toEqual([]);
});
