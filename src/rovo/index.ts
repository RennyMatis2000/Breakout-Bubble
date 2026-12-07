import type { LensReads, NextStep, OtherSeat, Phase, PhaseSummary } from '../domain';
import type { EngineApi } from '../engine';
import { lensReads as defaultLensReads } from '../lens';
import { createLogger } from '../log';
import type { Logger } from '../log';

/** Optional dependencies for `createRovoActions`, injected in unit tests. */
export interface RovoActionDeps {
  readonly lensReads?: LensReads;
  readonly logger?: Logger;
  readonly now?: () => number;
}

/** Status-only reply returned by a Breakout Bubble Rovo action (never evidence or positions). */
export interface ActionReply {
  readonly message: string;
  readonly data?: unknown;
}

const workItemKeyPattern = /^[A-Z][A-Z0-9_]+-\d+$/;
const atlassianHostPattern = /^https:\/\/[a-z0-9-]+\.atlassian\.net$/i;

const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined;

const accountOf = (context: unknown): string => {
  const fromPrincipal = field(field(context, 'principal'), 'accountId');
  if (typeof fromPrincipal === 'string' && fromPrincipal.trim() !== '') {
    return fromPrincipal.trim();
  }
  const direct = field(context, 'accountId');
  if (typeof direct === 'string' && direct.trim() !== '') {
    return direct.trim();
  }
  throw new Error('The action carries no signed-in account.');
};

const normalizeWorkItemKey = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toUpperCase();
  return workItemKeyPattern.test(normalized) ? normalized : null;
};

const workItemOf = (payload: unknown): string | null => {
  const fromInput = normalizeWorkItemKey(field(payload, 'workItemKey'));
  if (fromInput !== null) return fromInput;
  return normalizeWorkItemKey(field(field(field(payload, 'context'), 'jira'), 'issueKey'));
};

const inviteeOf = (payload: unknown): OtherSeat | null => {
  const invitee = field(payload, 'invitee');
  if (typeof invitee !== 'string') return null;
  const trimmed = invitee.trim();
  if (trimmed === '') return null;
  const lower = trimmed.toLowerCase();
  if (lower === 'alex' || lower === 'sam') return { kind: 'persona', persona: lower };
  if (/\s/.test(trimmed)) return null;
  return { kind: 'account', accountId: trimmed };
};

const trustedSiteOrigin = (context: unknown): string | null => {
  const raw = field(context, 'siteUrl');
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  try {
    const origin = new URL(raw.trim()).origin;
    return atlassianHostPattern.test(origin) ? origin : null;
  } catch {
    return null;
  }
};

/** Builds the work item's Breakout Bubble panel URL from trusted context or as a relative Jira path. */
export const panelUrlFor = (workItemKey: string, context?: unknown): string => {
  const origin = trustedSiteOrigin(context);
  const path = `/browse/${workItemKey}`;
  return origin === null ? path : `${origin}${path}`;
};

/** Maps a breakout `Phase` to its plain-language next step for Rovo chat responses. */
export const phaseNextStep = (
  phase: Phase,
): { readonly next: NextStep; readonly label: string } => {
  switch (phase) {
    case 'invited':
      return {
        next: 'accept',
        label:
          'Waiting for the invited teammate to accept or decline on the Breakout Bubble panel.',
      };
    case 'briefing':
      return {
        next: 'approve-brief',
        label: 'Next step: review, trim and approve the brief on the Breakout Bubble panel.',
      };
    case 'sealing':
      return {
        next: 'agents',
        label:
          'Agents are writing sealed positions in the background; check the panel for live updates.',
      };
    case 'reviewing':
      return {
        next: 'agents',
        label: 'Positions are revealed and agents are running cross-review in the background.',
      };
    case 'escalated':
      return {
        next: 'decisions',
        label: 'Decisions are waiting on their owners on the Breakout Bubble panel.',
      };
    case 'recording':
      return {
        next: 'recording',
        label: 'Recording the Confluence decision page in the background.',
      };
    case 'closed':
      return {
        next: 'none',
        label: 'Breakout is closed and recorded on the work item panel.',
      };
    case 'declined':
      return {
        next: 'none',
        label: 'The invitation was declined.',
      };
    case 'withdrawn':
      return {
        next: 'none',
        label: 'The breakout was withdrawn.',
      };
  }
};

/** Human-readable elapsed wait duration between an ISO timestamp and `nowMs`. */
export const formatWaitAge = (since: string, nowMs: number): string => {
  const startMs = Date.parse(since);
  if (Number.isNaN(startMs)) return 'unknown';
  const diffMin = Math.max(0, Math.floor((nowMs - startMs) / 60_000));
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${String(diffMin)}m`;
  const hours = Math.floor(diffMin / 60);
  if (hours < 24) return `${String(hours)}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours === 0 ? `${String(days)}d` : `${String(days)}d ${String(remHours)}h`;
};

const summarizePhase = (summary: PhaseSummary, panelUrl: string): string => {
  const tag = summary.replayed ? ' (recorded run)' : '';
  const step = phaseNextStep(summary.phase).label;
  return `${summary.collabId}${tag}: ${summary.seatNames.A} vs ${summary.seatNames.B} — phase ${summary.phase} (v${String(summary.version)}). ${step} Panel: ${panelUrl}`;
};

/** Fast (<20 s) status-only Rovo actions returning phase, next step and panel link; never evidence or positions. */
export const createRovoActions = (engine: EngineApi, deps: RovoActionDeps = {}) => {
  const reads = deps.lensReads ?? defaultLensReads;
  const logger = deps.logger ?? createLogger();
  const now = deps.now ?? (() => Date.now());

  return {
    startBreakout: async (payload: unknown, context: unknown): Promise<ActionReply> => {
      const started = now();
      const rawKey = field(payload, 'workItemKey');
      const workItemKey = workItemOf(payload);
      if (workItemKey === null) {
        const message =
          typeof rawKey === 'string' && rawKey.trim() !== ''
            ? 'Give a valid Jira work item key, as in KAN-1.'
            : 'Which work item should the breakout be on? Give its key, as in KAN-1.';
        return { message, data: { code: 'invalid-input', field: 'workItemKey' } };
      }

      const other = inviteeOf(payload);
      if (other === null) {
        return {
          message:
            'Who should the breakout be with: Alex or Sam on a seeded demo work item, or the Atlassian account ID of a teammate?',
          data: { code: 'invalid-input', field: 'invitee' },
        };
      }

      const accountId = accountOf(context);
      const result = await engine.openCollab({
        workItemKey,
        actor: { accountId, actAs: null },
        other,
        readLenses: reads.readForOpen,
      });
      const durationMs = Math.max(0, now() - started);
      const panelUrl = panelUrlFor(workItemKey, context);

      if (!result.ok) {
        logger.info('rovo.action', {
          kind: 'start-breakout',
          workItemKey,
          status: result.error.code,
          durationMs,
        });
        const retryNote =
          result.error.retryAt === null ? '' : ` Resets at ${result.error.retryAt} (00:00 UTC).`;
        return {
          message: `${result.error.message}${retryNote}`,
          data: { ...result.error, workItemKey, panelUrl },
        };
      }

      const step = phaseNextStep(result.phase);
      logger.info('rovo.action', {
        kind: 'start-breakout',
        collabId: result.collabId,
        workItemKey,
        phase: result.phase,
        version: result.version,
        status: 'ok',
        durationMs,
      });
      return {
        message: `Breakout ${result.collabId} is open on ${workItemKey} in phase ${result.phase}. ${step.label} Open the panel at ${panelUrl}.`,
        data: {
          collabId: result.collabId,
          workItemKey,
          phase: result.phase,
          version: result.version,
          next: step.next,
          panelUrl,
        },
      };
    },

    getBreakoutPhase: async (payload: unknown, context: unknown): Promise<ActionReply> => {
      const started = now();
      const workItemKey = workItemOf(payload);
      if (workItemKey === null) {
        return {
          message: 'Which work item should I check? Give its key, as in KAN-1.',
          data: { code: 'invalid-input', field: 'workItemKey' },
        };
      }

      const accountId = accountOf(context);
      const breakouts = await engine.phase({ workItemKey, accountId });
      const durationMs = Math.max(0, now() - started);
      const panelUrl = panelUrlFor(workItemKey, context);

      logger.info('rovo.action', {
        kind: 'get-breakout-phase',
        workItemKey,
        count: breakouts.length,
        status: 'ok',
        durationMs,
      });

      const items = breakouts.map((item) => ({
        collabId: item.collabId,
        workItemKey: item.workItemKey,
        phase: item.phase,
        version: item.version,
        kind: item.kind,
        replayed: item.replayed,
        seatNames: item.seatNames,
        next: item.next,
        nextStep: phaseNextStep(item.phase).label,
        panelUrl,
      }));

      if (items.length === 0) {
        return {
          message: `No breakouts found for you on ${workItemKey}. Start one on ${panelUrl} or ask me to open one with Alex, Sam or a teammate.`,
          data: { workItemKey, panelUrl, breakouts: [] },
        };
      }

      const lines = breakouts.map((item) => summarizePhase(item, panelUrl));
      return {
        message: `${String(breakouts.length)} breakout(s) on ${workItemKey}: ${lines.join(' ')}`,
        data: { workItemKey, panelUrl, breakouts: items },
      };
    },

    listWaitingDecisions: async (payload: unknown, context: unknown): Promise<ActionReply> => {
      const started = now();
      const rawFilter = field(payload, 'workItemKey');
      let filterKey: string | null = null;
      if (typeof rawFilter === 'string' && rawFilter.trim() !== '') {
        filterKey = normalizeWorkItemKey(rawFilter);
        if (filterKey === null) {
          return {
            message:
              'Give a valid Jira work item key filter, as in KAN-1, or leave it empty for all.',
            data: { code: 'invalid-input', field: 'workItemKey' },
          };
        }
      }

      const accountId = accountOf(context);
      const currentMs = now();
      const decisions = (await engine.waitingDecisions({ accountId }))
        .filter((decision) => filterKey === null || decision.workItemKey === filterKey)
        .toSorted((left, right) => left.since.localeCompare(right.since));
      const durationMs = Math.max(0, now() - started);

      logger.info('rovo.action', {
        kind: 'list-waiting-decisions',
        ...(filterKey === null ? {} : { workItemKey: filterKey }),
        count: decisions.length,
        status: 'ok',
        durationMs,
      });

      const items = decisions.map((decision) => ({
        collabId: decision.collabId,
        workItemKey: decision.workItemKey,
        decisionId: decision.decisionId,
        title: decision.title,
        since: decision.since,
        waitingFor: formatWaitAge(decision.since, currentMs),
        panelUrl: panelUrlFor(decision.workItemKey, context),
      }));

      const scope = filterKey === null ? '' : ` on ${filterKey}`;
      if (items.length === 0) {
        return {
          message: `No decisions are waiting on you${scope}.`,
          data: { workItemKey: filterKey, decisions: [] },
        };
      }

      const summary = items
        .map(
          (item) =>
            `"${item.title}" on ${item.workItemKey} (waiting ${item.waitingFor}, panel: ${item.panelUrl})`,
        )
        .join('; ');
      return {
        message: `${String(items.length)} decision(s) waiting on you${scope} (oldest first): ${summary}.`,
        data: { workItemKey: filterKey, decisions: items },
      };
    },
  };
};
