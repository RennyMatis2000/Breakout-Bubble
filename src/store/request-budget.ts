import type { SqlExecutor } from './sql-store';

/** Fixed per-installation windows. A refresh storm must not spend the slots reserved for decisions. */
export const siteLimits = {
  read: { minute: 90, day: 720 },
  change: { minute: 36, day: 240 },
  setup: { minute: 4, day: 12 },
  status: { minute: 12, day: 60 },
  integration: { minute: 16, day: 80 },
} as const;

export type RequestKind = keyof typeof siteLimits;

/** At most five rows. Forge provides a separate database for each installation. */
export const createRequestBudgetTable = `CREATE TABLE IF NOT EXISTS request_budget (
  bucket VARCHAR(24) NOT NULL PRIMARY KEY,
  minute_slot BIGINT NOT NULL,
  minute_used BIGINT NOT NULL,
  day_slot BIGINT NOT NULL,
  day_used BIGINT NOT NULL
)`;

const take = `UPDATE request_budget
SET minute_used = CASE WHEN minute_slot = ? THEN minute_used + 1 ELSE 1 END,
    minute_slot = ?,
    day_used = CASE WHEN day_slot = ? THEN day_used + 1 ELSE 1 END,
    day_slot = ?
WHERE bucket = ?
  AND (minute_slot < ? OR (minute_slot = ? AND minute_used < ?))
  AND (day_slot < ? OR (day_slot = ? AND day_used < ?))`;

const first = `INSERT IGNORE INTO request_budget
  (bucket, minute_slot, minute_used, day_slot, day_used) VALUES (?, ?, 1, ?, 1)`;

/** Admit in one guarded update, with a unique insert for a new bucket. Concurrent first calls retry
 * the update. A late caller cannot reset a newer window, and no counters live in process memory. */
export const createSiteAdmission =
  (
    db: Pick<SqlExecutor, 'modify'>,
    ensureTable: (error: unknown) => Promise<unknown>,
    now: () => number = Date.now,
  ) =>
  async (kind: RequestKind): Promise<boolean> => {
    const minute = Math.floor(now() / 60_000);
    const day = Math.floor(minute / 1440);
    const limit = siteLimits[kind];
    const update = () =>
      db.modify(take, [
        minute,
        minute,
        day,
        day,
        kind,
        minute,
        minute,
        limit.minute,
        day,
        day,
        limit.day,
      ]);
    let admitted: number;
    try {
      admitted = await update();
    } catch (error) {
      await ensureTable(error);
      admitted = await update();
    }
    if (admitted === 1) return true;
    if ((await db.modify(first, [kind, minute, day])) === 1) return true;
    return (await update()) === 1;
  };
