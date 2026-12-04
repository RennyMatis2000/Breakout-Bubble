import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import ts from 'typescript';

const sourceExtension = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const excludedPrefixes = ['docs/decisions/'];

const pragma =
  /^(\/\/|\/\*)\s*(prettier-ignore|eslint-disable(-next-line|-line)?|eslint-enable|@ts-expect-error|@ts-ignore)\b/;
const tripleSlashReference = /^\/\/\/\s*<reference\s/;
const gotcha = /^(\/\/|\/\*)\s*GOTCHA\([^)\s][^)]*\):\s*\S/;
const issueUrl =
  /https:\/\/(github\.com\/[\w.-]+\/[\w.-]+\/(issues|pull)\/\d+|[\w-]+\.atlassian\.(net|com)\/browse\/[A-Z][A-Z0-9]+-\d+)/;
const issueLink = new RegExp(
  `^(//|/\\*)\\s*((See|Issue:|Tracked in)\\s+)?${issueUrl.source}\\S*\\s*(\\*/)?$`,
);
const licence = /SPDX-License-Identifier:|\bCopyright\b/;

type Found = { pos: number; end: number; text: string };

const scriptKind = (path: string): ts.ScriptKind => {
  if (path.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (path.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.(js|mjs|cjs)$/.test(path)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
};

const isPublicApiNode = (node: ts.Node, sourceFile: ts.SourceFile): boolean => {
  if (node.parent === sourceFile) {
    if (ts.isExportAssignment(node)) return true;
    return (
      ts.canHaveModifiers(node) &&
      (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    );
  }
  const member =
    ts.isPropertySignature(node) ||
    ts.isMethodSignature(node) ||
    ts.isPropertyDeclaration(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node) ||
    ts.isEnumMember(node);
  if (!member) return false;
  if (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.PrivateKeyword)
  ) {
    return false;
  }
  if (node.name !== undefined && ts.isPrivateIdentifier(node.name)) return false;
  let top: ts.Node = node;
  while (top.parent !== sourceFile) top = top.parent;
  return isPublicApiNode(top, sourceFile);
};

const checkFile = (path: string): string[] => {
  const text = readFileSync(path, 'utf8');
  const sourceFile = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    scriptKind(path),
  );
  const comments = new Map<number, Found>();
  const allowedDocs = new Set<number>();
  const tokenStarts = new Set<number>();
  const jsxTextStarts = new Set<number>();

  const visit = (node: ts.Node): void => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) {
      return;
    }
    if (node.kind === ts.SyntaxKind.JsxText) {
      jsxTextStarts.add(node.pos);
    } else {
      tokenStarts.add(node.pos);
    }
    if (isPublicApiNode(node, sourceFile)) {
      const leading = ts.getLeadingCommentRanges(text, node.pos) ?? [];
      const last = leading[leading.length - 1];
      if (
        last !== undefined &&
        text.startsWith('/**', last.pos) &&
        !text.startsWith('/**/', last.pos)
      ) {
        allowedDocs.add(last.pos);
      }
    }
    for (const child of node.getChildren(sourceFile)) visit(child);
  };
  visit(sourceFile);

  for (const pos of tokenStarts) {
    if (jsxTextStarts.has(pos)) continue;
    const ranges = [
      ...(ts.getTrailingCommentRanges(text, pos) ?? []),
      ...(ts.getLeadingCommentRanges(text, pos) ?? []),
    ];
    for (const range of ranges) {
      comments.set(range.pos, {
        pos: range.pos,
        end: range.end,
        text: text.slice(range.pos, range.end),
      });
    }
  }

  const sorted = [...comments.values()].sort((a, b) => a.pos - b.pos);
  const lineOf = (pos: number): number => sourceFile.getLineAndCharacterOfPosition(pos).line;
  const problems: string[] = [];
  let previousGotchaLine = -2;
  let previousGotchaColumn = -1;

  sorted.forEach((comment, index) => {
    const start = sourceFile.getLineAndCharacterOfPosition(comment.pos);
    const isLine = comment.text.startsWith('//');
    const continuesGotcha =
      isLine && start.line === previousGotchaLine + 1 && start.character === previousGotchaColumn;
    const isLicence =
      index === 0 && text.slice(0, comment.pos).trim() === '' && licence.test(comment.text);
    const allowed =
      isLicence ||
      pragma.test(comment.text) ||
      tripleSlashReference.test(comment.text) ||
      issueLink.test(comment.text) ||
      allowedDocs.has(comment.pos) ||
      gotcha.test(comment.text) ||
      continuesGotcha;
    if (isLine && (gotcha.test(comment.text) || continuesGotcha)) {
      previousGotchaLine = lineOf(comment.pos);
      previousGotchaColumn = start.character;
    }
    if (!allowed) {
      const preview = comment.text.replace(/\s+/g, ' ').slice(0, 72);
      problems.push(`${path}:${start.line + 1}:${start.character + 1}: ${preview}`);
    }
  });
  return problems;
};

const listed = execFileSync(
  'git',
  ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
  {
    encoding: 'utf8',
  },
);
const files = [...new Set(listed.split('\0'))].filter(
  (path) =>
    sourceExtension.test(path) &&
    !excludedPrefixes.some((prefix) => path.startsWith(prefix)) &&
    existsSync(path),
);
const problems = files.flatMap(checkFile);

if (problems.length > 0) {
  process.stderr.write(
    [
      `check-comments: ${problems.length} comment(s) outside the allowlist:`,
      ...problems.map((problem) => `  ${problem}`),
      'Allowed: a licence header, // GOTCHA(<dependency>): ..., formatter and lint pragmas,',
      '/** */ on exported declarations and their members, and a bare issue link (AGENTS.md, Comments).',
      '',
    ].join('\n'),
  );
  process.exitCode = 1;
} else {
  process.stdout.write(`check-comments: ${files.length} source files, every comment allowed.\n`);
}
