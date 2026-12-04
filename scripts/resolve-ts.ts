import { registerHooks } from 'node:module';
import type { ResolveFnOutput, ResolveHookContext } from 'node:module';

// GOTCHA(node): type stripping resolves like plain ESM, so the extensionless and directory imports
// that src writes for the Forge bundler fail, a JSON import needs a type attribute, and a .ts file
// in this typeless package is reparsed with a warning. These hooks let
// `node --import ./scripts/resolve-ts.ts` run TypeScript that imports src the way src does.
const relative = /^\.{1,2}\//;
const candidates = ['.ts', '/index.ts'];
const unresolved = new Set(['ERR_MODULE_NOT_FOUND', 'ERR_UNSUPPORTED_DIR_IMPORT']);

const codeOf = (error: unknown): unknown =>
  typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;

const settle = (resolved: ResolveFnOutput, context: ResolveHookContext): ResolveFnOutput => {
  if (resolved.url.endsWith('.json') && context.importAttributes['type'] === undefined) {
    return { ...resolved, importAttributes: { ...context.importAttributes, type: 'json' } };
  }
  if (resolved.url.endsWith('.ts') && (resolved.format ?? null) === null) {
    return { ...resolved, format: 'module-typescript' };
  }
  return resolved;
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return settle(nextResolve(specifier, context), context);
    } catch (error) {
      if (!relative.test(specifier) || !unresolved.has(String(codeOf(error)))) throw error;
      for (const suffix of candidates) {
        try {
          return settle(nextResolve(`${specifier.replace(/\/$/, '')}${suffix}`, context), context);
        } catch (next) {
          if (!unresolved.has(String(codeOf(next)))) throw next;
        }
      }
      throw error;
    }
  },
});
