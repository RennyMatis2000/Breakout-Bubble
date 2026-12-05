import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openIssuePanel, required, watchAppErrors } from './site';

const ui = {
  start: 'Start a breakout',
  withSam: 'With Sam',
  withTeammate: 'With a teammate',
  teammate: 'Teammate',
  invite: 'Invite',
  accept: 'Accept',
  approve: 'Approve brief',
  brief: 'Brief',
  withheld: 'withheld',
  actAs: (seat: 'A' | 'B') => `Act as seat ${seat}`,
  couldSee: (name: string) => `What ${name} could see (position)`,
  card: (name: string) => `${name}: agent card present.`,
};

const seenLine = /^(work_item|page|comment|card|memory): /;

const linesOf = (value: string): string[] =>
  value
    .split('|')
    .map((line) => line.trim())
    .filter((line) => line !== '');

const phase = (page: Page, name: string) => page.getByText(name, { exact: true }).first();

const afterReveal = (page: Page) =>
  phase(page, 'reviewing')
    .or(phase(page, 'escalated'))
    .or(phase(page, 'recording'))
    .or(phase(page, 'closed'))
    .first();

const seenBy = async (page: Page, name: string): Promise<string[]> => {
  await page.getByRole('button', { name: ui.couldSee(name), exact: true }).click();
  await expect(page.getByText(/^work_item: /).first()).toBeVisible({ timeout: 30_000 });
  return page.getByText(seenLine).allInnerTexts();
};

test.beforeAll(() => {
  required('BB_SITE_URL');
  required('BB_STORAGE_STATE');
});

test('each persona seat reads exactly its tagged objects and sees the other persona’s private object only as withheld', async ({
  page,
}) => {
  test.setTimeout(600_000);
  const errors = watchAppErrors(page);
  const alexSees = linesOf(required('BB_ALEX_SEES'));
  const samSees = linesOf(required('BB_SAM_SEES'));
  const samPrivate = required('BB_SAM_PRIVATE_TITLE');
  await page.goto(`/browse/${required('BB_WORK_ITEM_KEY')}`);
  await openIssuePanel(page);

  await page.getByRole('button', { name: ui.start, exact: true }).click();
  await page.getByRole('button', { name: ui.withSam, exact: true }).click();
  await expect(phase(page, 'briefing')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(ui.card('Alex'), { exact: true })).toBeVisible();
  await expect(page.getByText(ui.card('Sam'), { exact: true })).toBeVisible();
  const privateItem = page
    .getByRole('list', { name: ui.brief, exact: true })
    .getByRole('listitem')
    .filter({ hasText: samPrivate });
  await expect(privateItem.getByText(ui.withheld, { exact: true })).toBeVisible();

  await page.getByRole('button', { name: ui.approve, exact: true }).click();
  await expect(afterReveal(page)).toBeVisible({ timeout: 480_000 });

  await page.getByRole('button', { name: ui.actAs('A'), exact: true }).click();
  const seenByAlex = await seenBy(page, 'Alex');
  expect(seenByAlex).toEqual(expect.arrayContaining(alexSees));
  expect(seenByAlex.filter((line) => line.endsWith(`: ${samPrivate}`))).toEqual([]);
  await page.getByRole('button', { name: ui.actAs('B'), exact: true }).click();
  expect(await seenBy(page, 'Sam')).toEqual(expect.arrayContaining(samSees));

  expect(errors).toEqual([]);
});

test('two accounts each read only what they can, and the restricted objects reach the brief only as withheld', async ({
  page,
  browser,
}) => {
  test.setTimeout(600_000);
  const errors = watchAppErrors(page);
  const workItemKey = required('BB_REAL_WORK_ITEM_KEY');
  const restricted = linesOf(required('BB_RESTRICTED_TITLES'));
  const nameA = required('BB_ACCOUNT_A_NAME');
  const nameB = required('BB_ACCOUNT_B_NAME');
  await page.goto(`/browse/${workItemKey}`);
  await openIssuePanel(page);
  await page.getByRole('button', { name: ui.start, exact: true }).click();
  await page.getByRole('button', { name: ui.withTeammate, exact: true }).click();
  await page.getByRole('textbox', { name: ui.teammate, exact: true }).fill(nameB);
  await page.getByRole('option', { name: nameB, exact: true }).click();
  await page.getByRole('button', { name: ui.invite, exact: true }).click();
  await expect(phase(page, 'invited')).toBeVisible({ timeout: 60_000 });

  const asB = await browser.newContext({ storageState: required('BB_STORAGE_STATE_B') });
  try {
    const pageB = await asB.newPage();
    const errorsB = watchAppErrors(pageB);
    await pageB.goto(`/browse/${workItemKey}`);
    await openIssuePanel(pageB);
    await pageB.getByRole('button', { name: ui.accept, exact: true }).click();
    await expect(phase(page, 'briefing')).toBeVisible({ timeout: 60_000 });

    const items = page.getByRole('list', { name: ui.brief, exact: true }).getByRole('listitem');
    for (const title of restricted) {
      await expect(
        items.filter({ hasText: title }).getByText(ui.withheld, { exact: true }),
      ).toBeVisible();
    }
    await page.getByRole('button', { name: ui.approve, exact: true }).click();
    await expect(afterReveal(page)).toBeVisible({ timeout: 480_000 });
    await expect(afterReveal(pageB)).toBeVisible({ timeout: 60_000 });

    const seenByA = await seenBy(page, nameA);
    for (const title of restricted) {
      expect(seenByA.some((line) => line.endsWith(`: ${title}`))).toBe(true);
    }
    const seenByB = await seenBy(pageB, nameB);
    for (const title of restricted) {
      expect(seenByB.filter((line) => line.includes(title))).toEqual([]);
    }
    expect(errorsB).toEqual([]);
  } finally {
    await asB.close();
  }

  expect(errors).toEqual([]);
});
