import { execFileSync } from 'node:child_process';

const allowedMarkdown: readonly RegExp[] = [
  /^docs\/decisions\/.+\.md$/,
  /^docs\/feature-map\.md$/,
  /^docs\/solution-design\.md$/,
  /^README\.md$/,
  /^\.claude\/skills\/[^/]+\/SKILL\.md$/,
  /^skills\/[^/]+\/SKILL\.md$/,
  /^skills\/[^/]+\/references\/[^/]+\.md$/,
  /^AGENTS\.md$/,
  /^CLAUDE\.md$/,
];

const markdown = /\.(md|mdx|markdown)$/i;

const listed = execFileSync(
  'git',
  ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
  {
    encoding: 'utf8',
  },
);
const files = [...new Set(listed.split('\0').filter((path) => path.length > 0))];
const markdownFiles = files.filter((path) => markdown.test(path));
const strays = markdownFiles.filter((path) => !allowedMarkdown.some((rule) => rule.test(path)));

if (strays.length > 0) {
  process.stderr.write(
    [
      `check-docs: ${strays.length} markdown file(s) outside the allowed places:`,
      ...strays.map((path) => `  ${path}`),
      'Markdown belongs only in docs/decisions/, docs/feature-map.md, docs/solution-design.md, README.md,',
      'AGENTS.md, CLAUDE.md, .claude/skills/*/SKILL.md, skills/*/SKILL.md and skills/*/references/*.md',
      '(guardrails.md, docs).',
      '',
    ].join('\n'),
  );
  process.exitCode = 1;
} else {
  process.stdout.write(
    `check-docs: ${markdownFiles.length} markdown files, all in allowed places.\n`,
  );
}
