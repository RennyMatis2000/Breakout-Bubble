# Breakout Bubble: agent instructions

Breakout Bubble is one Atlassian Forge app for Jira, with Confluence optional, plus a Node baseline harness in `baseline/`. Read `docs/decisions/architecture.md` for the modules, data model and flows, `docs/decisions/guardrails.md` for the rules and their checks, `docs/decisions/plan.md` for the PR plan, and the numbered records in `docs/decisions/` for why. Those files are decisions: do not edit them.

## Prerequisites

- Node 24.22.1 or later (CI uses 24.22.3) and npm.
- gitleaks 8.30.1 on `PATH`: `npm run ci` scans the working tree with it, and the pre-commit hook refuses every commit without it.
- uv on `PATH`: `npm run ci` runs zizmor through `uvx`.
- Google Chrome, for Playwright's `chrome` channel.
- The Forge CLI, only to deploy and verify on the development site.

## Setup and commands

- `npm ci` installs from the lockfile and points git at `.githooks/` (the `prepare` script).
- `npm run ci` runs every check below in order and stops at the first failure: `typecheck`, `lint`, `format:check`, `depcruise`, `check:comments`, `check:docs`, `check:manifest`, `test`, `secrets`, `audit:actions`. CI runs the same command. It never runs `e2e/`.
- `npm run format` formats everything Prettier covers.
- `npm run e2e` runs the Playwright specs against the deployed app (see Verification).
- `npm run test` runs Vitest over the files `vitest.config.mts` includes: `src/**/*.test.{ts,tsx}`, `baseline/**/*.test.ts`, `e2e/**/*.test.ts` and `scripts/**/*.test.ts`; Playwright runs only `e2e/**/*.spec.ts`. The config is `.mts` because `package.json` sets no `type`, so a `.ts` config would load as CommonJS.
- `npm run baseline` runs the comparison harness, `baseline/cli.ts`, which the baseline PR adds, under `node --import ./scripts/resolve-ts.ts`. That hook resolves the extensionless and directory imports src uses, gives a JSON import its type attribute and runs every `.ts` as ESM, so `baseline/` imports `src/domain`, `src/testing` and the rest exactly as src does, and `tsc` checks it with the same settings.
- Scripts in `scripts/` run with plain `node` (type stripping): erasable TypeScript only, explicit `.ts` extensions on relative imports, output through `process.stdout` and `process.stderr`. A check with rules worth testing exports them as a pure function and runs only under `if (import.meta.main)`, so its `*.test.ts` imports the function without running the check.

## Layout and ownership

Each module is a folder under `src/` with one `index.ts`; other modules import only that entry. dependency-cruiser enforces the import table in `docs/decisions/architecture.md` (Modules). Track A owns `src/domain`, `src/engine`, `src/turns`, `src/store`, `src/lens`, `src/model`, `src/log`, `src/testing`, `src/index.ts`, `manifest.yml`, `package.json`, `package-lock.json`, `tsconfig.json`, `scripts/`, `.github/` and `.dependency-cruiser.cjs`. Track B owns `src/frontend`, `src/resolvers`, `src/seed`, `src/confluence`, `src/notify`, `src/rovo`, `skills/breakout-bubble/` and `baseline/`. A change to the other track's files goes through that track.

## The contract

PR-0 fixed the contract both tracks build against. Change it only in a PR that owns it, and keep both sides compiling.

- `src/domain/types.ts`: the stored entities, one per table, and `CollabState`. Times are ISO-8601 UTC strings; object ids are `jira:KEY`, `jira-comment:ID` or `confluence:ID`, and for a memory item without a decision page `decision:ID` or, for seeded history, `history:KEY`. Evidence kinds are `work_item`, `comment`, `page`, `card` and `memory` (0013): the agent card and decision memory are ordinary evidence in the seat's own lens, so `VisibleView` has no field for them, and a memory item and a linked page with the same id are stored once, as memory. `Seat.cardStatus` (`present`, `missing`, `no_confluence`, or null before the seat's lens is read) comes from `SeatLens.cardStatus`. `Collab.scenarioId` names a demo collab's scenario so a replay finds its recorded replies. `EvidenceObject.linkedToWorkItem` keeps the lens object's link, so the brief ranks from stored state and `panel()` fills `BriefItemView.linkedToWorkItem` without a read. `EvidenceObject.restricted` and `parentWorkItemKey` keep a comment's visibility restriction and its work item, so the accept and approve reader checks, which run in later resolver calls, keep a restricted comment owner-only while an ordinary comment on the same mutually readable work item crosses. `Collab.assignee` (account id and display name, or null) is the work item's assignee as `readForOpen` returned it in `OpenLenses.assignee`; `routeOwner` falls back to it for a real seat with no matching domain (Flow 6).
- `src/domain/panel.ts`: `PanelView`, one view per phase plus `none`, built for one viewer. Every permission is an explicit `can*` flag the engine computes; the frontend never derives one. Content that crosses is a `CrossingView`: the frontend shows it only when `visibility` is `visible`, and an object the viewer cannot read arrives as `{ kind: 'private' }`. Each `SeatView` carries its `cardStatus`, and each `AgentView` item its evidence `kind`, so the panel labels card and memory items and says when a seat has no card. Also `LogView`, `PhaseSummary`, `WaitingDecisionSummary`, `SetupView`, `MeasuredComparisonView`, `CollabNotice` and `RealtimeSubscription`.
- `src/domain/budget.ts`: the prompt caps of Flow 10 as constants (`promptBudget`): inside the own lens's 1,900 tokens the card takes at most 500 and memory at most 400; `trimOrder` drops ranked objects first, then the oldest memory, and `neverTrimmed` keeps the protocol, the brief and the card; `briefKinds` keeps card and memory out of the brief. `budgetPrompt` (PR-1, PR-24) reads these numbers instead of repeating them.
- `src/domain/calls.ts`: `PanelCalls` and `AdminCalls`, the resolver calls typed for both ends: the resolvers implement them with `makeResolver` and the frontend calls them with `makeInvoke`. The work item and the account always come from Forge's context, never from a payload.
- `src/domain/lens.ts`: the lens reads of Flow 2 (`LensReads`). Engine commands that need a read take that one function (`readLenses`), so a resolver or Rovo action passes `lensReads.readForOpen`, `readForAccept` or `readForApprove` and the engine calls it while the person is present. The accept and approve requests carry the other seat's stored objects as `ReaderCheck`s (`objectId`, `restricted`, `parentWorkItemKey`), and `LensSource.readableBy` takes the same: a work item or page is checked by its id, an unrestricted comment through its work item, and a restricted comment is never readable by the other seat.
- `src/domain/visible.ts`: `VisibleView`, branded by a symbol no other file can name. Only `visibleSet()` in that file may construct one; ESLint bans `as VisibleView` everywhere else.
- `src/domain/model.ts`, `page.ts`, `scenario.ts`: the model call and its outcomes, the decision page, and the scenario and recorded-run format. Each scenario persona has a `card` (a page labelled `cardLabel`, tagged for that persona only, body at most 1,500 characters) and one or two `history` items it owned; `scenarioProblems()` checks those limits, and every test or tool that validates a scenario calls it.
- `src/domain/seed-tag.ts`: the tag the seeder writes and the persona lens source reads. `seedTagKey` (`breakoutbubble_seed`) is an entity property on each seeded work item and comment and a content property on each seeded page, agent cards included; its value is a `SeedTag` (`scenarioId`, `seedKey`, `persona`, `readers`). `seedTags(scenario)` builds every tag of a scenario, so the work item has persona null and every persona as reader, and a card names its persona alone. `manifest.yml` indexes `scenarioId`, `seedKey` and `persona` as strings under the aliases in `seedTagAliases` (`jira:entityProperty` for JQL, `confluence:contentProperty` for CQL), and `seed-tag.test.ts` fails when the two drift. `readers` is not indexed, since Confluence cannot index an array: the lens reads it from the property after the search. Comment properties are not searchable, so the lens finds a seeded comment through its issue. Run `forge lint --non-interactive` after any manifest change.
- `src/domain/replay.ts`: how a recorded reply's citations become the collab's ids. A recorded output cites objects as `seed:<seedKey>`. Each `LensObject` and stored `EvidenceObject` carries `seedKey`, from its seed tag or, for a seeded history item, the item's key (its id is `history:<seedKey>`); null for a real collab's objects and for memory from the store. For every model call of a demo collab the engine sets `ModelCall.replay` to a `ReplayRequest`: the `ReplayKey` (scenario, turn kind, persona, index and review mode, so a turn built in the wrong mode finds no reply), `seedObjectsOf` over the collab's stored evidence of both seats, and `replayed`, which sends the call to the replay route only. The replay route, or the check set `REPLAY_SET` names, finds the reply by the key and returns `resolveSeedRefs(output, seedObjects)`, so `checkCitations` runs on the collab's own ids and an unknown seed key fails it. `scenarioProblems` rejects a seed key used twice in one scenario.
- `src/engine/api.ts`: `EngineApi`, the commands and read queries for resolvers and Rovo actions. Every command returns a `CommandResult`; a refusal is a value, not a throw. `CreateEngine` is the engine factory's shape: the composition root hands it the ports and the scenarios' `SeededHistory`, as it hands the recorded replies to the replay route; there is no seeding command.
- `src/engine/ports.ts`: the ports. `CollabStore` is statement-level: `insert` is `INSERT IGNORE` on the keys in `uniqueKeys`, `update` is one conditional `UPDATE` with a typed guard and patch, `position` and `review` are insert-only, and the log is append-only through `appendLog`. `findCollabs({ participant })` matches seats only, so `waitingDecisions` also reads `findCollabs({ decisionOwner })`, which finds a decision owned by an account that holds no seat, such as the assignee.
- `src/testing`: `FakeEngine` (a scripted `PanelView` for every phase and a replayed run, each demo seat with one agent card and two memory items; every `can*` flag and every visibility follows `actor.actAs`, as the real engine's will: seat A is the initiator and alone withdraws, edits and approves the brief, seat B alone accepts or declines, a held item's owner sees its text with share and decline while the other seat sees it withheld without them, each decision's owner decides and the other participant reopens, and a viewer acting as no seat may do nothing), `InMemoryStore`, `FaultyStore` (crashes before or after any statement), `InlineQueue` (drops pushes, repeats and parallelises deliveries, redelivers after a crash or retry), `ScriptedModel`, `FixtureLensSource`, `FixedClock` and recording fakes for the notifier and publisher. `src/index.ts` wires `FakeEngine` until the PR that wires the real engine removes it and adds the rule that `src/index.ts` never imports `src/testing`.

## Guardrails

Each rule in `docs/decisions/guardrails.md` has a check in `npm run ci`:

- Layout: `.dependency-cruiser.cjs` (module import table, only `src/store` imports `@forge/sql`, only `src/notify` imports `@forge/realtime`, the frontend reaches the back end only through resolvers and imports `src/domain` for types only, the prompt builder imports only `src/domain`, no app code imports a dev dependency, nothing imports `src/index.ts`).
- Domain purity, no `fetch` outside `src/model` (the global, the `@forge/api` import, and any `.fetch` property such as `api.fetch` or `globalThis.fetch`, in `src/` and `baseline/`; `requestJira` and `requestConfluence` stay allowed), `publishGlobal` with a signed token, no `console` outside `src/log/logger.ts`, no `any`, no `@ts-ignore` or `@ts-expect-error` without a reason, no `as VisibleView`: `eslint.config.mjs`.
- Strict types: `tsconfig.json`. Formatting: Prettier.
- Comments: `scripts/check-comments.ts` (below).
- Docs: `scripts/check-docs.ts` (below).
- $0 billing: `scripts/check-manifest.ts` fails on an `llm` or container module, a remote, egress outside `api.cloudflare.com` and `api.groq.com`, or any `allowImpersonation`. It also fails when `permissions.scopes` cannot authorise a REST call the records give the app (`scopesForCalls`, read from Atlassian's spec with the Forge MCP tool `get-api-required-scopes`). The app is on granular Confluence scopes, so labelling an agent card (`POST /wiki/rest/api/content/{id}/label`, since the v2 create-page body takes no labels) needs `read:label:confluence` and `write:label:confluence`. Add a row there when a PR adds a REST call, and run `forge lint --non-interactive` after any scope change: a scope change makes the next deploy a major version.
- Secrets: gitleaks in `npm run ci` and in `.githooks/pre-commit`, which also refuses to commit a git-ignored path. gitleaks never scans the paths `.gitleaks.toml` allowlists (`.env`, `e2e/.auth/`, `.claude/proof/` and the rest), so `scripts/check-secret-paths.ts` reads that list and fails `npm run secrets` and the hook when any of those paths is tracked or staged; an untracked local `.env` passes. Write each allowlisted path as a `'''…'''` literal the script can read. Model API keys live in Forge encrypted variables (`forge variables set --encrypt`); developer keys for the baseline live in a local `.env`, which git ignores.
- CI supply chain: zizmor over `.github/`, actions pinned to full commit SHAs, `contents: read`, installs from the lockfile, stale runs cancelled, and a Dependabot cooldown of 7 days (zizmor flags anything shorter).

## Comments

Code carries no comments except these, which `scripts/check-comments.ts` recognises through the TypeScript scanner:

- A licence header: the file's first comment, containing `SPDX-License-Identifier:` or `Copyright`.
- A gotcha forced by an outside dependency: `// GOTCHA(<dependency>): <what and why>`, continued on directly following `//` lines at the same column.
- Formatter and lint pragmas: `prettier-ignore`, `eslint-disable…`, `eslint-enable`, `@ts-expect-error <reason>`, and `/// <reference …>`.
- A `/** … */` doc comment directly before an exported declaration, or before a public member of an exported interface, type or class.
- A bare issue link: `// https://github.com/<owner>/<repo>/issues/<n>` (or `/pull/<n>`) or `// https://<site>.atlassian.net/browse/<KEY-n>`, optionally after `See`, `Issue:` or `Tracked in`.

## Docs

Markdown lives only in `docs/decisions/`, `docs/feature-map.md`, `README.md`, `AGENTS.md`, `CLAUDE.md`, `.claude/skills/*/SKILL.md`, `skills/*/SKILL.md` and `skills/*/references/*.md`. `scripts/check-docs.ts` fails on any other tracked or untracked `*.md`. `docs/feature-map.md` is fixed by PR-0; each PR edits only its own section of `.claude/skills/verify-breakout-bubble/SKILL.md`.

## Verification

Each feature in `docs/feature-map.md` is proven by `e2e/<slug>.spec.ts`, Playwright on the development site through the Chrome channel, as `.claude/skills/verify-breakout-bubble/SKILL.md` describes. The specs read these variables, with example values for the development site:

- `BB_SITE_URL`, as in `https://breakoutbubble.atlassian.net`
- `BB_WORK_ITEM_KEY`, as in `KAN-1`
- `BB_ADMIN_PAGE_URL`: the setup page's full address from Jira settings -> Apps
- `BB_STORAGE_STATE`: a signed-in browser state saved by hand, as in `e2e/.auth/state.json` (git-ignored)
- `BB_PROOF_DIR`: where screenshots, failure traces and `results.json` go, as in `.claude/proof/PR-0` (git-ignored)

Every spec takes `required`, `watchAppErrors` and `openIssuePanel` from `e2e/site.ts`, and locates elements by exact role names and exact text (`exact: true`), since Jira's own controls often contain the app's name. `watchAppErrors` counts only errors whose source or stack URL is on Forge's `atlassian-dev.net` hosts (`isAppError` in `e2e/forge-errors.ts`, tested by Vitest): the site's own host carries the app's name and logs errors of its own, so a match on text or on the site's URL would fail every spec.

Unit and property tests sit next to the code as `*.test.ts` and run with Vitest; the domain core's rules get fast-check property tests.
