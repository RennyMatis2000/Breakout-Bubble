import type { ModelCall, ModelOutcome, ModelPing } from '../domain';

/** The model routes; a stub until the model-adapter PR builds Cloudflare, Groq and replay. */
export interface ModelRoutes {
  call(call: ModelCall): Promise<ModelOutcome>;
  ping(): Promise<ModelPing>;
}

/** Creates the model routes. */
export const createModelRoutes = (): ModelRoutes => ({
  call: () =>
    Promise.resolve({
      status: 'provider-error',
      route: 'cloudflare',
      code: 'not-built',
      retryAfterSeconds: 3600,
    }),
  ping: () =>
    Promise.resolve({
      routes: [
        { route: 'cloudflare', ok: false, latencyMs: null, error: 'not-built' },
        { route: 'groq', ok: false, latencyMs: null, error: 'not-built' },
      ],
      activeCheckSet: null,
    }),
});
