import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import {
  briefList,
  inPhase,
  openIssuePanel,
  required,
  teammateField,
  teammateOption,
  watchAppErrors,
} from './site';

const ui = {
  start: 'Start a breakout',
  withSam: 'With Sam',
  withTeammate: 'With a teammate',
  invite: 'Invite',
  accept: 'Accept',
  approve: 'Approve brief',
  withheld: 'withheld',
  actAs: (seat: 'A' | 'B') => `Act as seat ${seat}`,
  couldSee: (name: string) => `What ${name} could see (position)`,
  card: (name: string) => `${name}: agent card present.`,
  noCard: (name: string) => `${name}: no agent card.`,
  claims: 'Claims',
};

const unset = (...names: readonly string[]): readonly string[] =>
  names.filter((name) => (process.env[name] ?? '') === '');

const skipUnlessSet = (...names: readonly string[]): void => {
  const missing = unset(...names);
  test.skip(
    missing.length > 0,
    `Set ${missing.join(', ')} to run this check on the development site (verify-breakout-bubble, personal-lens).`,
  );
};

const indexOfLine = (lines: readonly string[], kind: string, title: string): number =>
  lines.findIndex((line) => line.startsWith(`${kind}: `) && line.includes(title));

const memoryItems = 3;

const expectCardFirst = (lines: readonly string[], cardTitle: string): void => {
  expect(lines.filter((line) => line.startsWith('card: '))).toEqual([`card: ${cardTitle}`]);
  const card = indexOfLine(lines, 'card', cardTitle);
  lines
    .map((line, at) => ({ line, at }))
    .filter(({ line }) => line.startsWith('memory: '))
    .forEach(({ at }) => expect(at).toBeGreaterThan(card));
};

const expectPersonaMemory = (lines: readonly string[], historyTitles: readonly string[]): void => {
  const memory = lines.filter((line) => line.startsWith('memory: '));
  expect(memory.length).toBeGreaterThan(0);
  expect(memory.length).toBeLessThanOrEqual(memoryItems);
  const decisions = memory.flatMap((line) => line.slice('memory: '.length).split('; '));
  if (decisions.length < memoryItems) {
    for (const title of historyTitles) expect(decisions).toContain(title);
  }
};

const seenLine = /^(work_item|page|comment|card|memory): /;

const linesOf = (value: string): string[] =>
  value
    .split('|')
    .map((line) => line.trim())
    .filter((line) => line !== '');

const revealed = ['reviewing', 'escalated', 'recording', 'closed'] as const;

const phase = (page: Page, name: string) => inPhase(page, name);

const afterReveal = (page: Page) => inPhase(page, ...revealed);

const seenBy = async (page: Page, name: string): Promise<string[]> => {
  await page.getByRole('button', { name: ui.couldSee(name), exact: true }).click();
  await expect(page.getByText(/^work_item: /).first()).toBeVisible({ timeout: 30_000 });
  return page.getByText(seenLine).allInnerTexts();
};

const revealedDemo = async (page: Page): Promise<void> => {
  await page.goto(`/browse/${required('BB_WORK_ITEM_KEY')}`);
  await openIssuePanel(page);
  await page.getByRole('button', { name: ui.start, exact: true }).click();
  await page.getByRole('button', { name: ui.withSam, exact: true }).click();
  const briefing = phase(page, 'briefing');
  await expect(inPhase(page, 'briefing', ...revealed)).toBeVisible({ timeout: 60_000 });
  if (await briefing.isVisible()) {
    await page.getByRole('button', { name: ui.approve, exact: true }).click();
  }
  await expect(afterReveal(page)).toBeVisible({ timeout: 480_000 });
};

test.beforeAll(() => {
  required('BB_SITE_URL');
  required('BB_STORAGE_STATE');
});

test('each persona seat reads exactly its tagged objects, and the other persona’s private object reaches neither its brief nor its agent', async ({
  page,
}) => {
  test.setTimeout(600_000);
  const errors = watchAppErrors(page);
  const alexSees = linesOf(required('BB_ALEX_SEES'));
  const samSees = linesOf(required('BB_SAM_SEES'));
  const samPrivate = required('BB_SAM_PRIVATE_TITLE');
  const alexPrivate = required('BB_ALEX_PRIVATE_TITLE');
  await page.goto(`/browse/${required('BB_WORK_ITEM_KEY')}`);
  await openIssuePanel(page);

  await page.getByRole('button', { name: ui.start, exact: true }).click();
  await page.getByRole('button', { name: ui.withSam, exact: true }).click();
  await expect(phase(page, 'briefing')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(ui.card('Alex'), { exact: true })).toBeVisible();
  await expect(page.getByText(ui.card('Sam'), { exact: true })).toBeVisible();
  const briefItems = briefList(page).getByRole('listitem');
  await expect(briefItems.first()).toContainText(required('BB_WORK_ITEM_KEY'));
  await expect(briefItems.filter({ hasText: samPrivate })).toHaveCount(0);
  await expect(
    briefItems
      .filter({ hasText: alexPrivate })
      .filter({ hasNot: page.getByText(ui.withheld, { exact: true }) }),
  ).toHaveCount(0);

  await page.getByRole('button', { name: ui.approve, exact: true }).click();
  await expect(afterReveal(page)).toBeVisible({ timeout: 480_000 });

  await page.getByRole('button', { name: ui.actAs('A'), exact: true }).click();
  const seenByAlex = await seenBy(page, 'Alex');
  expect(seenByAlex).toEqual(expect.arrayContaining(alexSees));
  expect(seenByAlex.filter((line) => line.endsWith(`: ${samPrivate}`))).toEqual([]);
  await page.getByRole('button', { name: ui.actAs('B'), exact: true }).click();
  const seenBySam = await seenBy(page, 'Sam');
  expect(seenBySam).toEqual(expect.arrayContaining(samSees));
  expect(seenBySam.filter((line) => line.endsWith(`: ${alexPrivate}`))).toEqual([]);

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
  await teammateField(page).fill(nameB);
  await teammateOption(page, nameB).click();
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

    const items = briefList(page).getByRole('listitem');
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

test('each persona seat’s agent inputs start with its card, then its three most recent decisions, seeded history while it is among them', async ({
  page,
}) => {
  skipUnlessSet(
    'BB_WORK_ITEM_KEY',
    'BB_ALEX_CARD_TITLE',
    'BB_SAM_CARD_TITLE',
    'BB_ALEX_HISTORY_TITLES',
    'BB_SAM_HISTORY_TITLES',
  );
  test.setTimeout(600_000);
  const errors = watchAppErrors(page);
  await revealedDemo(page);
  await expect(page.getByText(ui.card('Alex'), { exact: true })).toBeVisible();
  await expect(page.getByText(ui.card('Sam'), { exact: true })).toBeVisible();

  await page.getByRole('button', { name: ui.actAs('A'), exact: true }).click();
  const seenByAlex = await seenBy(page, 'Alex');
  expectCardFirst(seenByAlex, required('BB_ALEX_CARD_TITLE'));
  expectPersonaMemory(seenByAlex, linesOf(required('BB_ALEX_HISTORY_TITLES')));
  await page.getByRole('button', { name: ui.actAs('B'), exact: true }).click();
  const seenBySam = await seenBy(page, 'Sam');
  expectCardFirst(seenBySam, required('BB_SAM_CARD_TITLE'));
  expectPersonaMemory(seenBySam, linesOf(required('BB_SAM_HISTORY_TITLES')));

  expect(errors).toEqual([]);
});

test('a decision Alex made in a closed demo breakout is in his memory in the next breakout', async ({
  page,
}) => {
  skipUnlessSet('BB_WORK_ITEM_KEY', 'BB_CLOSED_DECISION_TITLE');
  test.setTimeout(600_000);
  const errors = watchAppErrors(page);
  await revealedDemo(page);
  await page.getByRole('button', { name: ui.actAs('A'), exact: true }).click();
  const seen = await seenBy(page, 'Alex');
  expect(indexOfLine(seen, 'memory', required('BB_CLOSED_DECISION_TITLE'))).toBeGreaterThan(-1);
  expect(errors).toEqual([]);
});

test('a real account without an agent card sees the no-card line, and one with a card sees it first', async ({
  page,
  browser,
}) => {
  skipUnlessSet(
    'BB_CARD_WORK_ITEM_KEY',
    'BB_ACCOUNT_A_NAME',
    'BB_ACCOUNT_B_NAME',
    'BB_STORAGE_STATE_B',
    'BB_ACCOUNT_B_CARD_TITLE',
  );
  test.setTimeout(600_000);
  const errors = watchAppErrors(page);
  const workItemKey = required('BB_CARD_WORK_ITEM_KEY');
  const nameA = required('BB_ACCOUNT_A_NAME');
  const nameB = required('BB_ACCOUNT_B_NAME');
  const cardB = required('BB_ACCOUNT_B_CARD_TITLE');
  await page.goto(`/browse/${workItemKey}`);
  await openIssuePanel(page);
  await page.getByRole('button', { name: ui.start, exact: true }).click();
  await page.getByRole('button', { name: ui.withTeammate, exact: true }).click();
  await teammateField(page).fill(nameB);
  await teammateOption(page, nameB).click();
  await page.getByRole('button', { name: ui.invite, exact: true }).click();
  await expect(phase(page, 'invited')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(ui.noCard(nameA), { exact: true })).toBeVisible();

  const asB = await browser.newContext({ storageState: required('BB_STORAGE_STATE_B') });
  try {
    const pageB = await asB.newPage();
    const errorsB = watchAppErrors(pageB);
    await pageB.goto(`/browse/${workItemKey}`);
    await openIssuePanel(pageB);
    await pageB.getByRole('button', { name: ui.accept, exact: true }).click();
    await expect(phase(page, 'briefing')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(ui.card(nameB), { exact: true })).toBeVisible();
    await page.getByRole('button', { name: ui.approve, exact: true }).click();
    await expect(afterReveal(page)).toBeVisible({ timeout: 480_000 });
    await expect(afterReveal(pageB)).toBeVisible({ timeout: 60_000 });

    expectCardFirst(await seenBy(pageB, nameB), cardB);
    expect((await seenBy(page, nameA)).filter((line) => line.startsWith('card: '))).toEqual([]);
    expect(errorsB).toEqual([]);
  } finally {
    await asB.close();
  }

  expect(errors).toEqual([]);
});

test('with the held-memory check set, Alex’s claims citing his card and a decision made without Sam reach Sam only as withheld', async ({
  page,
}) => {
  test.skip(
    process.env['REPLAY_SET'] !== 'held-memory',
    'Runs once the app is deployed with REPLAY_SET=held-memory; set REPLAY_SET=held-memory here too.',
  );
  skipUnlessSet('BB_WORK_ITEM_KEY', 'BB_ALEX_CARD_TITLE', 'BB_ALEX_SOLO_HISTORY_TITLE');
  test.setTimeout(600_000);
  const errors = watchAppErrors(page);
  await page.goto(required('BB_ADMIN_PAGE_URL'));
  await expect(page.getByText('held-memory', { exact: false }).first()).toBeVisible({
    timeout: 60_000,
  });
  await revealedDemo(page);

  await page.getByRole('button', { name: ui.actAs('B'), exact: true }).click();
  const claims = page.getByRole('list', { name: ui.claims, exact: true }).getByRole('listitem');
  await expect(claims.getByText(ui.withheld, { exact: true }).first()).toBeVisible();
  for (const title of [required('BB_ALEX_CARD_TITLE'), required('BB_ALEX_SOLO_HISTORY_TITLE')]) {
    await expect(page.getByText(title, { exact: false })).toHaveCount(0);
  }

  expect(errors).toEqual([]);
});
