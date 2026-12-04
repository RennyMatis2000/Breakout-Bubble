import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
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
