import type { Page } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import { appId } from './forge-errors';
import { watchAppErrors } from './site';

const site = 'https://breakoutbubble.atlassian.net';
const appResource = `https://0a1b2c3d-4e5f.cdn.prod.atlassian-dev.net/${appId}/panel/index.js`;

const consoleError = (url: string, text: string) => ({
  type: () => 'error',
  location: () => ({ url }),
  text: () => text,
});

describe('watchAppErrors', () => {
  it("collects a console error by its source URL and a page error by its stack's frames, never by text", () => {
    const handlers = new Map<string, (event: unknown) => void>();
    const page = {
      on: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler),
    } as unknown as Page;
    const errors = watchAppErrors(page);
    const emit = (name: string, event: unknown) => handlers.get(name)?.(event);

    emit(
      'console',
      consoleError(`${site}/s/batch.js`, `TypeError: x\n    at render (${appResource}:1:2)`),
    );
    emit('console', consoleError(appResource, 'render failed'));
    emit(
      'pageerror',
      Object.assign(new Error(`failed to load ${appResource}`), {
        stack: `Error: failed to load ${appResource}\n    at load (${site}/s/batch.js:4:10)`,
      }),
    );
    emit(
      'pageerror',
      Object.assign(new Error('view is undefined'), {
        stack: `Error: view is undefined\n    at render (${appResource}:1:2048)`,
      }),
    );

    expect(errors).toEqual(['render failed', 'view is undefined']);
  });
});
