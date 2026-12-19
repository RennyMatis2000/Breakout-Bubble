import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { isAppError } from './forge-errors';

/** A variable the specs need (AGENTS.md, Verification); throws with what to set when it is missing. */
export const required = (name: string): string => {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(
      `Set ${name} to run the specs against the development site (AGENTS.md, Verification).`,
    );
  }
  return value;
};

/** Collects the app's own console and page errors, never the site's; a spec ends by expecting the list empty. */
export const watchAppErrors = (page: Page): string[] => {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && isAppError(message.location().url)) {
      errors.push(message.text());
    }
  });
  page.on('pageerror', (error) => {
    if (isAppError('', error.stack ?? '')) errors.push(error.message);
  });
  return errors;
};

/** Shows the Breakout Bubble issue panel on the open work item. Jira paints an added panel's section title, with its "More actions for Breakout Bubble" button, in the same render as the Activity heading and seconds before the app's content, so once Activity shows, that button tells an added panel from a missing one without a timed wait. A missing panel opens from the title row's "View app actions" menu, which needs focus and Enter. */
export const openIssuePanel = async (page: Page): Promise<void> => {
  await expect(page.getByRole('heading', { name: 'Activity', level: 2, exact: true })).toBeVisible({
    timeout: 60_000,
  });
  const section = page.getByRole('button', {
    name: 'More actions for Breakout Bubble',
    exact: true,
  });
  if (!(await section.isVisible())) {
    const appActions = page.getByRole('button', { name: 'View app actions', exact: true });
    await appActions.focus();
    await appActions.press('Enter');
    await expect(appActions).toHaveAttribute('aria-expanded', 'true');
    await page.getByRole('menuitem', { name: 'Breakout Bubble', exact: true }).click();
  }
  await expect(
    page.getByRole('heading', { name: 'Breakouts on this work item', exact: true }),
  ).toBeVisible({ timeout: 60_000 });
};

/** The Breakout Bubble issue panel: the region Jira names after the app's section. */
export const panel = (page: Page): Locator =>
  page.getByRole('region', { name: 'Breakout Bubble section', exact: true });

const panelHeading = (page: Page, name: string, level: 4 | 5): Locator =>
  page.getByRole('heading', { name, level, exact: true });

const sectionOf = (page: Page, heading: string): Locator =>
  panel(page)
    .locator('div')
    .filter({ has: panelHeading(page, heading, 5) })
    .filter({ has: page.getByRole('list') })
    .last();

/** The panel's header row: the "Breakout Bubble" heading with its phase, "recorded run" and live-update badges. */
export const panelHeader = (page: Page): Locator =>
  panel(page)
    .locator('div')
    .filter({ has: panelHeading(page, 'Breakout Bubble', 4) })
    .last();

/** The header's phase badge when it shows any of `phases`. The "Breakouts on this work item" list repeats phase names as buttons, so a phase is read only here. */
export const inPhase = (page: Page, ...phases: readonly string[]): Locator => {
  const [first, ...rest] = phases.map((name) => panelHeader(page).getByText(name, { exact: true }));
  if (first === undefined) throw new Error('inPhase needs a phase');
  return rest.reduce((either, next) => either.or(next), first).first();
};

/** The user picker on the Start a breakout card, a combobox named by its placeholder under the "Teammate" label. */
export const teammateField = (page: Page): Locator =>
  page.getByRole('combobox', { name: 'Search Jira users', exact: true });

/** The user picker's option for `name`; an option may show more than the display name, so it is found by the name's exact text. */
export const teammateOption = (page: Page, name: string): Locator =>
  page.getByRole('option').filter({ has: page.getByText(name, { exact: true }) });

/** The brief's items: the unnamed list under the "Brief" heading. */
export const briefList = (page: Page): Locator => sectionOf(page, 'Brief').getByRole('list');

/** The cross-review gaps: the unnamed list under the "Gaps" heading. */
export const gapList = (page: Page): Locator => sectionOf(page, 'Gaps').getByRole('list');

/** The audit log's entries, in the "Audit log" tab that Show log opens. */
export const auditLog = (page: Page): Locator =>
  panel(page).getByRole('tabpanel', { name: 'Audit log', exact: true }).getByRole('list');

/** The selector buttons under "Breakouts on this work item", each named by its breakout's phase. */
export const breakoutButtons = (page: Page, phase: string): Locator =>
  panel(page)
    .locator('div')
    .filter({ has: panelHeading(page, 'Breakouts on this work item', 5) })
    .last()
    .getByRole('button', { name: phase, exact: true });

/** Acts as demo `seat` and decides every open decision it owns by picking `choice` and confirming. A seat switch and each decision re-render the panel, so the Pick count is read only once the panel shows the new seat (no decision marked "(you)" for the other seat) and, after each Confirm decision, one fewer Pick button. */
export const decideOpenAs = async (
  page: Page,
  seat: 'A' | 'B',
  choice: 'A' | 'B',
  names: Readonly<Record<'A' | 'B', string>> = { A: 'Alex', B: 'Sam' },
): Promise<void> => {
  const other = seat === 'A' ? 'B' : 'A';
  await page.getByRole('button', { name: `Act as seat ${seat}`, exact: true }).click();
  await expect(page.getByText(`Owner: ${names[other]} (you)`, { exact: true })).toHaveCount(0, {
    timeout: 30_000,
  });
  const pick = page.getByRole('button', { name: new RegExp(`^Pick .+ \\(${choice}\\)$`) });
  for (let open = await pick.count(); open > 0; open = await pick.count()) {
    await pick.first().click();
    await page.getByRole('button', { name: 'Confirm decision', exact: true }).first().click();
    await expect(page.getByText('Action failed', { exact: true })).toHaveCount(0);
    await expect(pick).toHaveCount(open - 1, { timeout: 60_000 });
  }
};
