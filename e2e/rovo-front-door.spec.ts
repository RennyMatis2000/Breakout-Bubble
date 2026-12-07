import { expect, test } from '@playwright/test';
import { required, watchAppErrors } from './site';

test.beforeAll(() => {
  required('BB_SITE_URL');
  required('BB_STORAGE_STATE');
});

test('Rovo chat opens a breakout, checks its phase and lists waiting decisions under 20 seconds each', async ({
  page,
}) => {
  const rovoReady = process.env['BB_ROVO_ENABLED'] === '1';
  test.skip(
    !rovoReady,
    'Set BB_ROVO_ENABLED=1 once Rovo chat is visible in Jira on the target site (verify-breakout-bubble, rovo-front-door).',
  );
  test.setTimeout(180_000);
  const errors = watchAppErrors(page);
  const workItemKey = required('BB_WORK_ITEM_KEY');
  const proofDir = process.env['BB_PROOF_DIR'];

  await page.goto(`/browse/${workItemKey}`);
  await page.getByRole('button', { name: 'Ask Rovo', exact: true }).click();
  await page.getByRole('button', { name: 'Breakout Bubble', exact: true }).click();

  const promptBox = page.getByRole('textbox').last();
  const sendPrompt = async (text: string, expected: RegExp): Promise<number> => {
    const start = Date.now();
    await promptBox.fill(text);
    await promptBox.press('Enter');
    await expect(page.getByText(expected).last()).toBeVisible({ timeout: 20_000 });
    return Date.now() - start;
  };

  const startMs = await sendPrompt(
    `Start a breakout on ${workItemKey} with Sam`,
    new RegExp(`${workItemKey}.*(briefing|sealing|reviewing|escalated)`, 'i'),
  );
  expect(startMs).toBeLessThan(20_000);

  const phaseMs = await sendPrompt(
    `Which phase is the breakout on ${workItemKey} in?`,
    new RegExp(`breakout.*${workItemKey}`, 'i'),
  );
  expect(phaseMs).toBeLessThan(20_000);

  const waitingMs = await sendPrompt('Which decisions are waiting on me?', /decision/i);
  expect(waitingMs).toBeLessThan(20_000);

  if (proofDir !== undefined && proofDir !== '') {
    await page.screenshot({ path: `${proofDir}/rovo-front-door.png`, fullPage: true });
  }
  expect(errors).toEqual([]);
});
