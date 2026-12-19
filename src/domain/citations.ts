import type { ObjectId } from './types';
import type { VisibleView } from './visible';

/** The citations of one part of a reply, and the path the reason names, as in `claims[0].citations`. */
export interface CitedPart {
  readonly path: string;
  readonly citations: readonly ObjectId[];
}

/** Whether every citation is in the seat's visible set; the reason names each path that is not, never the cited text. */
export type CitationCheck =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly outside: readonly ObjectId[];
    };

/** Every object a view shows its agent: the work item, the approved brief, the seat's own lens and the objects the other side's claims cite, which reach a review turn only with claims that cross. */
export const visibleObjectIds = (view: VisibleView): ReadonlySet<ObjectId> =>
  new Set([
    ...[view.workItem, ...view.brief, ...view.lens].map((object) => object.objectId),
    ...view.otherClaims.flatMap((claim) => claim.citations),
  ]);

/** Why a review with gaps fails when its view shows no claim of the other side: every gap must go, so the reason names no path and stays short enough for a retry's prompt. */
export const noTargetsReason =
  'gaps must be empty: this prompt shows no claim of the other side to target';

/** Whether every gap of a review targets a claim of the other side that the review's view shows; the reason names each failing path, never the reply's text; when the view shows none at all, the reason is `noTargetsReason`. */
export const checkTargets = (
  view: VisibleView,
  targets: readonly string[],
): { readonly ok: true } | { readonly ok: false; readonly reason: string } => {
  const shown = new Set(view.otherClaims.map((claim) => claim.id));
  if (shown.size === 0 && targets.length > 0) return { ok: false, reason: noTargetsReason };
  const paths = targets.flatMap((target, at) =>
    shown.has(target) ? [] : [`gaps[${String(at)}].targetClaim`],
  );
  return paths.length === 0
    ? { ok: true }
    : {
        ok: false,
        reason: `${paths.join(', ')} ${paths.length === 1 ? 'is not the id' : 'are not ids'} of a claim of the other side shown in this prompt`,
      };
};

/**
 * Checks a reply's citations against the seat's `VisibleView` (architecture.md, Flow 4, step 3): a
 * citation of any object the view does not show, the other seat's objects included, fails the
 * reply. The reason lists the failing paths, as in `claims[1].citations[0]`, so the retry can carry
 * it back to the model without quoting the reply.
 */
export const checkCitations = (view: VisibleView, parts: readonly CitedPart[]): CitationCheck => {
  const visible = visibleObjectIds(view);
  const paths: string[] = [];
  const outside: ObjectId[] = [];
  for (const part of parts) {
    part.citations.forEach((objectId, at) => {
      if (visible.has(objectId)) return;
      paths.push(`${part.path}[${String(at)}]`);
      if (!outside.includes(objectId)) outside.push(objectId);
    });
  }
  return paths.length === 0
    ? { ok: true }
    : {
        ok: false,
        reason: `${paths.join(', ')} cite${paths.length === 1 ? 's' : ''} an object outside your evidence`,
        outside,
      };
};
