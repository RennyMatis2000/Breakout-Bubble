# 0003. Persona seats read seeded, tagged objects as the app; a real seat's lens is read as that person while they are present, when they open or accept a breakout

- Status: Accepted (the recommendation)
- Area: Auth and identity · Reversibility: hard · Call: technical
- Date: 2026-12-04

## Context

A judge plays both seats from one account. Reading an absent person's data needs offline impersonation (Preview; site admins may be ineligible), and checking another person's access needs Jira or Confluence admin rights (the bulk and content permission checks). Revised 4 Dec 2026 at the owner's request, to simplify the architecture.

## Options

| Option | Tradeoff |
|---|---|
| **Read while present** (chosen, recommended) | No impersonation, snapshots or admin rights; each real invitee accepts each breakout, so an agent never joins while its person is away. |
| Two sources, one interface | Agents can join while their person is away; needs offline impersonation (Preview), a snapshot fallback and lens turns in the queue. |
| App reads plus permission checks | No impersonation; checking another user's access needs Administer Jira and Confluence Administrator rights (bulk and content permission checks), which the app may lack. |

## Decision

Read while present. It removes offline impersonation, the snapshot fallback and the lens turns, and needs no admin rights; consent per breakout is clearer, and the judge path, which uses personas, is unchanged.

Prototype to settle it: Day 1: inside a resolver, time a real-seat lens read plus the visibility search (JQL key in, CQL id in) as the present user, against the resolver's 25 s and a Rovo action's 20 s.

## Consequences

- A LensSource interface has two implementations: PersonaLensSource (seeded, tagged objects read as the app, readers from the tags) and AccountLensSource (read as the present user with asUser(), plus which of the other seat's objects that user can read).
- The initiator's lens is read when they open the breakout; the invitee's lens, and which of the initiator's objects they can read, when they accept; which of the invitee's objects the initiator can read, when the initiator approves the brief. Each read runs in that person's own resolver call or Rovo action.
- A real collab waits as invited until the invitee accepts or declines; the initiator may withdraw. Accepting is consent for that breakout only. Revised 4 Dec 2026: this replaces the standing opt-in and offline impersonation, and no scope needs allowImpersonation.
- The acting account always comes from Forge's request context, never from the client payload.
- A collab is either a demo collab (two personas; one account may act for both) or a real collab (two real accounts; each acts only for its own seat).
- For two-account testing before link sharing, the second account is added as an app contributor.
