import type { EvidenceObject, ObjectId, PersonaId, SeatId } from './types';

/**
 * The seat each persona holds in every recorded run and check set. A recorded review names the
 * claim it targets by seat, as in `B:0`, while its reply is found by persona, so a replay seats the
 * personas this way whichever of them the player invited.
 */
export const recordedSeats: Readonly<Record<PersonaId, SeatId>> = { alex: 'A', sam: 'B' };

/** How a recorded reply cites an object: `seed:<seedKey>`, since the seeded objects' ids differ on every site. */
export const seedRefPrefix = 'seed:';

/** A demo collab's seed keys, each with the object id it has in this collab. */
export type SeedObjects = Readonly<Record<string, ObjectId>>;

/** The seed key of each stored object that has one, with its object id: a card's `confluence:` id, a seeded history item's `history:` id and the rest alike. */
export const seedObjectsOf = (
  evidence: readonly Pick<EvidenceObject, 'objectId' | 'seedKey'>[],
): SeedObjects =>
  Object.fromEntries(
    evidence.flatMap(({ objectId, seedKey }) => (seedKey === null ? [] : [[seedKey, objectId]])),
  );

/** A recorded output with every string that is exactly `seed:<seedKey>` replaced by that object's id, at any depth. A seed key the collab does not hold stays as it is, so `checkCitations` fails it. */
export const resolveSeedRefs = (output: unknown, seedObjects: SeedObjects): unknown => {
  if (typeof output === 'string') {
    const seedKey = output.startsWith(seedRefPrefix) ? output.slice(seedRefPrefix.length) : null;
    return seedKey !== null && Object.hasOwn(seedObjects, seedKey) ? seedObjects[seedKey] : output;
  }
  if (Array.isArray(output)) {
    return output.map((item: unknown) => resolveSeedRefs(item, seedObjects));
  }
  if (typeof output === 'object' && output !== null) {
    return Object.fromEntries(
      Object.entries(output).map(([key, value]: [string, unknown]) => [
        key,
        resolveSeedRefs(value, seedObjects),
      ]),
    );
  }
  return output;
};
