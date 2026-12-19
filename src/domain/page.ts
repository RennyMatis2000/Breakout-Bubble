import type { CollabId, DecisionChoice, ObjectId, SeatId } from './types';

/** A link to a cited object on the decision page; the page never carries excerpts. */
export interface PageLink {
  readonly objectId: ObjectId;
  readonly title: string;
  readonly url: string;
}

/** One claim on the page: a withheld claim shows only as withheld. */
export type PageClaim =
  | {
      readonly visibility: 'visible';
      readonly text: string;
      readonly citations: readonly PageLink[];
    }
  | { readonly visibility: 'withheld' };

/** One seat's position on the page. */
export interface PagePosition {
  readonly seatName: string;
  readonly stance: string;
  readonly claims: readonly PageClaim[];
}

/** One gap on the page, with its "caught by" seat. */
export type PageGap =
  | {
      readonly visibility: 'visible';
      readonly caughtBy: string;
      readonly text: string;
      readonly status: 'agreed' | 'dismissed' | 'decided';
      readonly citations: readonly PageLink[];
    }
  | { readonly visibility: 'withheld' };

/** One decision on the page. */
export interface PageDecision {
  readonly title: string;
  readonly positions: Readonly<Record<SeatId, string>>;
  readonly choice: DecisionChoice;
  readonly ownText: string | null;
  readonly owner: string;
  readonly decidedBy: string;
  readonly reopenReason: string | null;
}

/** Everything the decision page shows, at one collab version. */
export interface DecisionPage {
  readonly collabId: CollabId;
  readonly workItemKey: string;
  readonly workItemSummary: string;
  /** Fixed per collab: the work item key, its summary and the collab id, so a lookup adopts an existing page. */
  readonly title: string;
  /** The page records it, so a repeated publish at the same version skips the write. */
  readonly collabVersion: number;
  /** The page from an earlier publish, updated as a new version after a reopen. */
  readonly pageId: string | null;
  readonly replayed: boolean;
  /** Whether the breakout is a demo: its page goes to the demo space (`demoSpaceKeys`) first, and a real breakout's to the configured or project space. */
  readonly demo: boolean;
  readonly positions: Readonly<Record<SeatId, PagePosition>>;
  readonly gaps: readonly PageGap[];
  readonly decisions: readonly PageDecision[];
}

/** What one publish did; a Confluence error carries no model output, so it gives its attempt back. */
export type PublishOutcome =
  | {
      readonly status: 'published';
      readonly pageId: string;
      readonly pageVersion: number;
      readonly url: string;
    }
  | { readonly status: 'skipped'; readonly reason: 'confluence-unavailable' }
  | { readonly status: 'error'; readonly code: string; readonly retryAfterSeconds: number };
