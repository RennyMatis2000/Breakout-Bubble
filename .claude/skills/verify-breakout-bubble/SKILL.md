---
name: verify-breakout-bubble
description: Verify a Breakout Bubble feature live on the development site by driving the deployed app with Playwright and saving the proof. Use when a PR is ready for its live verification, when asked whether a feature works on the site, or before marking a feature-map row done.
---

# Verify Breakout Bubble

Every feature is proven on the development site by driving the real app, as `docs/feature-map.md` lists. Each feature has one section below, split by track; a PR edits only its own track's section of its own feature.

## Before a run

1. Deploy the branch under test to the development environment and install it on the development site (`forge deploy`, then `forge install --upgrade` when scopes or egress changed).
2. Save a signed-in browser state once, signing in by hand in the window it opens, for example `npx playwright codegen --channel chrome --save-storage=e2e/.auth/state.json https://breakoutbubble.atlassian.net`. The file stays local: `e2e/.auth/` is git-ignored and the pre-commit hook refuses ignored paths.
3. Set the environment, with values like these:
   - `BB_SITE_URL`: the site, as in `https://breakoutbubble.atlassian.net`
   - `BB_WORK_ITEM_KEY`: a work item to open, as in `KAN-1`
   - `BB_ADMIN_PAGE_URL`: the Breakout Bubble setup page's full address, copied from Jira settings -> Apps
   - `BB_STORAGE_STATE`: the saved sign-in state, as in `e2e/.auth/state.json`
   - `BB_PROOF_DIR`: where the proof goes, as in `.claude/proof/PR-0`

## Run

Run the feature's proof command from `docs/feature-map.md`. Playwright writes screenshots, traces of failures and `results.json` into `BB_PROOF_DIR`. A run passes only when every test passes; report the command, the pass count and the proof folder.

## Smoke check of the stub app (PR-0)

Run `npx playwright test e2e/smoke.spec.ts`. It opens `BB_WORK_ITEM_KEY`, shows the Breakout Bubble issue panel (already on the work item, or added from the title row's **View app actions** menu), checks the scripted `briefing` and `escalated` breakouts from `FakeEngine`, Alex's agent card and what Alex's agent could see, then opens `BB_ADMIN_PAGE_URL` and checks the setup page and its **Set up demo** button. Both tests fail on any console or page error from the app itself, that is, whose source or stack is on Forge's `atlassian-dev.net` hosts; the site's own errors, such as Jira's 404s for user properties, do not count. Then confirm with `forge sql` that the `sql` module is provisioned for the installation.

## Features

### site-setup

#### Track B

Not built yet: PR-4 fills this section.

### collab-panel

#### Track B

Not built yet: PR-6 fills this section.

### personal-lens

#### Track A

PR-3 (PR-8 adds the live spec at Join 1; PR-24 extends this section with the agent card and decision memory):

- Unit and integration, the check until Join 1: `npx vitest run src/lens`. It passes when every test passes; `npm run ci` runs the same tests. `src/lens/tags.test.ts` proves a seed tag parses only with a known scenario, a non-blank seed key, a known persona or null and known readers. `src/lens/reads.test.ts` runs `readForOpen`, `readForAccept` and `readForApprove` against recorded Jira and Confluence REST responses for two permission sets: Ana reads a restricted project's work item (`SEC-7`), a restricted page (`502`) and a role-restricted internal comment (`10002`), and Ben reads none of them. It proves each real lens holds only the linked work items, comments and pages its person can read, the reader checks return only objects the other person can read, a restricted comment (role or group visibility, or a JSM internal comment with `jsdPublic` false) is never readable by the other seat, an ordinary comment is readable only when the other person's own `POST /rest/api/3/comment/list` returns it now, unrestricted, on the same work item (so one deleted, restricted or moved since the open is not), every page of that list is followed and a malformed page counts as not readable, a failed, absent or moved-key check counts as not readable, all four reads (demo open, real open, accept, approve) refuse any account but the person present, each persona seat holds exactly its tagged objects with readers from the tags, minus any the person opening the demo cannot read now (a tagged `HR-9` and page `9001` they cannot read reach no lens and no readers set), a comment sits only in the lens of a persona both its own tag and its work item's tag name, a failed present-user check fails the demo open, remote-linked pages are capped at the first 100, a Confluence 403, 404 or rejected request leaves a Jira-only lens with `no_confluence`, and each entry function makes the request count it states on the recorded site (demo open 9, real open 7, accept 9, approve 4). Worst cases, from the code's bounds: demo open 33 (3 JQL and 3 CQL search pages, two comment lists of at most 10 pages each, 3 CQL `id in (...)` checks); real open 7; accept 18 and approve 13 over a stored real lens of at most 100 work items, 100 comments and 100 pages (one bulk fetch, one CQL check, one comment list of at most 10 pages).
- Live, at Join 1 (`npx playwright test e2e/personal-lens.spec.ts`, with the variables of Before a run and `BB_PROOF_DIR` set to `.claude/proof/PR-8`), once the resolvers call these reads with the seeded scenarios. Persona reads: after **Set up demo**, open a demo breakout with Sam on a seeded work item; each seat's agent inputs list exactly that persona's tagged work items, comments and pages, the other persona's private object shows only as withheld, and both seats show their card. Two real accounts: as account A, who alone can read a restricted project, a page restricted to A and an internal comment (role or group visibility) on the work item, open a breakout with account B, then accept as B in a second signed-in state and approve as A. A's lens lists all three; B's lens lists none; the brief shows the restricted work item, page and comment as **withheld**; and no lens, reader check or agent input of B holds any of them. Read `lens.read` log lines (`forge logs`) for each read's request `count` and `durationMs`, against the 25 s resolver and 20 s Rovo limits.
- Live pass: every test passes, and no lens or readers set holds an object its person cannot read. Report the command, the pass count, the proof folder and the largest `durationMs` per read.

### brief

#### Track A

PR-2 (PR-8 adds the live spec at Join 1):

- Unit, the check until Join 1: `npx vitest run src/domain`. It passes when every test passes; `npm run ci` runs the same tests. The property tests in `src/domain/visible.test.ts`, `brief.test.ts` and `sharing.test.ts` prove that no removed brief item enters either seat's `VisibleView` beyond that seat's own card and memory, which stay in its lens, that no object either seat holds as card or memory enters a brief, that a proposed item both people cannot read is `withheld`, that no item citing an object either person cannot read passes `crossing()`, that an item tied to a restricted comment, by citation or by its text, never crosses whatever else it cites and whatever its hold rows say, and that the overlap check holds a private run rewritten in case, punctuation, spacing or word order within threes, a private run of four words or more copied, reordered or restated in another tense, number or mood anywhere in a longer text, a private or restricted text of two words or more copied into a claim whatever shared texts exist unless one of them has that same run, a private negation of a shared statement in English, Japanese or Chinese, a run written with Cyrillic or Greek look-alike letters or invisible fillers, any word that mixes Latin with another alphabet once its author has private text, a run whose words are split by a space other than U+0020, a private title of two or three words in any order with up to three other words among them, and a private run of five characters in a script written without spaces; that a regular verb or noun with -s, -es, -ies, -ed or -ing, a doubled final consonant or a final e (cancel, cancelled; use, using), and a figure written with any thousands form (`240,000`, `240.000`, `240 000`, `240k`), each fold to one unit; and that it never holds text both people can read or anything on the strength of a private text of one content word or of only figures, keys and negations.
- Live, at Join 1 (`npx playwright test e2e/brief.spec.ts`, with the variables of Before a run and `BB_PROOF_DIR` set to `.claude/proof/PR-8`): open a new demo breakout on a seeded work item; in `briefing`, check the proposed brief lists the work item first and then at most eight items, each with its link, and that the persona's private object shows a **withheld** badge; remove one proposed item and approve. When both position turns are done, open each turn's **What this agent could see** list and check the removed item is in neither, for Alex nor for Sam.
- Live pass: every test passes, the withheld badge was seen, and the removed item's id appears in neither seat's list. Report the command, the pass count and the proof folder.

### model-adapter

#### Track A

PR-1 (PR-5 and PR-23 extend this section):

- Unit: `npx vitest run src/model src/domain/prompt.test.ts src/domain/schemas.test.ts`. It passes when every test passes; `npm run ci` runs the same tests.
- Live: `npm run test:live` with `BB_ENV_FILE` set to the path of a local env file, outside the repo or git-ignored, holding `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` and `GROQ_API_KEY`. Without `BB_ENV_FILE` it skips and says why; `npm run ci` never runs it.
- Live pass: the one test passes, which means both routes answered `ping()`, Cloudflare and Groq each returned a tool call that `parsePosition` accepts, and every request went to `https://api.cloudflare.com/client/v4/accounts/<account>/ai/v1/chat/completions` with `@cf/openai/gpt-oss-120b` or `https://api.groq.com/openai/v1/chat/completions` with `openai/gpt-oss-120b`. Report the per-route latency and token counts it prints; it prints no key, header or prompt.

### sealed-round

#### Track A

PR-5 (PR-8 wires the engine, the SQL store and the turns consumer into `src/index.ts` and adds the live spec):

- Unit, the check until PR-8: `npx vitest run src/engine src/turns src/domain/citations.test.ts`. It passes when every test passes; `npm run ci` runs the same tests. `src/domain/citations.test.ts` proves with fast-check that `checkCitations()` accepts any citation the seat's `VisibleView` shows and rejects any other, the other seat's private objects included. `src/engine/sealed-round.test.ts` drives the real engine and turns worker through the `src/testing` fakes (`FaultyStore` crashes, `InlineQueue` repeats and lost pushes, `FixedClock`) and proves: the reveal happens once when both positions finish together and deliveries repeat; a crash before a position's log entry still ends with that entry logged once (Fix A); a second attempt that dies holding its lease fails the turn with no third model call (Fix B); a stale consumer's writes change nothing once another delivery holds the lease (`collab_nofence2`); a result saved before its consumer died completes the turn and never fails it (`collab_failedpos`), also after the second attempt's lease expired, with no third call, and also when it was stored just before an update that would fail the turn; a consumer that outlived its lease and whose turn a redelivery then failed revives the turn and completes it with its late reply, never storing into the failed turn, while any other stale consumer, or one replying after a Retry, stores nothing; the reveal waits for both position turns to be done, not only both positions stored; a position is logged before its turn is marked done; a delivery never takes over a lease another delivery took after it loaded the turn; the brief cannot be approved while the invitee's lens is not yet stored; only the invitee declines and only the initiator withdraws; Retry is refused to someone without a seat and resets a turn only from failed; two readers that plan the same lapsed push push it once; the second seat's position prompt holds nothing of the first seat's sealed position; a later reply or a Retry never changes a sealed position; no lens of the invitee is read before they accept and none on a demo approve; a rate limit gives the attempt back; a spent quota waits until the next UTC day and then resumes; parallel readers repair a lost reveal log entry once; a turn whose push was lost is pushed again on the next panel read after 60 s; a claim citing its author's private object is held at the reveal and stays out of the peer's `VisibleView` and panel, also when the hold rows were lost and the peer read first; a stance that overlaps its author's private text is held the same way and reaches the peer's panel only once its hold row is shared; the peer's log shows no entry of the other seat's position before the reveal and after it only the objects that seat's crossing claims cite; and a Retry is refused with a 00:00 UTC time once the day's starts are spent, then allowed the next day. `src/turns/queue.test.ts` proves every pushed turn event carries the concurrency key `turns` at limit 2, in pushes of at most 50.
- Formal: TLC model-checks every interleaving of the flow in `docs/decisions/flows/collab.tla`, with parallel, repeated and lost deliveries, crashes and lease expiry; the `verify-sealed-round-tla` skill holds the command, the bounds and the code it covers, and CI's `tlc` job runs it. A full run takes about 30 minutes, so CI runs it only when `collab.tla`, `collab.cfg`, `collab-unfixed.cfg` or `.github/workflows/ci.yml` changes, and a PR runs it locally only in that case too. It passes when `collab.cfg` ends with no error and `collab-unfixed.cfg` still fails. It proves the reveal happens at most once and eventually, no position reaches the other seat's prompt, panel or log before both are sealed, a sealed position never changes, a stale lease writes nothing, a claim or stance crossing holds reaches the other seat only after its owner shares it and a restricted one never, no turn is ever left failed with its position stored, and no queued turn is stranded.
- Live, after PR-8 (`npx playwright test e2e/sealed-round.spec.ts`, with the variables of Before a run and `BB_PROOF_DIR` set to `.claude/proof/PR-8`): open a new demo breakout on a seeded work item, approve the brief, and wait until both seats show **sealed** and the panel moves to `reviewing` without a reload. Open the log and check one `reveal` entry and one `position` entry per seat; check a claim of Alex's that cites Alex's private object shows **withheld** when acting as Sam and in full when acting as Alex. In the developer console (`forge logs`), check each turn ran at most two attempts and no turn stayed `queued` or `running` after the reveal.
- Live pass: every test passes, the panel reached `reviewing` with one `reveal` log entry, the private claim was withheld from Sam, and no turn shows more than two attempts. Report the command, the pass count and the proof folder.

### cross-review

#### Track A

PR-7 (PR-8 adds the live spec at Join 1):

- Unit, the check until Join 1: `npx vitest run src/engine/cross-review.test.ts`. It passes when every test passes; `npm run ci` runs the same tests. It drives the real engine and turns worker through the `src/testing` fakes from a sealed demo breakout through both review turns and proves: a delivery that crashes after the review insert, before or after the gap insert, before the gap's hold insert or before the review's log entry is redelivered and ends with the same gap rows (`<collab>:gap:<seat>:<index>`, raised by their seat) derived from the one stored review, one model call per review turn, each log entry once and the phase `escalated`; a stale consumer replying after the fresh consumer stored its review and crashed before the gaps stores nothing, so every gap of that seat comes from the one stored reply; a gap citing its raiser's private object gets a `held` hold row (item kind `gap`), the other seat's panel shows it only as withheld with no text or citation and its log never names the object, while the raiser sees it in full and each visible gap carries its raiser; and a failed review turn keeps the breakout in `reviewing` with the other seat's gaps derived.
- Live, at Join 1 (`npx playwright test e2e/cross-review.spec.ts`, with the variables of Before a run and `BB_PROOF_DIR` set to `.claude/proof/PR-8`), on the live routes (`REPLAY_SET` unset): open a demo breakout on Scenario 1's work item, approve the brief and wait, without a reload, until both review turns are done and the panel leaves `reviewing`. Each seat's panel lists cited gaps, each with a "caught by" badge naming its raiser, from both seats. Then deploy with `REPLAY_SET=held-gap` (`forge variables set REPLAY_SET held-gap`, then `forge deploy`), check the setup page names the active check set, and run a new Scenario 1 breakout: Sam's gap citing `seed:sync-cost`, Sam's private storage cost sheet, shows in full when acting as Sam and only as **withheld** when acting as Alex, and Alex's log names no such object. Unset `REPLAY_SET` afterwards.
- Live pass: every test passes, both seats' gaps carry their raiser on the live routes, and with `held-gap` the held gap reached Alex only as withheld. Report the command, the pass count and the proof folder.

### ask-agent

#### Track A

PR-10 (PR-15 adds the asks and held-answer UI and the `ask-agent` live spec in its Track B section; PR-13 completes the feature at Join 2):

- Unit: `npx vitest run src/engine/ask-agent.test.ts src/store`. It passes when every test passes; `npm run ci` runs the same tests. `src/engine/ask-agent.test.ts` drives the real engine and turns worker through the `src/testing` fakes from a sealed demo breakout in which each review asks two questions, and proves: no ask and no answer turn exists before the reveal, even beside a stored review; a delivery that crashes before or after the ask insert, after the answer is stored, before the answer's hold insert or before the answer's log entry is redelivered and ends with the same ask rows (`<collab>:ask:<seat>:<index>`, two per side, each to the other seat), one model call per answer turn (`<ask id>:answer`), each log entry once and the phase `escalated`; a review with a third ask is rejected and retried, so a side never asks more than two; an ask that names no gap derives no ask row, no answer turn and no model call, and the ask after it keeps its index; an ask whose question overlaps the asker's private excerpts, and one about a held gap, is `withheld`, logged `hold:ask:<id>`, gets no answer turn, reaches no prompt of the other agent and shows the other seat only a withheld question; an answer turn's prompt carries its question and its replay key the ask's index; an answer citing the answering seat's private object gets a `held` hold row (item kind `answer`, item id the ask's id), shows the asker only as withheld and its owner in full with Share and Decline, and reaches the asker only once the owner shares it, while an answer citing shared objects attaches to its gap for both; a declined answer, and one still held at close (`expire:answer:<id>`), never crosses and cannot be shared after; the breakout stays in `reviewing` while an answer turn is queued, the hourly sweep pushes a lost answer turn again, and resolution runs once every answer turn is done, the held answer included, and also when an answer turn has failed; an answer turn claimed once the breakout's turns have spent 50,000 tokens expires every open ask (`expire:ask:<id>`) without a model call, also when the first answer pushed it over, and the breakout resolves with what it has; an answer returning after the ceiling expired its ask leaves the ask `expired`, unanswered and with no `answer:<id>` log entry; share and decline are one conditional update from `held` by the item's owner, so racing them lets one win, a repeat succeeds without a change, the other is refused, and a share repeated after a crash is logged once. `src/store/sql-store.test.ts` proves the turn guards count an answer turn's ask no longer `open` as its stored result.
- Live (`REPLAY_SET=held-answer`), with the variables of Before a run and `BB_PROOF_DIR` set to `.claude/proof/PR-10`: set the check set in Forge (`forge variables set REPLAY_SET held-answer`, then `forge deploy`), click **Set up demo**, and check the setup page names the active check set `held-answer`. Open a new demo breakout on Scenario 1's work item, approve the brief and wait, without a reload, until the panel leaves `reviewing`. In it Alex asks two questions about his gap and Sam one about hers; Sam's answer to Alex's first question cites `seed:sync-cost`, Sam's private storage cost sheet, and the other two answers cite `seed:sync-1`. Check: the turn list shows three answer turns, `<collab>:ask:A:0:answer` and `<collab>:ask:A:1:answer` for Sam and `<collab>:ask:B:0:answer` for Alex, each done after one attempt; the `ask` table (`forge sql`, `SELECT id, from_seat, to_seat, status FROM ask WHERE collab_id = '<collab>'`) holds two rows from `A` and one from `B`, all `answered`; the `hold` table holds `answer` `<collab>:ask:A:0` owned by `B` as `held`; and the log has an `ask` and an `answer` entry per ask and a `hold` entry for the held answer. Acting as Alex, the held answer shows only as withheld and the panel and log name no `seed:sync-cost` object; acting as Sam it shows in full with Share and Decline. Share it as Sam (the panel's Share once PR-15 wires it; until then the `share` resolver call): the hold row becomes `shared`, the log gains one `share` entry, and acting as Alex the answer now shows in full on its gap's decision card. Unset `REPLAY_SET` afterwards (`forge variables unset REPLAY_SET`, then `forge deploy`).
- Live pass: an ask triggered an answer turn, the answer citing Sam's private object was stored as `held` and reached Alex only after the share, and no side had more than two asks. Report the commands, the rows read, the screenshots in the proof folder and the pass result.

#### Track B

Not built yet: PR-15 fills this section.

### owner-decision

#### Track A

PR-8 (PR-9 adds the decision UI, the Confluence publisher and the `owner-decision` live spec in its Track B section; PR-13 extends this section with reopen):

- Unit, the check until Join 1: `npx vitest run src/domain/routing.test.ts src/engine scripts/depcruise.test.ts`. It passes when every test passes; `npm run ci` runs the same tests. `src/domain/routing.test.ts` proves `routeOwner()` gives a decision to the seat whose domain matches, ignoring case, spacing and punctuation (`Back end` reaches `backend`), to the initiator when both seats match, and with no match to the work item's assignee on a real breakout (as their seat when they hold one, as their account otherwise), else to the initiator. `src/engine/owner-decision.test.ts` drives the real engine and turns worker through the `src/testing` fakes and proves: every decision (the stance decision when both stances cross and differ, and one per crossing gap that needs judgement, routed by the gap's domain) is stored while the breakout is still `reviewing`, before the move to `escalated`; a breakout with matching stances and no gap needing judgement moves straight to `recording`, publishes and closes; a held gap and a declined gap take no part in resolution; only a decision's owner decides it, an own answer needs text, a repeat changes nothing, a decision is reassigned once (a seat owner to the other seat), and a gap is dismissed only by its decision's owner with a reason, which decides for the targeted claim's seat, while an agreed gap cannot be dismissed; closing expires every hold still `held` and logs `expire:<kind>:<id>`; a share landing while two consumers resolve never leaves the breakout in `recording` with an open decision (the repair moves it back to `escalated`, and no publish turn exists until the decision is made); a delivery that crashes after the page create adopts that page on redelivery, so one page exists; a Confluence error gives the attempt back; and with Confluence absent the breakout closes with no page and the panel shows the page as `skipped`. `scripts/depcruise.test.ts` proves `.dependency-cruiser.cjs` rejects any `src/testing` import in `src/index.ts`.
- Live, at Join 1, after PR-8 and PR-9 merge: deploy `main`, click **Set up demo**, and run the slice specs (`npx playwright test e2e/collab-panel.spec.ts e2e/personal-lens.spec.ts e2e/brief.spec.ts e2e/sealed-round.spec.ts e2e/cross-review.spec.ts e2e/owner-decision.spec.ts`) with the variables of Before a run, `BB_PROOF_DIR` set to `.claude/proof/PR-8` and these, all from Scenario 1 as PR-4 seeds it: `BB_WORK_ITEM_KEY` (Scenario 1's work item), `BB_BRIEF_REMOVE_TITLE` (one proposed brief item's title), `BB_ALEX_SEES` and `BB_SAM_SEES` (each persona's tagged objects as the turn lists show them, as in `page: Settings sync rollout plan`, separated by `|`), `BB_ALEX_PRIVATE_TITLE`, `BB_SAM_PRIVATE_TITLE` and `BB_SAM_COST_SHEET_TITLE` (the title of `seed:sync-cost`); for the two-account test also `BB_REAL_WORK_ITEM_KEY`, `BB_RESTRICTED_TITLES` (the restricted work item, page and comment, separated by `|`), `BB_ACCOUNT_A_NAME`, `BB_ACCOUNT_B_NAME` and `BB_STORAGE_STATE_B` (account B's saved sign-in). The second `cross-review` test runs only with `REPLAY_SET=held-gap` set both in Forge (`forge variables set REPLAY_SET held-gap`, then `forge deploy`) and in the shell; unset both afterwards. The specs name the panel's labels in one `ui` object each; match them to PR-6 and PR-9's panel before the run. In the developer console (`forge logs`), check `turns.swept` lines from the hourly sweep and no `publish.not-closed` warning.
- Live pass: every test passes; the breakout runs from the open through the owner's decision to a Confluence decision page linked from the work item, updating live on the panel without a reload; and a breakout whose stances agree with no gap needing judgement goes from `reviewing` to `recording` and closes. Report the command, the pass count and the proof folder.

#### Track B

Not built yet: PR-9 fills this section.

### review-reopen

#### Track A

PR-13 (PR-17 adds the **I disagree** UI and the `review-reopen` live spec in its Track B section, and checks the same-page version update there):

- Unit: `npx vitest run src/engine/reopen.test.ts src/engine/log.test.ts src/model/check-sets`. It passes when every test passes; `npm run ci` runs the same tests. `src/engine/reopen.test.ts` drives the real engine and turns worker through the `src/testing` fakes on the `two-decisions` check set, replayed through the real model routes, so every breakout ends `escalated` with two decisions, the stance decision owned by Alex and the decision on Sam's gap owned by Sam, and proves: only the seat that did not decide a decision may reopen it (`ReopenByNonDecider`), so the decider, the other decision's reopener and a non-participant get `not-allowed`, a blank reason `invalid-input`, an unknown decision `not-found` and a breakout not yet closed `wrong-phase`, and the panel's `canReopen` is true only for that seat on a closed breakout; a reopen moves the collab back to `escalated` with its version bumped, `reopen_decision_id` and `reopen_reason` set and `active_key` still `NULL`, reopens that decision to its owner with the reason and leaves the other decision as it was, logs one `reopen:<decision id>:<version>` entry naming the reopener, and a repeated press changes nothing; a crash after the reopen's first statement, recovered by the hourly sweep or by pressing again, or after its second, before the log entry, never leaves a closed breakout with an open decision and finishes the reopen with its entry logged once (Fix C); after reopening one of two decisions the breakout waits in `escalated` with no publish turn until that decision is decided again at the new version, then records under a new publish turn (`<collab>:publish:<version>`), publishes to the same page id as a higher page version and closes with both decisions decided and a page (`collab2dec`, `ClosedHasDecisionAndPage`); and a newer breakout opened on the same work item and pair after the close keeps its own `active_key` through the old one's reopen and re-close, and a further open joins the newer one. `src/engine/log.test.ts`'s Fix A repair now covers `reopen`, on a breakout reopened and closed again.
- Live, the reopen engine probe, with the variables of Before a run and `BB_PROOF_DIR` set to `.claude/proof/PR-13`: set the check set in Forge (`forge variables set REPLAY_SET two-decisions`, then `forge deploy`), click **Set up demo**, and check the setup page names the active check set `two-decisions`. Open a new demo breakout on Scenario 1's work item and approve the brief; it reaches `escalated` with two decisions, Alex's on the stances and Sam's on Sam's gap. Decide the stance decision acting as Alex and the gap decision acting as Sam, and wait until the breakout is `closed` with its decision page. Then, through the `reopen` resolver call (the panel's **I disagree** once PR-17 wires it), reopen the stance decision with a reason: acting as Alex, its decider, the call returns `not-allowed` and nothing changes; acting as Sam it returns `escalated`. Check the `collab` row (`forge sql`, `SELECT phase, version, reopen_decision_id, reopen_reason, active_key, page_id FROM collab WHERE id = '<collab>'`): `escalated`, the version one above the closed one, the stance decision's id and the reason, `active_key` `NULL`. Check the `decision` rows (`SELECT id, status, choice, decided_version FROM decision WHERE collab_id = '<collab>'`): the stance decision `reopened`, the gap decision still `decided` with its first choice and version. The log has one `reopen` entry by Sam on the stance decision. Decide the stance decision again acting as Alex, wait until the breakout is `closed` again, and check the `turn` table holds two done publish turns with different versions, the `collab` row is `closed` with the same `page_id`, and both decisions are `decided`, only the stance decision at the new version. Unset `REPLAY_SET` afterwards (`forge variables unset REPLAY_SET`, then `forge deploy`).
- Live pass: the decider's reopen is rejected, the non-decider's reopen logs `reopen`, and re-deciding only the reopened decision records again and closes the breakout again on the same page id. Report the commands, the rows read, the screenshots in the proof folder and the pass result.

#### Track B

Not built yet: PR-17 fills this section.

### collab-log

#### Track A

PR-12 (PR-16 adds the resolver, the **Audit log** and **What each agent could see** views and the `collab-log` live spec in its Track B section; PR-13 completes the feature at Join 2 and adds the `reopen` entry):

- Unit: `npx vitest run src/engine/log.test.ts src/store/log.test.ts`. It passes when every test passes; `npm run ci` runs the same tests. `src/engine/log.test.ts` drives the real engine and turns worker through the `src/testing` fakes and proves: `CollabStore` has no update, insert or delete of `log_entry` at the type level (its methods are exactly the ten it has, `log_entry` is neither a `TableName` nor an `UpdatableTable`, and an update or insert of it does not compile), the in-memory store refuses one forced past the types, and a repeated `appendLog` of an existing effect key changes nothing; the log query lists entries by `at`, then by id, also when appends run in parallel with equal and out-of-order times and when the store returns them reversed, and parallel repairs append each entry once; each seat sees the other seat's unreadable objects only as `{ kind: 'private' }`, with no id or title, on a demo breakout acting as either persona and on a real breakout per account, while a non-participant gets `not-found` and a viewer acting as no seat `not-allowed`; for every done turn, on full lenses that force trimming and with one brief item removed, `turn.objectIds` equals exactly the objects rendered in the prompt the model received, never a trimmed or removed one, `agentView` returns those ids to the turn's own seat and the same count to the other seat with every object it may not read as private, and a turn not yet done shows no inputs; and the Fix A repair restores every entry the engine writes: for finished breakouts covering every effect (invite, accept, decline, withdraw, read, turn, reveal, echo, ask, hold, answer, share, expire, reassign, decide, and `reopen` on a breakout reopened and closed again), deleting any one entry from a copy of the store and running `ensureFollowUps` appends it again with the same effect key, effect, actor, objects and ref, and nothing else; the only entry left out is the reopened decision's earlier `decide` entry, which the engine logs before the breakout can close and so before any reopen, and which the reopened state no longer implies. `src/store/log.test.ts` proves the store reads the log with `ORDER BY at, id`, appends with `INSERT IGNORE` leaving the id to the auto-increment, builds no update or other insert of `log_entry`, refuses one forced past the types without running a statement, and runs no `DELETE`, `TRUNCATE` or `REPLACE`.
- Live: none in this PR. The live log check runs in PR-16 (`npx playwright test e2e/collab-log.spec.ts`), which adds the resolver and the view and is also the live check of this PR's query.

#### Track B

Not built yet: PR-16 fills this section.

### echo-check

#### Track A

PR-11 (PR-13 completes the feature at Join 2; the panel's echo warning banner is Track B's, from PR-6):

- Unit: `npx vitest run src/domain/echo.test.ts src/engine/echo-check.test.ts src/model/check-sets`. It passes when every test passes; `npm run ci` runs the same tests. `src/domain/echo.test.ts` proves with fast-check that `echo()` fires exactly when the two stances match, ignoring case, punctuation and spacing, and the citation Jaccard is at least 0.5 (1 of 2 and 2 of 4 fire, 1 of 3 and 3 of 7 do not), and never when the stances differ, whatever the citations share. `src/engine/echo-check.test.ts` drives the real engine and turns worker through the `src/testing` fakes and proves: every reveal statement (`UPDATE collab ... WHERE id = ? AND phase = 'sealing'`) carries `echo = true` itself and runs after exactly the two position calls, so the check makes no model call; the run makes four model calls in all and has no turn beyond two positions, two reviews and the publish; both review prompts carry the devil's-advocate rule and the replay key mode `devils-advocate`, while the position prompts stay `normal`; the log holds one `echo` entry (effect key `echo`, actor `app`, at the reveal, no objects); the panel's `echo` is `{ detected: true, mode: 'devils-advocate' }`; a breakout whose stances differ keeps `echo` false, logs no `echo` and reviews in `normal` mode; and with `REPLAY_SET=echo` on the real model routes the breakout closes with every turn done on the replay route, which it can only do because its reviews were built in devil's-advocate mode. `src/model/check-sets/check-sets.test.ts` proves the `echo` set's two positions echo and its review replies are keyed only to `devils-advocate`.
- Live (`REPLAY_SET=echo`), with the variables of Before a run and `BB_PROOF_DIR` set to `.claude/proof/PR-11`: set the check set in Forge (`forge variables set REPLAY_SET echo`, then `forge deploy`), click **Set up demo**, and check the setup page names the active check set `echo`. Open a new demo breakout on Scenario 1's work item, approve the brief and wait, without a reload, until the panel leaves `reviewing`. Both positions take the stance "Ship settings sync behind a flag this release" citing only `seed:sync-1`, so the citation Jaccard is 1. Check: `SELECT phase, echo FROM collab WHERE id = '<collab>'` (`forge sql`) shows `echo` 1; the turn list shows exactly the two position turns and the two review turns, each done after one attempt, and no other model turn; the log has one `reveal` and one `echo` entry; and the panel shows the echo warning (once PR-6's banner reads `echo.detected`; until then the panel view's `echo` is `{ detected: true, mode: 'devils-advocate' }`). A review built in the normal mode finds no reply in the set and fails after its retry, so both review turns done proves the round ran in devil's-advocate mode. Unset `REPLAY_SET` afterwards (`forge variables unset REPLAY_SET`, then `forge deploy`).
- Live pass: `collab.echo` is set, the log records `echo` once, the panel shows the echo warning, and only four model turns ran, the two reviews done in devil's-advocate mode. Report the commands, the rows read, the screenshots in the proof folder and the pass result.

### baseline

#### Track B

Not built yet: PR-18 fills this section.

### rovo-front-door

#### Track B

Not built yet: PR-14 fills this section.

### teamwork-graph-lens

#### Track A

Not built yet: PR-19 fills this section (stretch).

### assignable-agent

#### Track A

Not built yet: PR-22 fills this section (stretch, blocked on an outside host).

### mcp-seat

#### Track A

Not built yet: PR-20 fills this section (stretch).

#### Track B

Not built yet: PR-21 fills this section (stretch).
