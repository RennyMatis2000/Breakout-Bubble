import { readdirSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const installAliases = [
  'install',
  'i',
  'in',
  'ins',
  'inst',
  'insta',
  'instal',
  'isnt',
  'isnta',
  'isntal',
  'isntall',
  'add',
  'install-test',
  'it',
  'update',
  'up',
  'upgrade',
  'udpate',
];

const installOutsideLockfile = new RegExp(
  `(?:^|[\\s;&|(\`])npm(?:\\s+--?[\\w-]+(?:=\\S+)?)*\\s+(${installAliases.join('|')})(?=$|[\\s;&|)])`,
  'm',
);

const lockfileOff = /--no-package-lock(?=$|\s)|--package-lock(?:=|\s+)false(?=$|\s)/m;

const triggersOf = (on: unknown): string[] => {
  if (typeof on === 'string') return [on];
  if (Array.isArray(on))
    return on.filter((trigger): trigger is string => typeof trigger === 'string');
  return isRecord(on) ? Object.keys(on) : [];
};

/** Every step of one workflow that installs around the lockfile, and a pull request workflow that lets a stale run finish. */
export const workflowProblems = (path: string, workflow: unknown): string[] => {
  if (!isRecord(workflow)) return [`${path} does not hold a YAML mapping.`];
  const problems: string[] = [];
  const jobs = workflow['jobs'];
  for (const [jobId, job] of Object.entries(isRecord(jobs) ? jobs : {})) {
    const steps = isRecord(job) ? job['steps'] : undefined;
    (Array.isArray(steps) ? steps : []).forEach((step, index) => {
      const run = isRecord(step) ? step['run'] : undefined;
      if (typeof run !== 'string') return;
      const where = `${path}: jobs.${jobId}.steps[${index}]`;
      const install = installOutsideLockfile.exec(run);
      if (install !== null) {
        problems.push(`${where} runs npm ${install[1]}: install from the lockfile with npm ci.`);
      }
      if (lockfileOff.test(run)) {
        problems.push(`${where} turns the lockfile off: install from it with npm ci.`);
      }
    });
  }
  const onPullRequests = triggersOf(workflow['on']).some(
    (trigger) => trigger === 'pull_request' || trigger === 'pull_request_target',
  );
  const concurrency = workflow['concurrency'];
  if (onPullRequests && !(isRecord(concurrency) && concurrency['cancel-in-progress'] === true)) {
    problems.push(
      `${path} runs on pull requests without concurrency.cancel-in-progress: true: a new push must cancel the stale run.`,
    );
  }
  return problems;
};

const cooldownKeys = [
  'default-days',
  'semver-major-days',
  'semver-minor-days',
  'semver-patch-days',
];

const withinCooldown = (days: unknown): boolean =>
  typeof days === 'number' && Number.isInteger(days) && days >= 3 && days <= 7;

/** Every Dependabot update without a cooldown, or with one outside 3 to 7 days. */
export const dependabotProblems = (config: unknown): string[] => {
  const updates = isRecord(config) ? config['updates'] : undefined;
  if (!Array.isArray(updates) || updates.length === 0) {
    return ['.github/dependabot.yml declares no updates.'];
  }
  return updates.flatMap((update: unknown, index) => {
    const ecosystem = isRecord(update) ? update['package-ecosystem'] : undefined;
    const where = `.github/dependabot.yml: updates[${index}]${typeof ecosystem === 'string' ? ` (${ecosystem})` : ''}`;
    const cooldown = isRecord(update) ? update['cooldown'] : undefined;
    if (!isRecord(cooldown) || !('default-days' in cooldown)) {
      return [`${where} has no cooldown.default-days: wait 3 to 7 days before a new release.`];
    }
    return cooldownKeys
      .filter((key) => key in cooldown && !withinCooldown(cooldown[key]))
      .map(
        (key) =>
          `${where} sets cooldown.${key} to ${JSON.stringify(cooldown[key])}: the cooldown is 3 to 7 days.`,
      );
  });
};

if (import.meta.main) {
  const folder = '.github/workflows';
  const problems = [
    ...readdirSync(folder)
      .filter((name) => /\.ya?ml$/.test(name))
      .flatMap((name) =>
        workflowProblems(
          `${folder}/${name}`,
          parse(readFileSync(`${folder}/${name}`, 'utf8')) as unknown,
        ),
      ),
    ...dependabotProblems(parse(readFileSync('.github/dependabot.yml', 'utf8')) as unknown),
  ];
  if (problems.length > 0) {
    process.stderr.write(
      [
        `check-supply-chain: ${problems.length} violation(s):`,
        ...problems.map((p) => `  ${p}`),
        '',
      ].join('\n'),
    );
    process.exitCode = 1;
  } else {
    process.stdout.write(
      'check-supply-chain: every install runs npm ci from the lockfile, every pull request workflow cancels stale runs, and every Dependabot cooldown is 3 to 7 days.\n',
    );
  }
}
