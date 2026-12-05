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

Not built yet: PR-5 fills this section, and PR-8 adds the live spec.

### cross-review

#### Track A

Not built yet: PR-7 fills this section, and PR-8 adds the live spec.

### ask-agent

#### Track A

Not built yet: PR-10 fills this section.

#### Track B

Not built yet: PR-15 fills this section.

### owner-decision

#### Track A

Not built yet: PR-8 fills this section.

#### Track B

Not built yet: PR-9 fills this section.

### review-reopen

#### Track A

Not built yet: PR-13 fills this section.

#### Track B

Not built yet: PR-17 fills this section.

### collab-log

#### Track A

Not built yet: PR-12 fills this section.

#### Track B

Not built yet: PR-16 fills this section.

### echo-check

#### Track A

Not built yet: PR-11 fills this section.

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
