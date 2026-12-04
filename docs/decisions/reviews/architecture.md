# Cross-model review: architecture.md (4 Dec 2026)

## Intent

`architecture.md` must let the build proceed from the records: every module, table and flow buildable by two developers in parallel from PR-0's contract, each feature's `done_means` reachable, the sharing rule of [0004](../0004-sharing-rules.md) enforced in code, and the checked breakout flow ([flows/collab.md](../flows/collab.md)) safe under at-least-once delivery, lease expiry and crashes between any two SQL statements. The review covered the version after the "read while present" simplification of [0003](../0003-seats-identity.md).

## Findings

Each finding was judged against the doc it names. The three TLC counterexamples were rerun with TLC 2 on Java 21 in the seat's folder and reproduced: `collab2dec` (temporal property violated: the collab never records), `collab_nofence2` (`NoLeaseClobber` violated) and `collab_failedpos` (`NoFailedTurnWithSavedPos` violated). Every Critical and High finding is fixed in `architecture.md`; the Medium ones cost a line or two each and are fixed as well. The last nine findings, from "Ask questions crossed sides unchecked" on, are the Claude seat's: each was proved by the run or the record line it quotes, against a copy of the docs without the earlier reviews, and none repeats an earlier finding, though three extend one, as each says. The Claude seat's TLC runs used a small hold model (`holds.tla`: the reveal statement, the `hold` insert, a crash between them, share, decline and a peer read) and Python step traces of Flows 6, 7, 9 and 10 (`flows.py`), both kept in the seat's scratch folder.

### Critical: A removed brief item still reaches the agents' prompts

Flow 3 built each view from "the seat's own lens plus the approved brief", and every proposed item comes from the initiator's own lens, so removing it from the brief left it in the initiator's prompt, and in the invitee's when their lens held it too. This fails the `brief` feature's `done_means` ("the log shows the removed item in neither agent's prompt") on its normal path. Fix: `visibleSet()` drops every removed object from both seats' views, own lenses included (Flows 3 and 4).

### Critical: Held gaps were resolved as agreed or turned into decisions

Flow 5 held gaps that cite a private object, but Flow 6 resolved every gap by `needs_judgement` alone, so an unshared held gap became "agreed" or a decision routed to the other person and printed on the Confluence page. That breaks 0004 ("every crossing item ... must cite only objects whose readers include both participants") on the path the seeder is built to show, since each persona has a private object. The schema also had nowhere to store the share, decline or expiry of a held claim, as `position` is insert-only. Fix: a `hold` table for claims, gaps and answers (held, shared, declined, expired) with an `expire` log effect; only gaps the other side can see take part in resolution, and a held or declined gap appears elsewhere only as withheld (Data model, Flows 5 to 7).

### Critical: Restricted Jira comments could cross sides

`evidence.object_id` includes `jira-comment:ID`, but `readableBy` checks readability only with JQL `key in` and CQL `id in`, which cover work items and pages. A comment with a role or group `visibility` restriction would either inherit its work item's readers and cross to someone who cannot read it, or every comment would be withheld. Rated critical because it exposes data in a real two-account breakout on a work item with an internal comment, which real teams meet. Fix: a comment's readers are its work item's unless it carries a `visibility` restriction, in which case only its own seat reads it (Modules, Data model).

### High: Reopening one of several decisions stalls the collab forever

The rule "recording counts only decisions at the current version" holds for the one decision the model checked. With two decisions, `reopen` bumps the version, the uncontested decision keeps its older `decided_version`, and recording can never start again; nothing recorded which decision a crash had left half reopened. TLC (`collab2dec`) shows the stuck behaviour. All three scenarios produce more than one decision, and reopen is the `review-reopen` feature. Fix: the first reopen statement stores `reopen_decision_id` and `reopen_reason` with the version bump; recording waits only for that decision to be decided at the current version; `ensureFollowUps` finishes a half-done reopen (Flow 7, `collab` table).

### High: A stale consumer could overwrite a newer attempt, and a saved result could end as failed

The checked model guards every consumer write with lease ownership (`OwnsLease`), but the doc's `turn` table had no owner or token and Flow 9 no such check, so a consumer whose lease expired could fail or release a turn a newer attempt held (TLC `collab_nofence2`). Even with fencing, an attempt could save its result just as its lease expired, the next attempt would call the model again and mark the turn failed with the result already stored (TLC `collab_failedpos`). A model call slower than the lease is realistic on free tiers. Fix: `lease_token` set on every claim and required by every later write; a claimed turn checks for a stored result before calling the model, and a turn with a stored result is never marked failed (Flow 9).

### High: Rate-limit replies used up the two attempts on Groq

The claim increments `attempts`, and a provider error counted toward "two failed attempts". After Cloudflare's daily quota is spent, two parallel 6.5k calls exceed Groq's 8,000 tokens per minute, so the second gets a 429 and is left with no schema retry, and two of four answer turns could fail with no invalid output at all. That breaks the `model-adapter` `done_means` ("output that fails the schema is retried once") in the case judging will meet once about six breakouts a day have run. Fix: a rate-limit or provider error gives its attempt back in one fenced update and retries after the reset; only replies with output count (Flows 9 and 10). The records said "a concurrency key per model provider", which cannot work because the route is chosen at call time; [0006](../0006-collab-runtime.md) now carries the refinement.

### High: A multi-row review could be torn between two model replies

`submitReview` wrote several gap rows, up to two asks and the answer turns as separate statements. A crash or a lease expiry between them, followed by a second attempt with a new model reply, gives either four asks for one side (content-keyed ids) or an ask attached to a gap from another reply (index-keyed ids). The model's "one detailed turn stands for all" assumption held only for single-row results. Fix: the parsed review is stored first as one insert-only `review` row, and gaps and asks are derived from it, so a seat's review always comes from one reply (Flow 5, `review` table).

### High: Parallel log appends could silently drop an entry

`log_entry` was keyed by (collab_id, seq) with `INSERT IGNORE`. A per-collab `seq` has to be computed, so two turns finishing together compute the same value and the second insert is ignored as if it were a repeat, which breaks the `collab-log` `done_means` and rule 6 with the default concurrency of two. Fix: an auto-increment `id`, `(collab_id, effect_key)` as the only other unique key, and listing by `at` then `id` (Data model).

### High: A turn waiting for quota never resumed

Nothing moved a `waiting_quota` turn on: the claim matches only queued or expired running turns, the re-push only queued ones, Retry only failed ones, and Forge's longest delay is 900 s. A breakout that met the daily quota stayed stuck and kept its `active_key`. Fix: `ensureFollowUps` sets a turn back to `queued` once the UTC day it waited in has ended, so the next panel visit after 00:00 UTC resumes it (Flows 9 and 10).

### High: Resolution could skip queued answer turns

Flow 6 resolved "when both reviews are in and no answer turn is running", while the model requires the answer turn to be done. Taken literally, the second review's own follow-up step resolves before its freshly queued answers run, which breaks the `ask-agent` feature on its normal path. Fix: resolution waits until every answer turn has finished (done, failed or expired, a held answer included) (Flow 6).

### Medium: The overview and Flow 8 still described turns queued at open

After the simplification, `openCollab` queues nothing: a demo breakout waits for the brief approval and a real one for the invitee's accept. The overview and Flow 8 still said it queues the first turns. The `rovo-front-door` `done_means` ("gets a queued collab back") is still met by a collab waiting on its approval, but the reply must say what it waits for. Fix: both texts corrected.

### Medium: The import table contradicted three features

The setup report's model ping needed `model`, which neither `seed` nor `resolvers` could import; the replay route was described as the test fakes' scripted model, which production may not import; and `src/frontend` could not import the `PanelView` types PR-0 fixes. Each fails `npm run ci` the first time it is built. Fix: `resolvers` may import `model` for the ping, replay reads recorded replies from `seed` through the composition root, and the frontend may make type-only imports of `PanelView` from `domain`.

### Medium: The prompt budget table did not add up

Nine brief items with ids, titles and 300-character excerpts come to about 1,140 tokens against a 700-token cap that `budgetPrompt` may not trim, and the 50k per-breakout ceiling, checked only when answer turns are queued, did not stop answers already queued. Fix: brief 1,200 and own lens 1,900, same 5,000 prompt; the ceiling is checked when each answer turn is claimed, with the worst case stated as about 76k (Flow 10).

### Medium: `active_key` on reopen and close

A reopen that took `active_key` back would clash with a newer breakout on the same work item, and an "empty" key stored as `''` would clash on the second close. Fix: `NULL` after the first close, and a reopen does not take it back.

### Medium: The stretch assignable agent needs an outside host

`rovo:agentConnector` points at a Forge Remote endpoint, not a Forge function (docs/research/forge-facts-2026-12-03.md), so the `assignable-agent` feature needs an outside host that the $0 budget and the egress guardrail rule out. [0005](../0005-scope-order.md) already said it needs an outside host; Flow 12 now says so and keeps it on the roadmap unless the owner approves one.

### Medium: The stretch MCP seat would lose the seal to the worker

`approveBrief` queued position turns for both seats, so the worker would seal the seat an outside MCP client was meant to fill. Fix: a seat kind `mcp` for which no position turn is queued (Flow 12).

### Critical: Ask questions crossed sides unchecked

Flow 5.2 "applies crossing to each gap, and queues one answer turn per ask for the other seat": the ask's question went into the other agent's prompt and onto the other person's panel without any check, even when the gap it asks about was held. A question is model output written from the asker's lens, so it can name or paraphrase a private object; the Terms define crossing as "anything that moves from one side to the other", and [0004](../0004-sharing-rules.md) says "the sharing rules run after the model answers, so a manipulated model cannot push a private object across". Each persona has a seeded private object, and asks are derived from gaps, so the demo's normal path meets a held gap with an ask on it. Proof by quotation: Flow 5.2 and the `hold` table's `item_kind (claim, gap, answer)`, which had no kind for a question; PR-10 and PR-15 ("Render each agent's asks") carried the same gap. Required: a question crosses only when crossing shares it. Fix: crossing runs on each ask's question (against the asker's private excerpts) and on its gap; an ask that fails is `withheld`, logged as `hold`, shown to the other side only as withheld and never sent to the other agent (Data model, Flow 5.2, PR-10, PR-15, a 0004 note in `decisions.json`, `flows/collab.md`).

### High: Hold rows were written after the item became visible

The reveal `UPDATE` makes both positions visible, and the `hold` rows for held claims come in later statements; the same holds for a gap row and its hold, and for an answer and its hold. Views treat a missing `hold` row as "nothing held", so a peer reading between the two statements, or after a crash between them, sees the held claim. A redelivery then finds the reveal already done (0 rows changed), and nothing wrote the missing rows. Proof: `java -cp tla2tools.jar tlc2.TLC -workers 1 -config holds-current.cfg holds.tla` printed `Error: Invariant HeldClaimNeverSeenUnshared is violated.` with the three-state trace `RevealUpdate` (`holdRow = "none"`) then `PeerReads` (`seen = TRUE`); with crossing failing closed but no repair (`holds-failclosed-norepair.cfg`) it printed `Error: Temporal properties were violated.`, the trace `RevealUpdate`, `Crash`, then a redelivered reveal with `changed = FALSE`, leaving `holdRow = "none"` forever. Required: `Model checking completed. No error has been found.`, which the fixed configuration (`holds-fixed.cfg`: fail closed plus repair) printed over 25 distinct states. The echo flag was set after the reveal too, so a crash left a revealed collab without it. This extends the plan review's Critical on claim crossing, which placed the check but not the order of writes. Fix: crossing fails closed (views and prompts recompute it from the stored item, and an item whose `hold` row is missing stays withheld); `plan(state)` writes any missing `hold` row; `submitAnswer` applies crossing to the stored answer, not to this consumer's reply; the reveal statement writes `echo` (Data model, Flows 4 and 5, PR-5, PR-10, PR-11).

### High: The publish turn was not idempotent

A consumer that crashes or times out after Confluence creates the page has no stored page id, so the redelivery creates the page again. Proof: `python flows.py`, trace 1, printed `pages in the space: {'Decision: SET-12 (1)': 'p1', 'Decision: SET-12 (2)': 'p2'}` with a per-delivery title, and with a fixed title `400 A page with this title already exists` and `collab: {'phase': 'recording', 'page_id': None}`, a collab stuck in `recording`. Required: one page per collab and a closed collab (Flow 7.2). The page update after a reopen could also conflict with its own earlier write, and the publish turn's deterministic id would be found done on the second recording. Fix: a fixed title per collab, looked up before create and adopted when found; the remote link's `globalId` is the collab id; the update reads the current version and skips a write already made; a Confluence error gives its attempt back; the publish turn's id carries the collab version, as in `c42:publish:7` (`turn` table, Flow 7, PR-8, PR-9, PR-17, a 0006 note).

### High: Retry had no bound, so the per-site cap did not bound spend

Flow 10 said "the cap of 3 breakouts per site per day bounds what one site takes from the shared quota", from a per-breakout worst case of about 76k, but **Retry** resets a failed turn's attempts with no limit, and a turn whose output keeps failing the citation check fails again. Proof: `python flows.py`, trace 4, printed `0 Retry presses on one breakout: 26,000 tokens` and `30 Retry presses on one breakout: 416,000 tokens; claimed per-site bound 3 x 76k = 228,000; over: True`; four presses already pass one breakout's 76k. Required: one site's daily spend stays inside the stated bound. This extends the architecture review's Medium on the prompt budget, which stated the 76k without Retry. Fix: a Retry takes one of the site's 3 daily starts and resets the turn with a conditional update from `failed`; when the day's starts are spent the panel says when Retry returns; the bound is restated as about 228k a site a day (Flows 9 and 10, PR-5, a 0008 note, the handoff's quota risk).

### Medium: A turn whose result was stored after its second attempt stuck

Flow 9.2 marks a turn failed after its second attempt's lease expires "unless its result is already stored", but gave no next step for that case, so every delivery found no claim and retried forever. Proof: `python flows.py`, trace 2, printed at `t=86400` `no claim; lease expired after attempt 2; result stored -> not failed; the text gives no next step; InvocationError(retryAfter=0) again` and ended `turn=running attempts=2, phase=sealing, positions=['A', 'B']`. Required: the stored position is used and the reveal happens. It needs a crash or timeout after the second attempt's insert, hence Medium. It follows from the architecture review's High on saved results. Fix: the consumer takes the expired lease without spending an attempt and goes to step 3, which finds the result and skips the call (Flow 9.2, PR-5, `flows/collab.md`).

### Medium: A share racing resolution could close a collab with an open decision

Proof: `python flows.py`, trace 3 (same stances, one held gap that needs judgement): consumer 1 saw no visible gaps and moved the collab to `recording`; the owner shared the gap; consumer 2 inserted `dec:gapA0`, and its move to `escalated` changed 0 rows; the run ended `phase=closed, decisions={'dec:gapA0': 'open'}`. Required: Flow 7.3's "the collab is never closed with an open decision" and rule 8. It needs a share in the window between two consumers' reads, hence Medium. Fix: decisions are inserted only while the collab is `reviewing` (`INSERT ... SELECT ... WHERE phase = 'reviewing'`), and every move to `recording` requires that no decision is undecided (Flow 6, PR-8, `flows/collab.md`).

### Medium: Migrations never ran after a minor deploy

Migrations ran from `avi:forge:installed:app` and `avi:forge:upgraded:app`, and Flow 9.6 said "No scheduled trigger is needed". The project's Forge facts ([forge-facts-2026-12-03.md](../../research/forge-facts-2026-12-03.md)) say the upgrade event "fires on major upgrades only" and name a scheduled trigger as the other route. A deploy that adds a table without new scopes is a minor version, so on the development install every table after PR-0's would be missing. Proof by quotation of that row. Fix: an hourly scheduled trigger pushes the same idempotent migration event (Data model, Forge allowances, PR-0, PR-5).

### Low: `openReplay` had no idempotency key

A second press of **Watch a recorded run** opened a second replayed collab; replays call no provider, so the harm is a duplicate. Proof by quotation of Flow 10. Fix: the replay's id derives from the waiting collab's, so a second press returns the same replay (Flow 10, PR-23).

### Low: Two lines contradicted the records

The overview said the app keeps "no stored snapshots", though `evidence` stores each lens; Flow 10 cited "the 40k estimate in [0008]", which has no such figure (the 40k is Flow 11's baseline sizing). Fix: "no lens read in anyone's absence", and the 40k cited to Flow 11.

## Dropped

- That the `rovo-front-door` `done_means` fails outright (part of the Medium finding above): a breakout waiting on its brief approval is a queued collab in the record's sense; only the stale text was wrong.
- The reviewer's Node and Python simulations were not rerun as proof: they encode the reviewer's reading of the doc rather than code, so each finding above was judged by reading the rule it quotes, and the three TLC runs were rerun.
- From the Claude seat: that `startBreakout` must declare a write `actionVerb` so an automation cannot read a lens with nobody present. The docs' research holds no fact on what each `actionVerb` does, so the claim could not be proved from the allowed sources.
- From the Claude seat: that rule 10 in `flows/collab.md` "holds" for the revised rule though the model does not yet carry it. The paragraph above it says so, and PR-5 revises the spec.
- From the Claude seat: the space and audience of the decision page. [0004](../0004-sharing-rules.md) chose links rather than excerpts knowingly, and the space is a build detail, not a broken rule.
- From the Claude seat: where a second, concurrent opener's lens goes when `active_key` returns the first collab. It is unspecified, but no run showed harm.
- The Claude seat found no instruction aimed at agents in the docs.

## Seats

- Claude: Opus 5.5 at xhigh, run as its own Claude Code session on 4 Dec 2026 with the owner's approval while agy's Claude was out of quota; finished, 1,793 s wall time.
- Outside: Gemini 4 Neon at xhigh through `seat.py` (Codex was out of quota until 19:00), finished, 1,474 s wall time; the CLI reported no usage. It found no instruction aimed at agents in the docs.
