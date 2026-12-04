import { defineConfig } from '@playwright/test';

const proofDir = process.env['BB_PROOF_DIR'];

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.spec.ts',
  outputDir: proofDir ?? 'test-results',
  timeout: 120_000,
  retries: 0,
  workers: 1,
  reporter:
    proofDir === undefined
      ? 'list'
      : [['list'], ['json', { outputFile: `${proofDir}/results.json` }]],
  use: {
    channel: 'chrome',
    baseURL: process.env['BB_SITE_URL'],
    storageState: process.env['BB_STORAGE_STATE'],
    screenshot: 'on',
    trace: 'retain-on-failure',
  },
});
