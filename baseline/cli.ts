import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { LiveRoute, ScenarioId } from '../src/domain';
import { createModelRoutes, liveRouteConfigs } from '../src/model';
import { recordedRuns as existingRecordedRuns, scenarios } from '../src/seed';
import { nodeHttpsTransport } from './http';
import { runBreakoutBubbleTrial, runSingleAgentTrial } from './runner';
import { aggregateComparison, extractRecordedRuns, runFileName } from './score';
import type { BaselineArm, BaselineRunRecord } from './score';

const silentLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

/** Parsed command-line options for `baseline/cli.ts`. */
export interface BaselineCliOptions {
  readonly envFile: string | null;
  readonly scenario: ScenarioId | 'all';
  readonly arm: BaselineArm | 'both';
  readonly runs: number;
  readonly maxAttempts: number;
  readonly route: LiveRoute | 'auto';
  readonly outDir: string;
  readonly writeSummary: boolean;
  readonly dryRun: boolean;
}

const out = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

/** Parses CLI flags for `npm run baseline`. */
export const parseCliArgs = (argv: readonly string[]): BaselineCliOptions => {
  let envFile: string | null = process.env['BB_ENV_FILE']?.trim() || null;
  let scenario: ScenarioId | 'all' = 'all';
  let arm: BaselineArm | 'both' = 'both';
  let runs = 5;
  let maxAttempts = 1;
  let route: LiveRoute | 'auto' = 'auto';
  let outDir = 'baseline/results';
  let writeSummary = false;
  let dryRun = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--env' && next !== undefined) {
      envFile = next;
      i += 1;
    } else if (arg === '--scenario' && next !== undefined) {
      if (
        next === 'all' ||
        next === 'settings-sync' ||
        next === 'api-v1-retirement' ||
        next === 'release-go-no-go'
      ) {
        scenario = next;
      } else {
        throw new Error(`Unknown scenario: ${next}`);
      }
      i += 1;
    } else if (arg === '--arm' && next !== undefined) {
      if (next === 'both' || next === 'breakout-bubble' || next === 'single-agent') {
        arm = next;
      } else {
        throw new Error(`Unknown arm: ${next}`);
      }
      i += 1;
    } else if (arg === '--runs' && next !== undefined) {
      const parsed = Number(next);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 20) {
        throw new Error(`Invalid --runs count: ${next}`);
      }
      runs = parsed;
      i += 1;
    } else if (arg === '--max-attempts' && next !== undefined) {
      const parsed = Number(next);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10) {
        throw new Error(`Invalid --max-attempts count: ${next}`);
      }
      maxAttempts = parsed;
      i += 1;
    } else if (arg === '--route' && next !== undefined) {
      if (next === 'auto' || next === 'cloudflare' || next === 'groq') {
        route = next;
      } else {
        throw new Error(`Unknown route: ${next}`);
      }
      i += 1;
    } else if (arg === '--out' && next !== undefined) {
      outDir = next;
      i += 1;
    } else if (arg === '--write-summary') {
      writeSummary = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    }
  }

  return { envFile, scenario, arm, runs, maxAttempts, route, outDir, writeSummary, dryRun };
};

/** Loads all completed trial JSON records from `outDir`. */
export const loadExistingRecords = (outDir: string): BaselineRunRecord[] => {
  if (!existsSync(outDir)) return [];
  const records: BaselineRunRecord[] = [];
  for (const name of readdirSync(outDir).sort()) {
    if (!name.endsWith('.json')) continue;
    const raw = readFileSync(resolve(outDir, name), 'utf8');
    const parsed = JSON.parse(raw) as BaselineRunRecord;
    if (typeof parsed.scenarioId === 'string' && typeof parsed.arm === 'string') {
      records.push(parsed);
    }
  }
  return records;
};

const runCli = async (): Promise<void> => {
  const options = parseCliArgs(process.argv.slice(2));
  const candidateEnv = options.envFile ?? (existsSync(resolve('.env')) ? resolve('.env') : null);
  if (candidateEnv !== null && existsSync(candidateEnv)) {
    process.loadEnvFile(candidateEnv);
  }

  const outPath = resolve(options.outDir);
  const selectedScenarios =
    options.scenario === 'all'
      ? scenarios
      : scenarios.filter((item) => item.id === options.scenario);
  const selectedArms: readonly BaselineArm[] =
    options.arm === 'both' ? ['single-agent', 'breakout-bubble'] : [options.arm];

  const existing = loadExistingRecords(outPath);
  const doneKeys = new Set(
    existing.map((record) => `${record.scenarioId}:${record.arm}:${String(record.runIndex)}`),
  );

  const pending: {
    readonly scenarioId: ScenarioId;
    readonly arm: BaselineArm;
    readonly runIndex: number;
  }[] = [];
  for (const scenario of selectedScenarios) {
    for (const arm of selectedArms) {
      for (let runIndex = 1; runIndex <= options.runs; runIndex += 1) {
        const key = `${scenario.id}:${arm}:${String(runIndex)}`;
        if (!doneKeys.has(key)) pending.push({ scenarioId: scenario.id, arm, runIndex });
      }
    }
  }

  out(`baseline: ${String(existing.length)} completed, ${String(pending.length)} pending.`);
  if (options.dryRun) return;

  const hasCloudflare =
    (process.env['CLOUDFLARE_ACCOUNT_ID']?.trim() ?? '') !== '' &&
    (process.env['CLOUDFLARE_API_TOKEN']?.trim() ?? '') !== '';
  const hasGroq = (process.env['GROQ_API_KEY']?.trim() ?? '') !== '';

  if (pending.length > 0 && !hasCloudflare && !hasGroq) {
    process.stderr.write(
      'baseline: missing free model keys. Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (and optionally GROQ_API_KEY) in local git-ignored .env or pass --env <file>.\n',
    );
    process.exitCode = 1;
    return;
  }

  const matched =
    options.route === 'auto'
      ? undefined
      : liveRouteConfigs.find((config) => config.route === options.route);
  const routes = createModelRoutes({
    io: {
      fetch: nodeHttpsTransport,
      clock: { now: () => new Date() },
      env: { ...process.env, REPLAY_SET: undefined },
    },
    logger: silentLogger,
    recordedRuns: [],
    ...(matched === undefined ? {} : { liveRoutes: [matched] as const }),
  });

  mkdirSync(outPath, { recursive: true });
  const records = [...existing];
  let hitQuota = false;
  for (const task of pending) {
    if (hitQuota) break;
    const scenario = scenarios.find((item) => item.id === task.scenarioId);
    if (scenario === undefined) continue;
    for (let attempt = 1; attempt <= options.maxAttempts; attempt += 1) {
      const suffix =
        options.maxAttempts > 1
          ? ` (attempt ${String(attempt)}/${String(options.maxAttempts)})`
          : '';
      out(`running ${task.scenarioId} · ${task.arm} · run ${String(task.runIndex)}${suffix}...`);
      const waitForRetry = (milliseconds: number): Promise<void> => {
        const capped = Math.min(milliseconds, 65_000);
        out(`  waiting ${String(Math.ceil(capped / 1000))}s for provider rate limit...`);
        return new Promise((resolveDelay) => {
          setTimeout(resolveDelay, capped);
        });
      };
      const result =
        task.arm === 'single-agent'
          ? await runSingleAgentTrial(scenario, task.runIndex, routes, () =>
              new Date().toISOString(),
            )
          : await runBreakoutBubbleTrial(
              scenario,
              task.runIndex,
              routes,
              () => new Date().toISOString(),
              waitForRetry,
            );
      if (result.status === 'quota_spent') {
        out(`paused (quota_spent): ${result.reason} Resume after the next 00:00 UTC reset.`);
        hitQuota = true;
        break;
      }
      if (result.status === 'failed') {
        out(`failed: ${result.reason}`);
        continue;
      }
      const targetFile = resolve(outPath, runFileName(task.scenarioId, task.arm, task.runIndex));
      writeFileSync(targetFile, `${JSON.stringify(result.record, null, 2)}\n`, 'utf8');
      records.push(result.record);
      out(
        `saved ${runFileName(task.scenarioId, task.arm, task.runIndex)}: caught ${String(result.record.caughtGapIds.length)}/${String(result.record.plantedGapIds.length)} gaps (${String(result.record.tokensIn + result.record.tokensOut)} tokens, ${result.record.route}).`,
      );
      break;
    }
  }

  const summary = aggregateComparison(records, scenarios);
  if (options.writeSummary) {
    writeFileSync(
      resolve('src/seed/measured-comparison.json'),
      `${JSON.stringify(summary, null, 2)}\n`,
      'utf8',
    );
    const updatedRuns = extractRecordedRuns(records, existingRecordedRuns, scenarios);
    writeFileSync(
      resolve('src/seed/recorded-runs.json'),
      `${JSON.stringify(updatedRuns, null, 2)}\n`,
      'utf8',
    );
    out(
      `updated src/seed/measured-comparison.json (${String(summary.rows.length)} row(s)) and src/seed/recorded-runs.json (${String(updatedRuns.length)} scenario(s)).`,
    );
  }
};

if (import.meta.main) {
  runCli().catch((cause: unknown) => {
    const message = cause instanceof Error ? cause.message : String(cause);
    process.stderr.write(`baseline: ${message}\n`);
    process.exitCode = 1;
  });
}
