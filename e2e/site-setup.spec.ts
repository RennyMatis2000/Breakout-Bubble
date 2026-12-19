import { expect, test } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';
import { required, watchAppErrors } from './site';

const expectedScenarios = [
  { id: 'settings-sync', title: 'Settings sync' },
  { id: 'api-v1-retirement', title: 'Retiring API v1' },
  { id: 'release-go-no-go', title: 'Release go/no-go' },
] as const;

const expectedCardTitles = [
  "Alex's agent card",
  "Sam's agent card",
  "Alex's agent card (Retiring API v1)",
  "Sam's agent card (Retiring API v1)",
  "Alex's agent card (Release go/no-go)",
  "Sam's agent card (Release go/no-go)",
] as const;

const expectedRoutes = [
  { id: 'cloudflare', name: 'Cloudflare Workers AI (primary)' },
  { id: 'groq', name: 'Groq (fallback)' },
] as const;

const issueKeyPattern = /^[A-Z][A-Z0-9_]*-\d+$/;
const objectsPerScenario = '10';
const maxCqlPages = 10;

interface CqlSearchPage {
  readonly results?: readonly { readonly id?: unknown; readonly title?: unknown }[];
  readonly _links?: { readonly next?: unknown };
}

const readScenarioRow = async (
  page: Page,
  scenarioId: string,
  title: string,
): Promise<{
  readonly workItemKey: string;
  readonly created: string;
  readonly existing: string;
  readonly badge: string;
}> => {
  const row = page.getByRole('row').filter({ has: page.getByText(scenarioId, { exact: true }) });
  await expect(row).toHaveCount(1);
  await expect(row.getByText(title, { exact: true })).toBeVisible();
  const cells = row.getByRole('cell');
  await expect(cells).toHaveCount(5);
  return {
    workItemKey: (await cells.nth(1).innerText()).trim(),
    created: (await cells.nth(2).innerText()).trim(),
    existing: (await cells.nth(3).innerText()).trim(),
    badge: (await cells.nth(4).innerText()).trim(),
  };
};

const readLabelledCardIds = async (
  request: APIRequestContext,
  siteUrl: string,
): Promise<ReadonlyMap<string, string>> => {
  const cleanSite = siteUrl.replace(/\/+$/, '');
  const byTitle = new Map<string, string[]>();
  let cursor: string | null = null;
  for (let page = 0; page < maxCqlPages; page += 1) {
    const query = new URLSearchParams({
      cql: 'type = page and label = "breakout-bubble-card"',
      limit: '100',
      ...(cursor === null ? {} : { cursor }),
    });
    const response = await request.get(`${cleanSite}/wiki/rest/api/content/search?${query}`, {
      headers: { Accept: 'application/json' },
    });
    expect(response.ok()).toBe(true);
    const body = (await response.json()) as CqlSearchPage;
    for (const item of body.results ?? []) {
      if (typeof item.id !== 'string' || typeof item.title !== 'string') continue;
      const list = byTitle.get(item.title) ?? [];
      if (!list.includes(item.id)) list.push(item.id);
      byTitle.set(item.title, list);
    }
    const next = typeof body._links?.next === 'string' ? body._links.next : null;
    const nextQuery = next?.split('?')[1];
    cursor = nextQuery === undefined ? null : new URLSearchParams(nextQuery).get('cursor');
    if (cursor === null) break;
  }
  const uniqueIds = new Map<string, string>();
  for (const title of expectedCardTitles) {
    const ids = byTitle.get(title) ?? [];
    expect(ids, `expected exactly one labelled card page titled "${title}"`).toHaveLength(1);
    const id = ids[0];
    if (id !== undefined) uniqueIds.set(title, id);
  }
  expect(new Set(uniqueIds.values()).size).toBe(expectedCardTitles.length);
  return uniqueIds;
};

test.beforeAll(() => {
  required('BB_SITE_URL');
  required('BB_STORAGE_STATE');
  required('BB_ADMIN_PAGE_URL');
});

test('Set up demo seeds all three scenarios on a fresh connected site, verifies cards and routes, and keeps identities on rerun', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const siteUrl = required('BB_SITE_URL');
  const errors = watchAppErrors(page);

  await page.goto(required('BB_ADMIN_PAGE_URL'));
  await expect(
    page.getByRole('heading', { name: 'Breakout Bubble setup', level: 3, exact: true }),
  ).toBeVisible({ timeout: 60_000 });

  const setUpButton = page.getByRole('button', { name: 'Set up demo', exact: true });
  const checkButton = page.getByRole('button', { name: 'Check connectivity', exact: true });
  await expect(setUpButton).toBeEnabled({ timeout: 30_000 });

  await setUpButton.click();
  await expect(
    page.getByRole('heading', { name: 'Seeded demo scenarios', exact: true }),
  ).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText('Demo scenarios ready', { exact: true })).toBeVisible();
  await expect(page.getByText('Confluence: connected', { exact: true })).toBeVisible();
  await expect(page.getByText(/^Active check set: /)).toBeVisible();

  for (const routeInfo of expectedRoutes) {
    const routeRow = page
      .getByRole('row')
      .filter({ has: page.getByText(routeInfo.id, { exact: true }) });
    await expect(routeRow).toHaveCount(1);
    await expect(routeRow.getByText(routeInfo.name, { exact: true })).toBeVisible();
    const statusText = (await routeRow.getByRole('cell').nth(2).innerText()).trim();
    expect(statusText.length).toBeGreaterThan(0);
  }

  const firstKeys = new Map<string, string>();
  for (const scenario of expectedScenarios) {
    const row = await readScenarioRow(page, scenario.id, scenario.title);
    expect(row.workItemKey).toMatch(issueKeyPattern);
    expect(row.created).toBe(objectsPerScenario);
    expect(row.existing).toBe('0');
    expect(row.badge).toBe(`${objectsPerScenario} created`);
    firstKeys.set(scenario.id, row.workItemKey);
  }
  expect(new Set(firstKeys.values()).size).toBe(expectedScenarios.length);

  const firstCardIds = await readLabelledCardIds(page.request, siteUrl);

  const lastRunText = page.getByText(/^Last run /);
  await expect(lastRunText).toBeVisible();
  const firstRunStamp = await lastRunText.innerText();

  const checkedAtText = page.getByText(/^Checked at /);
  await expect(checkedAtText).toBeVisible();
  const checkedBeforeRefresh = await checkedAtText.innerText();
  await checkButton.click();
  await expect(checkedAtText).not.toHaveText(checkedBeforeRefresh, { timeout: 60_000 });
  await expect(lastRunText).toHaveText(firstRunStamp);

  await expect(setUpButton).toBeEnabled({ timeout: 30_000 });
  await setUpButton.click();
  await expect(lastRunText).not.toHaveText(firstRunStamp, { timeout: 90_000 });
  await expect(setUpButton).toBeEnabled({ timeout: 30_000 });
  await expect(page.getByText('Confluence: connected', { exact: true })).toBeVisible();
  await expect(page.getByText('No new objects created', { exact: true })).toBeVisible();

  for (const scenario of expectedScenarios) {
    const row = await readScenarioRow(page, scenario.id, scenario.title);
    expect(row.workItemKey).toBe(firstKeys.get(scenario.id));
    expect(row.created).toBe('0');
    expect(row.existing).toBe(objectsPerScenario);
    expect(row.badge).toBe('existing');
  }

  const secondCardIds = await readLabelledCardIds(page.request, siteUrl);
  expect([...secondCardIds.entries()]).toEqual([...firstCardIds.entries()]);

  expect(errors).toEqual([]);
});
