import { crosses, evidenceLimits, revealedClaims } from '../domain';
import type {
  AccountId,
  CollabState,
  Decision,
  IsoTime,
  LensObject,
  ObjectId,
  PersonaId,
  Readers,
  ScenarioId,
  SeatId,
  SeededHistory,
  SeedHistoryItem,
} from '../domain';
import type { CollabStore, MemoryOwner } from './contract';

/**
 * The seat whose decision memory `openCollab` or `acceptInvite` adds, and who holds the other seat,
 * which the earlier breakout's participants decide the readers for: a persona seat, played by an
 * account, or a real account, whose other seat may not be known.
 */
export type MemorySeat =
  | {
      readonly kind: 'persona';
      readonly seat: SeatId;
      readonly persona: PersonaId;
      readonly other: PersonaId;
      readonly scenarioId: ScenarioId;
      readonly player: AccountId;
    }
  | {
      readonly kind: 'account';
      readonly seat: SeatId;
      readonly accountId: AccountId;
      readonly other: AccountId | null;
    };

/** One memory item for a seat's lens, with its readers. */
export interface MemoryItem {
  readonly object: LensObject;
  readonly readers: Readers;
}

interface Remembered {
  readonly order: string;
  readonly objectId: ObjectId;
  readonly seedKey: string | null;
  readonly title: string;
  readonly outcome: string;
  readonly reason: string;
  readonly sourceUrl: string;
  readonly otherReads: boolean;
}

/** The link of an earlier breakout's decision page. */
export const decisionPageUrl = (pageId: string): string =>
  `/wiki/pages/viewpage.action?pageId=${encodeURIComponent(pageId)}`;

const orderOf = (decidedAt: IsoTime | null, id: string): string => `${decidedAt ?? ''} ${id}`;

const firstCrossedClaim = (state: CollabState, seat: SeatId): string =>
  revealedClaims(state).find(
    (item) =>
      item.seat === seat &&
      crosses(item.decision, state.holds, {
        collabId: state.collab.id,
        itemKind: 'claim',
        itemId: item.claim.id,
        owner: item.seat,
      }),
  )?.claim.text ?? '';

const fromDecision = (
  decision: Decision,
  state: CollabState,
  seat: MemorySeat,
): Remembered | null => {
  const { collab } = state;
  if (decision.choice === null) return null;
  const seats = state.seats.filter((row) => row.collabId === collab.id);
  const dismissed = state.gaps.find(
    (gap) =>
      gap.collabId === collab.id &&
      decision.gapIds.includes(gap.id) &&
      gap.dismissedReason !== null,
  )?.dismissedReason;
  const own = decision.choice === 'own';
  const otherReads =
    seat.kind === 'persona'
      ? seats.some((row) => row.persona === seat.other)
      : collab.pageId === null &&
        seat.other !== null &&
        seats.some((row) => row.accountId === seat.other);
  return {
    order: orderOf(decision.decidedAt, decision.id),
    objectId: collab.pageId === null ? `decision:${decision.id}` : `confluence:${collab.pageId}`,
    seedKey: null,
    title: decision.title,
    outcome: own ? (decision.ownText ?? '') : decision.positions[decision.choice],
    reason: dismissed ?? (own ? '' : firstCrossedClaim(state, decision.choice)),
    sourceUrl:
      collab.pageId === null ? `/browse/${collab.workItemKey}` : decisionPageUrl(collab.pageId),
    otherReads,
  };
};

const fromHistory = (
  item: SeedHistoryItem,
  other: PersonaId,
  links: ReadonlyMap<string, string>,
): Remembered => ({
  order: orderOf(item.decidedAt, item.seedKey),
  objectId: `history:${item.seedKey}`,
  seedKey: item.seedKey,
  title: item.title,
  outcome: item.outcome,
  reason: item.reason,
  sourceUrl: links.get(item.workItemSeedKey) ?? '',
  otherReads: item.participants.includes(other),
});

/** `text` cut to at most `chars` characters, ending in an ellipsis when anything was dropped. */
export const cut = (text: string, chars: number): string => {
  if (text.length <= chars) return text;
  if (chars <= 0) return '';
  return `${text.slice(0, chars - 1)}\u2026`;
};

const titleChars = Math.floor(evidenceLimits.memoryItemChars / 4);
const outcomeLabel = 'Outcome: ';
const reasonLabel = ' | Reason: ';
const titleSeparator = ': ';
const joinSeparator = '; ';

const shareOf = (first: number, second: number, chars: number): readonly [number, number] => {
  if (first + second <= chars) return [first, second];
  const half = Math.floor(chars / 2);
  if (first <= half) return [first, chars - first];
  if (second <= half) return [chars - second, second];
  return [half, chars - half];
};

const summary = (entry: Remembered, title: string, titled: boolean, objectId: ObjectId): string => {
  const reason = entry.reason === entry.outcome ? '' : entry.reason;
  const prefix = `${titled ? `${title}${titleSeparator}` : ''}${outcomeLabel}`;
  const fixed =
    objectId.length +
    title.length +
    2 * joinSeparator.length +
    prefix.length +
    (reason === '' ? 0 : reasonLabel.length);
  const [outcomeChars, reasonChars] = shareOf(
    entry.outcome.length,
    reason.length,
    Math.max(0, evidenceLimits.memoryItemChars - fixed),
  );
  return `${prefix}${cut(entry.outcome, outcomeChars)}${reason === '' ? '' : `${reasonLabel}${cut(reason, reasonChars)}`}`;
};

const itemOf = (seat: SeatId, group: readonly Remembered[]): MemoryItem | null => {
  const [first] = group;
  if (first === undefined) return null;
  const otherReads = group.every((entry) => entry.otherReads);
  const titles = group.map((entry) => cut(entry.title, titleChars));
  const title = titles.join(joinSeparator);
  const excerpt = group
    .map((entry, at) => summary(entry, titles[at] ?? '', group.length > 1, first.objectId))
    .join(joinSeparator);
  return {
    object: {
      objectId: first.objectId,
      seedKey: first.seedKey,
      kind: 'memory',
      title,
      excerpt,
      sourceUrl: first.sourceUrl,
      linkedToWorkItem: false,
      restricted: false,
      parentWorkItemKey: null,
    },
    readers: { A: seat === 'A' || otherReads, B: seat === 'B' || otherReads },
  };
};

/**
 * A seat's decision memory (0013, architecture.md Flow 2): the three most recent decisions its
 * person or persona owned and decided in closed, non-replayed breakouts, from the store's memory
 * query, merged for a persona with its seeded history, newest first. Each becomes a `memory` item
 * holding its title, outcome (the chosen position, or the owner's own text) and reason (the owner's
 * own text, or the chosen position's first claim that crossed), with a link. An item's id is the
 * earlier breakout's decision page (`confluence:ID`) when it has one, otherwise `decision:ID`, or
 * `history:KEY` for seeded history; decisions recorded on one page share that page's item, which
 * holds each of them. A persona seat's items, and an account seat's items without a page, are
 * readable by the other seat when it took part in the earlier breakout; an account seat's page
 * items start readable by their own seat alone, for the accept and approve reader checks to widen.
 */
export const readMemory = async (
  store: CollabStore,
  seededHistory: SeededHistory,
  seat: MemorySeat,
  links: ReadonlyMap<string, string>,
): Promise<readonly MemoryItem[]> => {
  const owner: MemoryOwner =
    seat.kind === 'persona'
      ? { persona: seat.persona, scenarioId: seat.scenarioId, player: seat.player }
      : { accountId: seat.accountId };
  const decisions = await store.recentDecisions(owner);
  const states = new Map(
    await Promise.all(
      [...new Set(decisions.map((decision) => decision.collabId))].map(
        async (collabId) => [collabId, await store.load(collabId)] as const,
      ),
    ),
  );
  const history =
    seat.kind === 'persona'
      ? (seededHistory[seat.scenarioId]?.[seat.persona] ?? []).map((item) =>
          fromHistory(item, seat.other, links),
        )
      : [];
  const remembered = [
    ...decisions.flatMap((decision) => {
      const state = states.get(decision.collabId);
      const entry = state == null ? null : fromDecision(decision, state, seat);
      return entry === null ? [] : [entry];
    }),
    ...history,
  ]
    .sort((left, right) => (left.order < right.order ? 1 : left.order > right.order ? -1 : 0))
    .slice(0, evidenceLimits.memoryItems);
  const groups = new Map<ObjectId, Remembered[]>();
  for (const entry of remembered) {
    groups.set(entry.objectId, [...(groups.get(entry.objectId) ?? []), entry]);
  }
  return [...groups.values()].flatMap((group) => {
    const item = itemOf(seat.seat, group);
    return item === null ? [] : [item];
  });
};
