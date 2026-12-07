# Breakout Bubble lifecycle and guarantees

## Phase machine

| Phase       | Meaning                                                                                                              | Pending step (`next`) |
| ----------- | -------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `invited`   | Real breakout opened; waiting on the invited teammate to opt in before their lens is read                            | `accept`              |
| `briefing`  | Both lenses ready (demo open reads both personas immediately); initiator may remove brief items and approve          | `approve-brief`       |
| `sealing`   | Both agents write independent sealed positions asynchronously                                                        | `agents`              |
| `reviewing` | Both positions revealed atomically; agents cross-review and may ask up to 2 questions per side                       | `agents`              |
| `escalated` | Differing stances and judgement gaps routed to their owners                                                          | `decisions`           |
| `recording` | Publish turn writing or updating the Confluence decision page and Jira remote link                                   | `recording`           |
| `closed`    | Recorded in Confluence (or marked skipped when Confluence is absent); non-decider may click **I disagree** to reopen | `none`                |
| `declined`  | Invitee declined the invitation (end state)                                                                          | `none`                |
| `withdrawn` | Initiator withdrew before completion (end state)                                                                     | `none`                |

## Privacy and crossing boundaries

1. **Read while present:** real account lenses run strictly as the signed-in person (`asUser()`) during `open`, `accept`, and `approve`. No background impersonation occurs.
2. **Removed brief items stay out:** anything removed during `briefing` is stripped from both seats' `VisibleView`s (beyond a seat's own card and memory).
3. **Restricted comments never cross:** role- or group-restricted Jira comments remain owner-only permanently.
4. **Status-only Rovo surface:** Rovo actions intentionally return only IDs, phases, wait durations, decision titles, and panel links — never excerpts, claims, gaps, or answers.

## Echo detection and owner routing

- **Echo check (`echo()`):** pure code check at reveal with zero model calls. Fires when both stances match (normalised) and citation Jaccard is `>= 0.5`, switching both review turns into `devils-advocate` mode.
- **Owner routing (`routeOwner()`):** matches the decision domain to a seat (`product` -> Alex, `backend` -> Sam in demos; initiator on tie), falling back to the work item's assignee on real breakouts, then to the initiator.
