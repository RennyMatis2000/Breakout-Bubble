import { expect, test } from '@playwright/test';
import type { Browser, Locator, Page } from '@playwright/test';
import { openIssuePanel, required, watchAppErrors } from './site';

const ui = {
  start: 'Start a breakout',
  withTeammate: 'With a teammate',
  teammate: 'Teammate',
  invite: 'Invite',
  accept: 'Accept',
  approve: 'Approve brief',
  heading: 'Breakout Bubble',
  couldSee: (name: string) => `What ${name} could see (position)`,
};

const seenLine = /^(work_item|page|comment|card|memory): /;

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

const afterReveal = (page: Page): Locator =>
  inPhase(page, 'reviewing', 'escalated', 'recording', 'closed');

const skipUnless = (mode: 'on' | 'off', ...names: readonly string[]): void => {
  const missing = names.filter((name) => (process.env[name] ?? '') === '');
  test.skip(
    process.env['BB_TWG_LENS'] !== mode || missing.length > 0,
    `Runs with Teamwork Graph ${mode === 'on' ? 'on (TWG_LENS_QUERY_KEY set and both graph scopes approved)' : 'off (TWG_LENS_QUERY_KEY unset)'} on the deployed app; set BB_TWG_LENS=${mode}${missing.length > 0 ? ` and ${missing.join(', ')}` : ''} here (verify-breakout-bubble, teamwork-graph-lens).`,
  );
};

const seenBy = async (page: Page, name: string): Promise<string[]> => {
  await page.getByRole('button', { name: ui.couldSee(name), exact: true }).click();
  await expect(page.getByText(/^work_item: /).first()).toBeVisible({ timeout: 30_000 });
  return (await page.getByText(seenLine).allInnerTexts()).map((line) => line.trim());
};

const realBreakoutLens = async (page: Page, browser: Browser): Promise<string[]> => {
  const workItemKey = required('BB_WORK_ITEM_KEY');
  const nameA = required('BB_ACCOUNT_A_NAME');
  const nameB = required('BB_ACCOUNT_B_NAME');
  await page.goto(`/browse/${workItemKey}`);
  await openIssuePanel(page);
  await page.getByRole('button', { name: ui.start, exact: true }).click();
  await page.getByRole('button', { name: ui.withTeammate, exact: true }).click();
  await page.getByRole('textbox', { name: ui.teammate, exact: true }).fill(nameB);
  await page.getByRole('option', { name: nameB, exact: true }).click();
  await page.getByRole('button', { name: ui.invite, exact: true }).click();
  await expect(inPhase(page, 'invited')).toBeVisible({ timeout: 60_000 });

  const asB = await browser.newContext({ storageState: required('BB_STORAGE_STATE_B') });
  try {
    const pageB = await asB.newPage();
    const errorsB = watchAppErrors(pageB);
    await pageB.goto(`/browse/${workItemKey}`);
    await openIssuePanel(pageB);
    await pageB.getByRole('button', { name: ui.accept, exact: true }).click();
    await expect(inPhase(page, 'briefing')).toBeVisible({ timeout: 60_000 });
    await page.getByRole('button', { name: ui.approve, exact: true }).click();
    await expect(afterReveal(page)).toBeVisible({ timeout: 480_000 });
    await expect(afterReveal(pageB)).toBeVisible({ timeout: 60_000 });
    expect(errorsB).toEqual([]);
  } finally {
    await asB.close();
  }
  return seenBy(page, nameA);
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

test('with Teamwork Graph on, a work item linked only in the graph joins the initiator’s lens under its REST title', async ({
  page,
  browser,
}) => {
  skipUnless(
    'on',
    'BB_ACCOUNT_A_NAME',
    'BB_ACCOUNT_B_NAME',
    'BB_STORAGE_STATE_B',
    'BB_TWG_ONLY_TITLE',
  );
  test.setTimeout(600_000);
  const errors = watchAppErrors(page);
  const graphOnly = `work_item: ${required('BB_TWG_ONLY_TITLE')}`;

  const seen = await realBreakoutLens(page, browser);
  expect(seen.filter((line) => line === graphOnly)).toHaveLength(1);
  expect(seen.filter((line) => line !== graphOnly).length).toBeGreaterThan(0);

  await screenshot(page, 'teamwork-graph-lens-on');
  expect(errors).toEqual([]);
});

test('with Teamwork Graph off, the lens read completes from REST alone with no app error', async ({
  page,
  browser,
}) => {
  skipUnless('off', 'BB_ACCOUNT_A_NAME', 'BB_ACCOUNT_B_NAME', 'BB_STORAGE_STATE_B');
  test.setTimeout(600_000);
  const errors = watchAppErrors(page);
  const graphOnlyTitle = process.env['BB_TWG_ONLY_TITLE'] ?? '';

  const seen = await realBreakoutLens(page, browser);
  expect(seen.length).toBeGreaterThan(0);
  if (graphOnlyTitle !== '') {
    expect(seen).not.toContain(`work_item: ${graphOnlyTitle}`);
  }

  await screenshot(page, 'teamwork-graph-lens-off');
  expect(errors).toEqual([]);
});
