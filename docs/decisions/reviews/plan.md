# Cross-model review: plan.md (4 Dec 2026)

## Intent

`plan.md` must be buildable in its order, each PR's result checkable and each `done_means` provable, by two developers on two parallel tracks from PR-0's contract, with the end-to-end slice before 10 Dec and each developer within 13 days. Concretely: dependencies land first, the tracks never edit the same files, each PR's files cover its change, each live check can run when its PR lands, PR-0 builds every non-formal guardrail, the engine PR builds the formal one, and flags mark the code that needs them.

## Findings

Each finding was judged by reading the rule it quotes and the plan lines it names. The two formal witnesses were checked against the invariants in `flows/collab.tla` (`OptInBeforeLensRead`, `ClosedHasDecisionAndPage`) and the flows in `architecture.md`. All findings are fixed in `plan.md`; the ones that needed a design line are also fixed in `architecture.md` and `flows/collab.md`. Committed work was then 9.5 days for D1 and 12.5 for D2; after the Claude seat's Join 1 finding it is 10.0 for D1. The last four findings, from "Join 1 had no slack" on, are the Claude seat's: each was proved by the run or the line it quotes, against a copy of the docs without the earlier reviews. The seat's plan probe (`plan_check.py`, kept in its scratch folder) parses every PR's owner, estimate, target, files and dependencies, the Feature map and the track ownership lists. None repeats an earlier finding; two extend one, as each says. The Claude seat's architecture findings also changed PR-0, PR-5, PR-8, PR-9, PR-10, PR-11, PR-15, PR-17 and PR-23; they are listed in the architecture review.

### Critical: No PR applied crossing to revealed position claims

Flow 4 holds a revealed claim that cites an object the other side cannot read, but the plan applied `crossing()` only to gaps (PR-7) and answers (PR-10). A claim citing its author's private seeded object, which the seeder plants for every persona, would have reached the peer's review prompt, the panel and the page. Fix: PR-5 applies crossing at the reveal and inserts `hold` rows, the peer's `VisibleView` carries only shareable claims, PR-5 is flagged `risk: security`, and a test proves the held claim never reaches the peer.

### High: The formal check rejected two valid states

Rule 10 (`OptInBeforeLensRead`) required a declined collab to have read nothing, but under read while present the initiator's lens is read at open. Rule 8 (`ClosedHasDecisionAndPage`) required a page, but a collab without Confluence closes with the page marked skipped (Flow 7). TLC in CI would fail a correct build. Fix: both rules are revised in `flows/collab.md`, and PR-5's spec update follows them.

### High: Join 1 could not show the brief's proof on 9 Dec

The slice's pass predicate asked for the removed brief item to be absent from both prompts, but prompts are never stored, and the "what each agent could see" query and view arrived on 12 and 14 Dec. PR-12's live log check also needed PR-16's resolver, and PR-13's same-page check needed PR-17's page update. Fix: an `agentView` read query in the PR-0 contract, built in PR-5 and shown as a minimal list in PR-6, so Join 1 checks both turns' lists; PR-12's live check moves to PR-16 and PR-13's page check to PR-17.

### High: Live checks ran before their code was deployed or across tracks

PR-1, PR-3 and PR-5 had live probes on the development site, where the composition root runs `FakeEngine` until PR-8; PR-3's persona check needed D2's seeder and PR-4's model ping needed D1's adapter. A PR whose proof cannot run cannot be verified. Fix: before Join 1 the D1 PRs prove themselves by tests through the fakes and Node integration tests against the real providers and REST APIs, PR-4 reports the stub ping, and every cross-track live check runs at Join 1, whose predicate now lists them.

### High: The entry points omitted the lens reads 0003 requires

PR-6's resolvers and PR-14's start action read only the initiator's lens; [0003](../0003-seats-identity.md) requires both persona lenses at a demo open, the invitee's lens and readers at accept, and the initiator's readers at approval. Fix: `src/lens` gains `readForOpen`, `readForAccept` and `readForApprove` (PR-3), and PR-6 and PR-14 call them, checked at Join 1 with two accounts of different permissions.

### High: The Feature map had no proof commands

[guardrails.md](../guardrails.md) requires `docs/feature-map.md` to give "the command that proves its done_means by driving the real app", but every row was a description. Fix: a proof command per feature (`npx playwright test e2e/<slug>.spec.ts`, plus `npx vitest run src/domain` for the domain rules), proofs saved under `.claude/proof/<PR id>/`, and PR-0's `e2e/smoke.spec.ts` showing that Playwright finds and drives the deployed panel.

### High: No step created the installation link

Judges install by an unlisted Sharing link, which needs a production deploy and Sharing enabled in the Developer Console, yet the plan's only link check was a spike against the development deploy. Fix: the 5 Dec spike deploys to production and installs by link on a clean second site, and **Before submission** repeats that install with the smoke test and site setup.

### High: "Watch a recorded run" had a button but no engine command

When both free routes spend their quota, judges are offered a recorded run, but no PR built the command behind it. Fix: `openReplay` opens a separate demo collab marked `replayed`, which takes no `active_key` and runs every turn on the replay route (`architecture.md`), built in a new PR-23 (D1, 0.5 d, 14 Dec) with a live check at zero provider calls.

### Medium: The production queue settings had no owner

[0006](../0006-collab-runtime.md) requires a concurrency key per install and a consumer timeout sized to the model call; no PR built the Forge `TurnQueue` adapter or set `timeoutSeconds`. Fix: both in PR-5, with a test, and checked on the deployed queue at Join 1.

### Medium: The tracks edited the same two files

Both tracks appended to `docs/feature-map.md` and the verify skill, which conflicts at the end of the file on merge. Fix: PR-0 writes the feature map in full, and the verify skill with one fixed section per feature and track, so each PR edits only its own section.

### Medium: The formal update could not interrupt a review between its writes

The spec's review step is atomic, so TLC cannot check the stored-review fix from the architecture review. Fix: PR-5 models the review row and its derived gaps and asks as separate steps.

### Medium: Three Day-1 spikes were scheduled after the code they inform

The records put 0003 and 0008 on Day 1 and 0002 in PR-0; the plan ran them on 6 to 8 Dec. Fix: D2 runs the lens timing, model routes, Rovo skill and Sharing-link spikes on 5 Dec in a throwaway spike app, D1 runs the reveal spike in PR-0, and each result goes into its record before the PR it informs.

### Medium: Risk flags missed code that needs them

Model routing and the budget (PR-1, PR-23, PR-22) had no `risk: money`; the decision page (PR-9), the seeded readers (PR-4), the Rovo start action (PR-14) and the audit redaction (PR-16) had no `risk: security`. Fix: flags added.

### Medium: The cross-agent Rovo proof had no second caller

PR-14's check needed another Rovo agent to invoke the skill, but no step created one. Fix: the 5 Dec spike sets up a second agent in Rovo Studio that adds the skill, and PR-14 reuses it.

### Low: Phase changes did not list the planner's file

PR-7, PR-8, PR-10, PR-13 and PR-20 change what `plan(state)` decides but did not list `src/domain/phase.ts`; PR-20 also omitted `src/engine/api.ts`. Fix: added.

### Low: `npm run baseline` had no script

PR-18 cannot edit `package.json`, which PR-0 owns. Fix: PR-0 declares the script.

### Low: The stretch MCP seat could push D2 over capacity

D2's 12.5 days plus PR-21's 1.5 exceed 13. Fix: PR-21 starts only if D2 is a full day ahead on 14 Dec and PR-20 has landed.

### High: Join 1 had no slack and no time for the joint run

The plan put Join 1 on 9 Dec, with [0005](../0005-scope-order.md) asking for "a thin end-to-end slice ... by 9 Dec" and the timeline "end-to-end slice before 10 Dec", but both tracks were full to the day. Proof: `python plan_check.py <docs copy>` printed `Join 1 (end of 9 Dec): D1 path ['PR-0', 'PR-1', 'PR-2', 'PR-3', 'PR-5', 'PR-7', 'PR-8'] = 5.0 d of 5; D2 path spikes+['PR-4', 'PR-6', 'PR-9'] = 5.0 d of 5`, `slack D1 = 0.0 d, D2 = 0.0 d; time budgeted for the joint live run after both merge = 0 d`, and `PR-9 is a 1.0 d box on 9 Dec, so it merges at the end of 9 Dec; PR-8's Join 1 check needs it merged`. PR-0's one day also holds the guardrails that [0010](../0010-guardrails.md) sizes at "About a day in PR-0" on their own. Required: a slice whose live run has a slot, inside 13 days per developer. Any slip on either track misses the slice, which the plan's whole second half depends on. The owner chose the recommended fix: the slice is built by 9 Dec and verified live by 10 Dec noon in PR-8's named half-day box; PR-10 to PR-23 move half a day, Join 2 moves to 14 Dec AM, D1's committed work rises to 10.0 days with 3.0 of buffer, and PR-15, PR-16 and PR-17 wait for PR-10, PR-12 and PR-13, so D2's dates do not move; if PR-0 overruns, its fault-injecting fakes move to PR-5 (Tracks, schedule, PR-8, PR-10 to PR-17, PR-23; the 0005 consequence and the timeline constraint in `decisions.json`; the handoff).

### High: Three slice features had no PR that could run their proof

The plan says "the last PR named in the feature's row adds the spec" and [guardrails.md](../guardrails.md) that each PR saves its proof, but the rows for `brief`, `personal-lens` and `sealed-round` ended at PR-2, PR-3 and PR-5, which land on `FakeEngine` before Join 1, and no PR's Files listed an `e2e` spec. Proof: `python plan_check.py <docs copy>` printed `personal-lens last=PR-3 D1 7 Dec (AM) spec in Files: False <-- lands before Join 1 on FakeEngine; no deployed surface to drive`, and the same for `brief` (PR-2) and `sealed-round` (PR-5); every row printed `spec in Files: False`. Required: for each feature, a PR that adds its spec and can run it. This follows from the plan review's Highs on live checks and proof commands, which moved those checks to Join 1 without naming who adds the specs. Fix: PR-8's Join 1 box adds `e2e/brief.spec.ts`, `e2e/personal-lens.spec.ts`, `e2e/sealed-round.spec.ts` and `e2e/cross-review.spec.ts` and runs every slice spec, saving the proof under `.claude/proof/PR-8/`; the Feature map rows name PR-8; a PR's Files include each spec it adds (Proofs note, PR-2, PR-7, PR-8, Feature map).

### Medium: D2's Rovo work needed lines in D1's manifest

`manifest.yml` is D1's, yet PR-14 must give each Rovo action its `description` and `inputs` (the Forge manifest requires both) and the agent its prompt, and PR-6's spike may need a `Frame` resource. Proof: `python plan_check.py <docs copy>` printed `PRs whose Change needs Rovo action descriptions/inputs or a Frame resource (manifest.yml entries) but whose Files omit manifest.yml: PR-6 ... PR-14 ...`. Required: footprints that "never intersect". This extends the plan review's Medium on the two shared files. Fix: PR-0 writes each action's final `description` and `inputs` and points the agent's `prompt` at a `resource:` file under `src/rovo/`, so PR-14 changes no manifest line; a `Frame` resource, if the spike needs one, is added by D1 at D2's request (track ownership, PR-0).

### Medium: Live checks that depend on model output are not repeatable

PR-11's live check needs "matching stances with >= 0.5 citation overlap", and PR-7's and PR-10's need a gap or an answer that cites a private object; a free model on a live route may or may not produce them, so a failed run does not show a fault and a passed one may not recur. Proof by quotation of those predicates; PR-13's "closed two-decision breakout", and PR-15's and PR-17's checks built on PR-10 and PR-13, have the same weakness. Required: a check whose case happens on every run. Fixed at the owner's go-ahead, after the first pass had left it as more than a line or two: a development install may set `REPLAY_SET` to name a check set in `src/model/check-sets/`, recorded scenario-1 replies that produce the case, keyed by turn kind, seat and prompt mode, and every turn then runs on the replay route while the citation, sharing and echo checks run in code. PR-7, PR-10, PR-11 and PR-13 each add the set their check needs (`held-gap`, `held-answer`, `echo`, `two-decisions`), and PR-15 and PR-17 reuse PR-10's and PR-13's. The `echo` set answers only devil's-advocate prompts, so the live run also proves that round ran. The setup report names an active set, and **Before submission** confirms none is set where judges install. Join 1's slice stays on the live routes, since it must show the real model path (Flow 10, the `src/model` row, PR-1, PR-4, PR-7, PR-10, PR-11, PR-13, PR-15, PR-17, Before submission, Feature map).

## Dropped

- That PR-14 and PR-15 wait for D1's merges: the joins are the plan's design, so D2's Rovo and ask screens build on the real engine.
- The agent-directed text the reviewer listed (the README's next step, the plan's tool boxes, `AGENTS.md` imported by `CLAUDE.md`) is the intended instruction for the build, not an injection.
- That D1's estimates total far less than the discovery sizing: the reviewer found it does not by itself prove a missed date, and D1 keeps 3.0 days of slack before any stretch work (3.5 before the Claude seat's Join 1 change).
- The reviewer's probe script, embedded in its handoff file, was not rerun; each finding above was judged against the rule and plan lines it quotes.
- From the Claude seat: that the README's "PR-0 to PR-22" misnames the last PR. The generator takes the first and last PR in file order, which is the landing order, and the blocked stretch PR-22 does come last.
- From the Claude seat: that both tracks edit the verify skill. Each edits only its own fixed section, as the plan review's Medium already settled.
- From the Claude seat: the probe's flags on PR-5's `timeoutSeconds` and on PR-22 landing after PR-20, both artifacts of its parser.

## Seats

- Claude: Opus 5.5 at xhigh, run as its own Claude Code session on 4 Dec 2026 with the owner's approval while agy's Claude was out of quota; finished, 1,793 s wall time.
- Outside: Codex at xhigh through `seat.py`, finished, 861 s wall time, 136,964 tokens. Gemini, which wrote the plan, was not eligible.
