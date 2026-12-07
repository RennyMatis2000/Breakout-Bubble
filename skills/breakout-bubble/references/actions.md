# Rovo actions reference

All three actions derive the acting account strictly from Forge's request context (`context.principal.accountId`) and answer synchronously in under 20 seconds.

## `start-breakout`

- **Inputs:**
  - `workItemKey` (string, required): Jira work item key matching `^[A-Z][A-Z0-9_]+-\d+$` (e.g. `KAN-1`). Falls back to the active Jira issue key when invoked from an issue context.
  - `invitee` (string, optional in manifest; required to open): `Alex` or `Sam` for seeded demo breakouts, or an Atlassian account ID (no whitespace) for a real teammate.
- **Idempotency:** the engine enforces a unique `active_key` per `(workItemKey, sorted seat pair)` until the breakout first closes. Repeating `start-breakout` returns the existing active breakout cleanly without opening a duplicate.
- **Returned `data` on success:** `{ collabId, workItemKey, phase, version, next, panelUrl }`.
- **On missing input:** ask the user once for the missing `workItemKey` or `invitee`.

## `get-breakout-phase`

- **Inputs:**
  - `workItemKey` (string, required): Jira work item key (or current issue context).
- **Visibility:** lists only breakouts on that work item where the caller holds a seat.
- **Returned `data`:** `{ workItemKey, panelUrl, breakouts: [{ collabId, workItemKey, phase, version, kind, replayed, seatNames, next, nextStep, panelUrl }] }`.

## `list-waiting-decisions`

- **Inputs:**
  - `workItemKey` (string, optional): restrict to one Jira work item key. Omit or leave empty to list across all work items.
- **Ordering:** oldest first by `since` (reveal or creation time), including decisions owned as a non-seated work-item assignee.
- **Returned `data`:** `{ workItemKey, decisions: [{ collabId, workItemKey, decisionId, title, since, waitingFor, panelUrl }] }`.

## Refusal codes

| Code                        | What to tell the user                                                                                             |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `invalid-input`             | Repeat which field is missing or malformed; ask for a valid key or invitee.                                       |
| `budget-spent`              | State that the site's daily breakout starts are spent and reset at `00:00 UTC` (include `retryAt`). Do not retry. |
| `not-allowed` / `not-found` | Report the refusal plainly; never probe other work items or accounts.                                             |
| `unavailable`               | Tell the user the lens read or store could not complete right now and point them to the panel.                    |
