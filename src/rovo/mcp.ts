import type {
  CommandError,
  EvidenceKind,
  LensReads,
  ModelTurnKind,
  ObjectId,
  PanelView,
  ReviewMode,
  SeatId,
  SeatKind,
  VisibleView,
} from '../domain';
import type { EngineApi } from '../engine';
import { lensReads as defaultLensReads } from '../lens';
import { createLogger } from '../log';
import type { Logger } from '../log';
import { accountOf, field, identifierOf, panelUrlFor, workItemOf } from './context';

/** Optional dependencies for `createMcpActions`, injected in unit tests. */
export interface McpActionDeps {
  readonly lensReads?: LensReads;
  readonly logger?: Logger;
  readonly now?: () => number;
}

/** One plain evidence object returned to the external MCP client for its own seat. */
export interface McpVisibleObject {
  readonly objectId: ObjectId;
  readonly kind: EvidenceKind;
  readonly title: string;
  readonly excerpt: string;
}

/** Plain serializable snapshot of the caller's own `VisibleView` for sealing an MCP position. */
export interface McpVisibleViewPayload {
  readonly collabId: string;
  readonly seat: SeatId;
  readonly kind: ModelTurnKind;
  readonly mode: ReviewMode;
  readonly workItem: McpVisibleObject;
  readonly brief: readonly McpVisibleObject[];
  readonly lens: readonly McpVisibleObject[];
  readonly allowedObjectIds: readonly ObjectId[];
  readonly citationRule: string;
}

/** Structured reply returned by every `rovo:mcp` tool handler. */
export interface McpActionReply {
  readonly ok: boolean;
  readonly message: string;
  readonly data: unknown;
}

const citationRule =
  'Cite objects using their exact objectId as shown (for example jira-comment:10001 or confluence:65537), never a bare number. Only ids listed in allowedObjectIds may be cited.';

const toPlainObject = (object: VisibleView['workItem']): McpVisibleObject => ({
  objectId: object.objectId,
  kind: object.kind,
  title: object.title,
  excerpt: object.excerpt,
});

const serializeVisibleView = (view: VisibleView): McpVisibleViewPayload => {
  const workItem = toPlainObject(view.workItem);
  const brief = view.brief.map(toPlainObject);
  const lens = view.lens.map(toPlainObject);
  const allowedObjectIds = [
    ...new Set<ObjectId>([
      workItem.objectId,
      ...brief.map((item) => item.objectId),
      ...lens.map((item) => item.objectId),
    ]),
  ];
  return {
    collabId: view.collabId,
    seat: view.seat,
    kind: view.kind,
    mode: view.mode,
    workItem,
    brief,
    lens,
    allowedObjectIds,
    citationRule,
  };
};

const invalidInput = (message: string, fieldName: string): McpActionReply => ({
  ok: false,
  message,
  data: { code: 'invalid-input', field: fieldName, message, retryAt: null },
});

const refusalReply = (error: CommandError, extra: Record<string, unknown> = {}): McpActionReply => {
  const retryNote = error.retryAt === null ? '' : ` Resets at ${error.retryAt} (00:00 UTC).`;
  return {
    ok: false,
    message: `${error.message}${retryNote}`,
    data: { ...error, ...extra },
  };
};

interface ResolvedSeat {
  readonly workItemKey: string | null;
  readonly seat: SeatId | null;
  readonly seatKind: SeatKind | null;
}

const seatFromPanel = (panel: PanelView): ResolvedSeat => {
  if (panel.phase === 'none') {
    return { workItemKey: panel.workItemKey || null, seat: null, seatKind: null };
  }
  const seat = panel.viewer.actingAs;
  const seatKind = seat === null ? null : panel.seats[seat].kind;
  return { workItemKey: panel.workItemKey, seat, seatKind };
};

const candidateWorkItemKeysFromLog = async (
  engine: EngineApi,
  collabId: string,
  accountId: string,
): Promise<readonly string[]> => {
  const log = await engine.log({ collabId, actor: { accountId, actAs: null } });
  if (!log.ok) return [];
  const keys = new Set<string>();
  for (const entry of log.value.entries) {
    if (entry.effect !== 'read') continue;
    for (const object of entry.objects) {
      if (
        object.kind === 'object' &&
        object.objectKind === 'work_item' &&
        object.objectId.startsWith('jira:')
      ) {
        const key = object.objectId.slice('jira:'.length);
        if (key !== '') keys.add(key);
      }
    }
  }
  return [...keys];
};

const verifySeatKind = async (
  engine: EngineApi,
  collabId: string,
  accountId: string,
  knownWorkItemKey: string | null,
): Promise<ResolvedSeat> => {
  const actor = { accountId, actAs: null };
  if (knownWorkItemKey !== null) {
    const panel = await engine.panel({ workItemKey: knownWorkItemKey, collabId, actor });
    if (panel.phase !== 'none') return seatFromPanel(panel);
  }
  const candidates = await candidateWorkItemKeysFromLog(engine, collabId, accountId);
  for (const candidate of candidates) {
    if (candidate === knownWorkItemKey) continue;
    const panel = await engine.panel({ workItemKey: candidate, collabId, actor });
    if (panel.phase !== 'none') return seatFromPanel(panel);
  }
  return { workItemKey: knownWorkItemKey, seat: null, seatKind: null };
};

type ParsedReplyInput =
  | { readonly ok: true; readonly reply: unknown }
  | { readonly ok: false; readonly message: string; readonly fieldName: string };

const parseJsonString = (
  raw: string,
): { readonly ok: true; readonly value: unknown } | { readonly ok: false } => {
  try {
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch {
    return { ok: false };
  }
};

const extractPositionReply = (payload: unknown): ParsedReplyInput => {
  const rawReply = field(payload, 'reply');
  if (rawReply !== undefined) {
    if (typeof rawReply === 'string') {
      const parsed = parseJsonString(rawReply);
      if (!parsed.ok || typeof parsed.value !== 'object' || parsed.value === null) {
        return {
          ok: false,
          fieldName: 'reply',
          message: 'reply must be a JSON object with stance and claims.',
        };
      }
      return { ok: true, reply: parsed.value };
    }
    if (typeof rawReply === 'object' && rawReply !== null && !Array.isArray(rawReply)) {
      return { ok: true, reply: rawReply };
    }
    return {
      ok: false,
      fieldName: 'reply',
      message: 'reply must be an object with stance and claims.',
    };
  }

  const stance = field(payload, 'stance');
  const rawClaims = field(payload, 'claims');
  if (stance === undefined && rawClaims === undefined) {
    return {
      ok: false,
      fieldName: 'reply',
      message: 'Provide reply (with stance and claims), or stance and claims fields.',
    };
  }
  if (typeof rawClaims === 'string') {
    const parsed = parseJsonString(rawClaims);
    if (!parsed.ok || !Array.isArray(parsed.value)) {
      return {
        ok: false,
        fieldName: 'claims',
        message: 'claims must be a JSON array of { text, citations } objects.',
      };
    }
    return { ok: true, reply: { stance, claims: parsed.value } };
  }
  return { ok: true, reply: { stance, claims: rawClaims } };
};

/** Builds `rovo:mcp` tool handlers allowing an external MCP client to take a real seat, read its `VisibleView`, and seal a position via `EngineApi`. */
export const createMcpActions = (engine: EngineApi, deps: McpActionDeps = {}) => {
  const reads = deps.lensReads ?? defaultLensReads;
  const logger = deps.logger ?? createLogger();
  const now = deps.now ?? (() => Date.now());

  return {
    openMcpBreakout: async (payload: unknown, context: unknown): Promise<McpActionReply> => {
      const started = now();
      const workItemKey = workItemOf(payload);
      if (workItemKey === null) {
        return invalidInput('Give a valid Jira work item key, as in KAN-1.', 'workItemKey');
      }
      const invitee = identifierOf(field(payload, 'invitee'));
      if (invitee === null) {
        return invalidInput(
          'Give the Atlassian account ID of the teammate to invite (no spaces).',
          'invitee',
        );
      }
      const lower = invitee.toLowerCase();
      if (lower === 'alex' || lower === 'sam') {
        return invalidInput(
          'External MCP seats are allowed only on real breakouts with a teammate account ID, not demo personas.',
          'invitee',
        );
      }

      const accountId = accountOf(context);
      const result = await engine.openCollab({
        workItemKey,
        actor: { accountId, actAs: null },
        other: { kind: 'account', accountId: invitee },
        readLenses: reads.readForOpen,
        mcp: true,
      });
      const panelUrl = panelUrlFor(workItemKey, context);

      if (!result.ok) {
        const durationMs = Math.max(0, now() - started);
        logger.info('rovo.action', {
          kind: 'mcp-open-breakout',
          workItemKey,
          status: result.error.code,
          durationMs,
        });
        return refusalReply(result.error, { workItemKey, panelUrl });
      }

      const resolved = await verifySeatKind(engine, result.collabId, accountId, workItemKey);
      const durationMs = Math.max(0, now() - started);
      if (resolved.seat === null || resolved.seatKind !== 'mcp') {
        logger.info('rovo.action', {
          kind: 'mcp-open-breakout',
          collabId: result.collabId,
          workItemKey,
          phase: result.phase,
          version: result.version,
          status: 'conflict',
          durationMs,
        });
        const seatLabel = resolved.seat === null ? 'your seat' : `Seat ${resolved.seat}`;
        const kindLabel = resolved.seatKind ?? 'non-MCP';
        return {
          ok: false,
          message: `An active breakout (${result.collabId}) already exists on ${workItemKey} in phase ${result.phase}, and ${seatLabel} is a built-in ${kindLabel} seat rather than an external MCP seat. The app's model writes ${seatLabel}'s position on this breakout; open the panel at ${panelUrl}.`,
          data: {
            code: 'conflict',
            collabId: result.collabId,
            workItemKey,
            phase: result.phase,
            version: result.version,
            seat: resolved.seat,
            seatKind: resolved.seatKind,
            panelUrl,
          },
        };
      }

      logger.info('rovo.action', {
        kind: 'mcp-open-breakout',
        collabId: result.collabId,
        workItemKey,
        phase: result.phase,
        version: result.version,
        status: 'ok',
        durationMs,
      });
      return {
        ok: true,
        message: `Opened real breakout ${result.collabId} on ${workItemKey} with your seat (${resolved.seat}) assigned to external MCP (phase ${result.phase}). Once the teammate accepts and the brief is approved, read get-seat-visible-view and seal with submit-seat-position.`,
        data: {
          collabId: result.collabId,
          workItemKey,
          phase: result.phase,
          version: result.version,
          seat: resolved.seat,
          seatKind: 'mcp',
          panelUrl,
        },
      };
    },

    acceptMcpInvite: async (payload: unknown, context: unknown): Promise<McpActionReply> => {
      const started = now();
      const collabId = identifierOf(field(payload, 'collabId'));
      if (collabId === null) {
        return invalidInput('Give a valid breakout collabId.', 'collabId');
      }

      let capturedWorkItemKey = workItemOf(payload);
      const accountId = accountOf(context);
      const result = await engine.acceptInvite({
        collabId,
        actor: { accountId, actAs: null },
        readLenses: (request) => {
          capturedWorkItemKey = request.workItemKey;
          return reads.readForAccept(request);
        },
        mcp: true,
      });

      if (!result.ok) {
        const durationMs = Math.max(0, now() - started);
        logger.info('rovo.action', {
          kind: 'mcp-accept-invite',
          collabId,
          status: result.error.code,
          durationMs,
        });
        return refusalReply(result.error, { collabId });
      }

      const resolved = await verifySeatKind(
        engine,
        result.collabId,
        accountId,
        capturedWorkItemKey,
      );
      const durationMs = Math.max(0, now() - started);
      const panelUrl =
        resolved.workItemKey === null ? undefined : panelUrlFor(resolved.workItemKey, context);

      if (resolved.seat === null || resolved.seatKind !== 'mcp') {
        logger.info('rovo.action', {
          kind: 'mcp-accept-invite',
          collabId: result.collabId,
          phase: result.phase,
          version: result.version,
          status: 'conflict',
          durationMs,
        });
        const seatLabel = resolved.seat === null ? 'your seat' : `Seat ${resolved.seat}`;
        const kindLabel = resolved.seatKind ?? 'non-MCP';
        return {
          ok: false,
          message: `Breakout ${result.collabId} was already accepted as a built-in ${kindLabel} seat (${seatLabel}, phase ${result.phase}), not an external MCP seat. The app's model writes this seat's position instead of MCP.`,
          data: {
            code: 'conflict',
            collabId: result.collabId,
            phase: result.phase,
            version: result.version,
            seat: resolved.seat,
            seatKind: resolved.seatKind,
            ...(resolved.workItemKey === null ? {} : { workItemKey: resolved.workItemKey }),
            ...(panelUrl === undefined ? {} : { panelUrl }),
          },
        };
      }

      logger.info('rovo.action', {
        kind: 'mcp-accept-invite',
        collabId: result.collabId,
        phase: result.phase,
        version: result.version,
        status: 'ok',
        durationMs,
      });
      return {
        ok: true,
        message: `Accepted invitation for breakout ${result.collabId} as an external MCP seat (Seat ${resolved.seat}, phase ${result.phase}). Once the initiator approves the brief, call get-seat-visible-view during sealing.`,
        data: {
          collabId: result.collabId,
          phase: result.phase,
          version: result.version,
          seat: resolved.seat,
          seatKind: 'mcp',
          ...(resolved.workItemKey === null ? {} : { workItemKey: resolved.workItemKey }),
          ...(panelUrl === undefined ? {} : { panelUrl }),
        },
      };
    },

    getSeatVisibleView: async (payload: unknown, context: unknown): Promise<McpActionReply> => {
      const started = now();
      const collabId = identifierOf(field(payload, 'collabId'));
      if (collabId === null) {
        return invalidInput('Give a valid breakout collabId.', 'collabId');
      }

      const accountId = accountOf(context);
      const result = await engine.getSeatVisibleView({
        collabId,
        actor: { accountId, actAs: null },
      });
      const durationMs = Math.max(0, now() - started);

      if (!result.ok) {
        logger.info('rovo.action', {
          kind: 'mcp-get-visible-view',
          collabId,
          status: result.error.code,
          durationMs,
        });
        if (result.error.code === 'wrong-phase') {
          return {
            ok: false,
            message: `${result.error.message} If the breakout is not in phase sealing yet, call get-breakout-phase to check its phase and retry once the brief is approved.`,
            data: { ...result.error, collabId },
          };
        }
        return refusalReply(result.error, { collabId });
      }

      const serialized = serializeVisibleView(result.value);
      logger.info('rovo.action', {
        kind: 'mcp-get-visible-view',
        collabId,
        count: serialized.allowedObjectIds.length,
        status: 'ok',
        durationMs,
      });
      return {
        ok: true,
        message: `Visible view for seat ${serialized.seat} on breakout ${collabId}: ${String(serialized.allowedObjectIds.length)} citable object(s). ${citationRule}`,
        data: serialized,
      };
    },

    submitSeatPosition: async (payload: unknown, context: unknown): Promise<McpActionReply> => {
      const started = now();
      const collabId = identifierOf(field(payload, 'collabId'));
      if (collabId === null) {
        return invalidInput('Give a valid breakout collabId.', 'collabId');
      }

      const extracted = extractPositionReply(payload);
      if (!extracted.ok) {
        return invalidInput(extracted.message, extracted.fieldName);
      }

      const accountId = accountOf(context);
      const result = await engine.submitPosition({
        collabId,
        actor: { accountId, actAs: null },
        reply: extracted.reply,
      });
      const durationMs = Math.max(0, now() - started);

      if (!result.ok) {
        logger.info('rovo.action', {
          kind: 'mcp-submit-position',
          collabId,
          status: result.error.code,
          durationMs,
        });
        if (result.error.code === 'conflict') {
          return {
            ok: false,
            message: `${result.error.message} If retrying after a crash, treat this conflict as already sealed.`,
            data: { ...result.error, collabId, alreadySealed: true },
          };
        }
        return refusalReply(result.error, { collabId, alreadySealed: false });
      }

      const revealed = result.phase !== 'sealing';
      logger.info('rovo.action', {
        kind: 'mcp-submit-position',
        collabId: result.collabId,
        phase: result.phase,
        version: result.version,
        status: 'ok',
        durationMs,
      });
      return {
        ok: true,
        message: revealed
          ? `Position sealed on breakout ${result.collabId} and the round is now ${result.phase} (v${String(result.version)}). Review and answer turns run on the app's models.`
          : `Position sealed on breakout ${result.collabId} (v${String(result.version)}). Waiting for the other seat to seal before reveal.`,
        data: {
          collabId: result.collabId,
          phase: result.phase,
          version: result.version,
          revealed,
          alreadySealed: false,
        },
      };
    },
  };
};
