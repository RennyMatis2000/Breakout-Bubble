import { describe, expect, it } from 'vitest';
import type { LogFields } from './logger';
import { createLogger } from './logger';

describe('logger', () => {
  it('drops fields outside the allowlist and values that look like text', () => {
    const lines: string[] = [];
    const logger = createLogger((_level, line) => lines.push(line));
    const fields = {
      collabId: 'c42',
      tokensIn: 3120,
      errorCode: 'The excerpt says the launch slips to March',
      objectIds: ['confluence:1001', 'a prompt line with spaces'],
      prompt: 'You are agent A. Here is the evidence.',
      excerpt: 'Private roadmap text',
    } as LogFields;
    logger.info('turn.done', fields);
    expect(JSON.parse(lines[0] ?? '')).toEqual({
      level: 'info',
      event: 'turn.done',
      collabId: 'c42',
      tokensIn: 3120,
      errorCode: '[dropped]',
      objectIds: ['confluence:1001', '[dropped]'],
    });
  });
});
