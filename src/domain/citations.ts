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

/** Every object a view shows its agent: the work item, the approved brief and the seat's own lens. */
export const visibleObjectIds = (view: VisibleView): ReadonlySet<ObjectId> =>
  new Set([view.workItem, ...view.brief, ...view.lens].map((object) => object.objectId));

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
