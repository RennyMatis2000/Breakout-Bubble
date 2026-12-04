import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const configFile = '.gitleaks.toml';

const pathsArray = /^[ \t]*paths[ \t]*=[ \t]*\[/gm;
const arrayItem =
  /\s*(?:#[^\n]*|'''(?<multiline>[\s\S]*?)'''\s*,?|'(?<line>[^'\n]*)'\s*,?|(?<close>\]))/y;

const lineOf = (text: string, offset: number): number => {
  const token = text.slice(offset).search(/\S/);
  return text.slice(0, token < 0 ? offset : offset + token).split('\n').length;
};

const config = readFileSync(configFile, 'utf8');
const patterns: RegExp[] = [];
const problems: string[] = [];

for (const array of config.matchAll(pathsArray)) {
  let at = array.index + array[0].length;
  for (;;) {
    arrayItem.lastIndex = at;
    const item = arrayItem.exec(config);
    if (item === null) {
      problems.push(
        `${configFile}:${lineOf(config, at)}: a paths entry is not a '''…''' or '…' literal, so it cannot be checked.`,
      );
      break;
    }
    at = arrayItem.lastIndex;
    if (item.groups?.['close'] !== undefined) {
      break;
    }
    const source = item.groups?.['multiline'] ?? item.groups?.['line'];
    if (source === undefined) {
      continue;
    }
    try {
      patterns.push(new RegExp(source));
    } catch {
      problems.push(
        `${configFile}:${lineOf(config, item.index)}: ${source} does not compile as a JavaScript regex.`,
      );
    }
  }
}

const listed = execFileSync('git', ['ls-files', '-z', '--cached'], { encoding: 'utf8' });
const indexed = listed.split('\0').filter((path) => path.length > 0);
const exposed = indexed.filter((path) => patterns.some((pattern) => pattern.test(path)));

if (problems.length > 0 || exposed.length > 0) {
  process.stderr.write(
    [
      ...problems.map((problem) => `check-secret-paths: ${problem}`),
      ...(exposed.length > 0
        ? [
            `check-secret-paths: ${exposed.length} tracked or staged file(s) on gitleaks' path allowlist, which gitleaks never scans:`,
            ...exposed.map((path) => `  ${path}`),
            'These paths hold local secrets and output and must stay untracked: git rm --cached <path>.',
          ]
        : []),
      '',
    ].join('\n'),
  );
  process.exitCode = 1;
} else {
  process.stdout.write(
    `check-secret-paths: ${indexed.length} tracked files, none on gitleaks' ${patterns.length} allowlisted paths.\n`,
  );
}
