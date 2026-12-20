import { crosses, otherSeat, resolvableGaps, revealedClaims, revealedStances } from '../domain';
import type {
  AccountId,
  CollabState,
  CommandResult,
  Decision,
  DecisionChoice,
  DecisionOwner,
  DecisionPage,
  ObjectId,
  PageGap,
  PageLink,
  PagePosition,
  RevealedClaim,
  SeatId,
} from '../domain';
import type { EngineApi } from './api';
import { refused, succeeded } from './core';
import type { Core } from './core';
import { isOwner } from './seats';

/** The longest own answer or dismissal reason a person may write. */
export const decisionTextChars = 2_000;

/** The longest decision page title Confluence accepts. */
export const pageTitleChars = 255;

/** What a held stance shows on the decision page, since a page stance is plain text. */
export const withheldStance = 'Withheld';

/** The commands of Flow 7 that decide, dismiss and reassign; each is a short series of single statements, safe to repeat. */
export type DecisionCommands = Pick<EngineApi, 'decide' | 'dismissGap' | 'reassign'>;

const choices: readonly DecisionChoice[] = ['A', 'B', 'own'];

const openStatuses = ['open', 'reopened'] as const;

/** A person's own answer or reason, trimmed, or null when it is blank or longer than `decisionTextChars`. */
export const cleanText = (text: string | null): string | null => {
  const trimmed = text?.trim() ?? '';
  return trimmed === '' || trimmed.length > decisionTextChars ? null : trimmed;
};

const decisionOf = (state: CollabState, decisionId: string): Decision | undefined =>
  state.decisions.find((row) => row.collabId === state.collab.id && row.id === decisionId);

/** The display name of an account in a collab: its seat's name, else the assignee's, else a plain label. */
export const accountName = (state: CollabState, accountId: AccountId): string =>
  state.seats.find((row) => row.collabId === state.collab.id && row.accountId === accountId)
    ?.displayName ??
  (state.collab.assignee?.accountId === accountId
    ? state.collab.assignee.displayName
    : 'A teammate');

/** The display name of a decision's owner. */
export const ownerName = (state: CollabState, owner: DecisionOwner): string =>
  'seat' in owner
    ? (state.seats.find((row) => row.collabId === state.collab.id && row.seat === owner.seat)
        ?.displayName ?? '')
    : accountName(state, owner.accountId);

/** The display name of whoever decided: the owner seat's name when its account decided, as on a demo breakout where one account holds both seats. */
export const deciderName = (state: CollabState, decision: Decision): string | null => {
  const { decidedBy, owner } = decision;
  if (decidedBy === null) return null;
  if ('seat' in owner) {
    const seat = state.seats.find(
      (row) => row.collabId === state.collab.id && row.seat === owner.seat,
    );
    if (seat?.accountId === decidedBy) return seat.displayName;
  }
  return accountName(state, decidedBy);
};

/** The decision a gap waits on, if any. */
export const decisionOfGap = (state: CollabState, gapId: string): Decision | undefined =>
  state.decisions.find((row) => row.collabId === state.collab.id && row.gapIds.includes(gapId));

const crossesToOther = (state: CollabState, item: RevealedClaim): boolean =>
  crosses(item.decision, state.holds, {
    collabId: state.collab.id,
    itemKind: 'claim',
    itemId: item.claim.id,
    owner: item.seat,
  });

/** The decision page's fixed title: the work item key, its summary cut to fit and the collab id, so a lookup by title adopts a page an earlier attempt made. */
export const decisionPageTitle = (
  workItemKey: string,
  summary: string,
  collabId: string,
): string => {
  const head = `${workItemKey}: `;
  const tail = ` (breakout ${collabId})`;
  return `${head}${summary.slice(0, Math.max(0, pageTitleChars - head.length - tail.length))}${tail}`;
};

/**
 * The decision page at the collab's current version (architecture.md, Flow 7, step 2), from stored
 * state and failing closed: each position's stance and claims only as `crosses` lets them through
 * to the other side, otherwise withheld; each cited object as a link, never an excerpt; every gap
 * that took part in resolution (agreed, dismissed or decided) and still crosses, every other gap
 * only as withheld; and every decided decision with its owner and decider by name.
 */
export const decisionPage = (state: CollabState): DecisionPage => {
  const { collab } = state;
  const evidence = state.evidence.filter((row) => row.collabId === collab.id);
  const linkOf = (objectId: ObjectId): PageLink => {
    const row = evidence.find((candidate) => candidate.objectId === objectId);
    return { objectId, title: row?.title ?? objectId, url: row?.sourceUrl ?? '' };
  };
  const nameOf = (seat: SeatId): string =>
    state.seats.find((row) => row.collabId === collab.id && row.seat === seat)?.displayName ?? '';
  const claims = revealedClaims(state);
  const stances = revealedStances(state);
  const positionOf = (seat: SeatId): PagePosition => {
    const stance = stances.find((item) => item.seat === seat);
    return {
      seatName: nameOf(seat),
      stance:
        stance !== undefined && crossesToOther(state, stance) ? stance.claim.text : withheldStance,
      claims: claims
        .filter((item) => item.seat === seat)
        .map((item) =>
          crossesToOther(state, item)
            ? {
                visibility: 'visible',
                text: item.claim.text,
                citations: item.claim.citations.map(linkOf),
              }
            : { visibility: 'withheld' },
        ),
    };
  };
  const visible = new Map(resolvableGaps(state).map((item) => [item.gap.id, item.gap]));
  const gaps = state.gaps
    .filter((row) => row.collabId === collab.id)
    .toSorted((left, right) => left.id.localeCompare(right.id))
    .map((row): PageGap => {
      const gap = visible.get(row.id);
      const decided = decisionOfGap(state, row.id)?.status === 'decided';
      const status =
        gap?.status === 'agreed' || gap?.status === 'dismissed'
          ? gap.status
          : decided
            ? 'decided'
            : null;
      return gap === undefined || status === null
        ? { visibility: 'withheld' }
        : {
            visibility: 'visible',
            caughtBy: nameOf(gap.raisedBy),
            text: gap.text,
            status,
            citations: gap.citations.map(linkOf),
          };
    });
  const workItem = evidence.find((row) => row.objectId === `jira:${collab.workItemKey}`);
  const summary = workItem?.title ?? collab.workItemKey;
  return {
    collabId: collab.id,
    workItemKey: collab.workItemKey,
    workItemSummary: summary,
    title: decisionPageTitle(collab.workItemKey, summary, collab.id),
    collabVersion: collab.version,
    pageId: collab.pageId,
    replayed: collab.replayed,
    demo: collab.kind === 'demo',
    positions: { A: positionOf('A'), B: positionOf('B') },
    gaps,
    decisions: state.decisions
      .filter((row) => row.collabId === collab.id && row.status === 'decided')
      .flatMap((row) =>
        row.choice === null
          ? []
          : [
              {
                title: row.title,
                positions: row.positions,
                choice: row.choice,
                ownText: row.ownText,
                owner: ownerName(state, row.owner),
                decidedBy: deciderName(state, row) ?? '',
                reopenReason: row.reopenReason,
              },
            ],
      ),
  };
};

/** Builds the decision commands over the shared core. */
export const createDecisionCommands = (core: Core): DecisionCommands => {
  const { store } = core;

  const finish = async (state: CollabState, changed: boolean): Promise<CommandResult> => {
    const after = await core.ensureFollowUps(state.collab.id);
    if (changed && after !== null) await core.notify(after.collab);
    return succeeded(after?.collab ?? state.collab);
  };

  const decideRow = (
    state: CollabState,
    decision: Decision,
    accountId: AccountId,
    choice: DecisionChoice,
    ownText: string | null,
  ): Promise<number> =>
    store.update(
      'decision',
      { id: decision.id, collabId: state.collab.id, status: { in: [...openStatuses] } },
      {
        status: 'decided',
        choice,
        ownText,
        decidedBy: accountId,
        decidedAt: core.now(),
        decidedVersion: state.collab.version,
      },
    );

  const notEscalated = refused('wrong-phase', 'This breakout is not waiting on decisions.');
  const alreadyMade = refused('wrong-phase', 'This decision is already made.');

  const decide: DecisionCommands['decide'] = async (input) => {
    const state = await store.load(input.collabId);
    if (state === null) return refused('not-found', 'No such breakout.');
    const decision = decisionOf(state, input.decisionId);
    if (decision === undefined) return refused('not-found', 'No such decision.');
    if (!isOwner(state, input.actor, decision.owner)) {
      return refused('not-allowed', 'Only the owner of this decision can decide it.');
    }
    if (decision.status === 'decided') return finish(state, false);
    if (state.collab.phase !== 'escalated') return notEscalated;
    if (!choices.includes(input.choice)) {
      return refused('invalid-input', 'Pick position A, position B or your own answer.');
    }
    const ownText = input.choice === 'own' ? cleanText(input.ownText) : null;
    if (input.choice === 'own' && ownText === null) {
      return refused(
        'invalid-input',
        `Write your own answer in 1 to ${String(decisionTextChars)} characters.`,
      );
    }
    const changed = await decideRow(state, decision, input.actor.accountId, input.choice, ownText);
    return finish(state, changed > 0);
  };

  const dismissGap: DecisionCommands['dismissGap'] = async (input) => {
    const state = await store.load(input.collabId);
    if (state === null) return refused('not-found', 'No such breakout.');
    const gap = state.gaps.find(
      (row) => row.collabId === state.collab.id && row.id === input.gapId,
    );
    const target = gap === undefined ? null : otherSeat(gap.raisedBy);
    if (gap === undefined || target === null) return refused('not-found', 'No such gap.');
    const decision = decisionOfGap(state, gap.id);
    if (decision === undefined) {
      return refused('not-allowed', 'Only a gap that waits on a decision can be dismissed.');
    }
    if (!isOwner(state, input.actor, decision.owner)) {
      return refused('not-allowed', 'Only the owner of its decision can dismiss this gap.');
    }
    if (decision.status === 'decided') {
      return gap.status === 'dismissed' ? finish(state, false) : alreadyMade;
    }
    if (state.collab.phase !== 'escalated') return notEscalated;
    const reason = cleanText(input.reason);
    if (reason === null) {
      return refused(
        'invalid-input',
        `Give a reason in 1 to ${String(decisionTextChars)} characters.`,
      );
    }
    const dismissed = await store.update(
      'gap',
      { id: gap.id, collabId: state.collab.id, status: 'open' },
      { status: 'dismissed', dismissedReason: reason },
    );
    const decided = await decideRow(state, decision, input.actor.accountId, target, null);
    return finish(state, dismissed + decided > 0);
  };

  const reassign: DecisionCommands['reassign'] = async (input) => {
    const state = await store.load(input.collabId);
    if (state === null) return refused('not-found', 'No such breakout.');
    const decision = decisionOf(state, input.decisionId);
    if (decision === undefined) return refused('not-found', 'No such decision.');
    const { owner, reassignedFrom } = decision;
    if (!isOwner(state, input.actor, owner)) {
      return reassignedFrom !== null && isOwner(state, input.actor, reassignedFrom)
        ? finish(state, false)
        : refused('not-allowed', 'Only the owner of this decision can reassign it.');
    }
    if (decision.status === 'decided') return alreadyMade;
    if (state.collab.phase !== 'escalated') return notEscalated;
    if (reassignedFrom !== null) {
      return refused('not-allowed', 'A decision can be reassigned once.');
    }
    const to: DecisionOwner =
      'seat' in owner
        ? { seat: otherSeat(owner.seat) ?? state.collab.initiatorSeat }
        : { seat: state.collab.initiatorSeat };
    const changed = await store.update(
      'decision',
      { id: decision.id, collabId: state.collab.id, status: { in: [...openStatuses] } },
      { owner: to, reassignedFrom: owner },
    );
    return finish(state, changed > 0);
  };

  return { decide, dismissGap, reassign };
};
