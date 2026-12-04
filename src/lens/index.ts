import type {
  AcceptLenses,
  AcceptLensRequest,
  ApproveLenses,
  ApproveLensRequest,
  LensReads,
  OpenLenses,
  OpenLensRequest,
} from '../domain';

const notBuilt = (read: string): Error => new Error(`${read} is built by the personal-lens PR`);

/** The three lens reads of Flow 2; stubs until the personal-lens PR builds them. */
export const lensReads: LensReads = {
  readForOpen: (request: OpenLensRequest): Promise<OpenLenses> =>
    Promise.reject(notBuilt(`readForOpen(${request.workItemKey})`)),
  readForAccept: (request: AcceptLensRequest): Promise<AcceptLenses> =>
    Promise.reject(notBuilt(`readForAccept(${request.workItemKey})`)),
  readForApprove: (request: ApproveLensRequest): Promise<ApproveLenses> =>
    Promise.reject(notBuilt(`readForApprove(${request.workItemKey})`)),
};
