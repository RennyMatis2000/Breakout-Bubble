import type { ConnectivityView, RoutePing, ScenarioSetupView, SetupView } from '../../../domain';

/** Badge style shared between the Confluence status and model route rows. */
export type StatusAppearance = 'success' | 'moved' | 'removed' | 'inprogress' | 'default';

/** Display metadata for the Confluence connectivity state. */
export interface ConfluenceDisplay {
  readonly label: string;
  readonly appearance: StatusAppearance;
  readonly detail: string;
}

/** Display metadata for one model route ping. */
export interface RouteDisplay {
  readonly name: string;
  readonly label: string;
  readonly appearance: StatusAppearance;
  readonly latency: string;
}

/** Aggregate totals across a completed setup run. */
export interface RunTotals {
  readonly created: number;
  readonly unchanged: number;
  readonly allUnchanged: boolean;
  readonly title: string;
  readonly summary: string;
}

/** Describes Confluence connectivity in plain text with its semantic lozenge appearance. */
export const describeConfluence = (
  status: ConnectivityView['confluence'] | undefined,
): ConfluenceDisplay => {
  if (status === 'connected') {
    return {
      label: 'connected',
      appearance: 'success',
      detail: 'Demo pages, agent cards, and decision records can be written to Confluence.',
    };
  }
  if (status === 'error') {
    return {
      label: 'error',
      appearance: 'removed',
      detail: 'Confluence returned an unexpected error. Jira items still seed without pages.',
    };
  }
  if (status === 'not-installed') {
    return {
      label: 'not-installed',
      appearance: 'moved',
      detail: 'Confluence is optional and not connected on this site. Only Jira items are seeded.',
    };
  }
  return {
    label: 'not checked',
    appearance: 'default',
    detail: 'Run a status check to inspect Confluence connectivity.',
  };
};

/** Describes one model route ping result for the setup report. */
export const describeRoute = (ping: RoutePing): RouteDisplay => ({
  name: ping.route === 'cloudflare' ? 'Cloudflare Workers AI (primary)' : 'Groq (fallback)',
  label: ping.ok ? 'answers' : (ping.error ?? 'down'),
  appearance: ping.ok ? 'success' : 'removed',
  latency: ping.latencyMs === null ? '—' : `${String(Math.round(ping.latencyMs))} ms`,
});

/** Summarizes total created and existing items for a completed `Set up demo` run. */
export const summarizeRun = (scenarios: readonly ScenarioSetupView[]): RunTotals => {
  const created = scenarios.reduce((sum, row) => sum + row.created, 0);
  const unchanged = scenarios.reduce((sum, row) => sum + row.unchanged, 0);
  const allUnchanged = scenarios.length > 0 && created === 0;
  const title = allUnchanged ? 'No new objects created' : 'Demo scenarios ready';
  const summary = allUnchanged
    ? `No new objects created: 0 created, ${String(unchanged)} existing across ${String(scenarios.length)} scenarios.`
    : `Created ${String(created)}, ${String(unchanged)} existing across ${String(scenarios.length)} scenarios.`;
  return { created, unchanged, allUnchanged, title, summary };
};

/** Merges a connectivity refresh response while preserving the latest completed run summary. */
export const mergeRefreshedView = (current: SetupView | null, next: SetupView): SetupView => ({
  ...next,
  lastRun: next.lastRun ?? current?.lastRun ?? null,
});

/** Whether any live model route answered the connectivity ping. */
export const hasLiveRoute = (view: SetupView): boolean =>
  (view.connectivity?.routes ?? []).some((ping) => ping.ok);
