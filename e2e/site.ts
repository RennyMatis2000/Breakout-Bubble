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
    if (message.type() === 'error' && isAppError(message.location().url, message.text())) {
      errors.push(message.text());
    }
  });
  page.on('pageerror', (error) => {
    if (isAppError('', `${error.message}\n${error.stack ?? ''}`)) errors.push(error.message);
  });
  return errors;
};

/** Shows the Breakout Bubble issue panel on the open work item: Jira keeps a panel once added, otherwise it opens from the title row's "View app actions" menu, which needs focus and Enter once the page has settled. */
export const openIssuePanel = async (page: Page): Promise<void> => {
  const panel = page.getByRole('heading', { name: 'Breakouts on this work item', exact: true });
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 60_000 });
  await page.waitForLoadState('networkidle');
  if (!(await panel.isVisible())) {
    const appActions = page.getByRole('button', { name: 'View app actions', exact: true });
    await appActions.focus();
    await appActions.press('Enter');
    const menuItem = page.getByRole('menuitem', { name: 'Breakout Bubble', exact: true });
    await expect(panel.or(menuItem).first()).toBeVisible({ timeout: 60_000 });
    if (await menuItem.isVisible()) await menuItem.click();
  }
  await expect(panel).toBeVisible({ timeout: 60_000 });
};
