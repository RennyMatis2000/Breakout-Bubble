# Breakout Bubble: Implementation PR Plan

## What changes

Breakout Bubble is built from the private `Breakout-Bubble` repository (currently holding only a `README.md`), cloned to `~/projects/breakout-bubble` outside OneDrive, into a single TypeScript Forge app for Jira (with Confluence optional) and a standalone Node baseline harness.

`PR-0` (D1, 5 Dec) establishes the repository scaffold, CI, all non-formal guardrails from `docs/decisions/guardrails.md`, `manifest.yml`, and the fixed cross-track contracts (`src/domain` types, `PanelView` view models, `EngineApi`, ports, scenario format, `src/log`, and `src/testing` fakes including `FakeEngine`). After `PR-0`, development splits into two independent linear stacks — **Track A (D1)** and **Track B (D2)** — whose file footprints never intersect: PR-0 writes `docs/feature-map.md` in full and later PRs leave it alone, and PR-0 writes the verify skill with one fixed section per feature and track, so each PR edits only its own section and the two tracks never touch the same or adjacent lines. Both tracks meet at **Join 1** for the end-to-end slice, built by 9 Dec and verified live by 10 Dec noon, and at **Join 2 (14 Dec AM)** once all committed Track A engine work lands on `main`. `rovo-front-door` follows Join 1; `teamwork-graph-lens`, `mcp-seat`, and `assignable-agent` are stretch features gated on being ahead on 14 Dec (`assignable-agent` was skipped by the owner on 6 Dec, so Track A ends with `PR-20`).

### Prerequisites and tooling notes

- **Non-Claude builders (prerequisite, not a step):** Claude Code has had the Atlassian Forge Skills plugin (including the Forge MCP server), the Atlassian Rovo MCP connector, and the TypeScript LSP since 4 Dec. Any other coding-agent CLI would require installing the Forge skills for that CLI; nothing is installed without the owner's explicit consent.
- **Debugging note:** Use `forge-debugger` whenever a Forge deploy, resolver, queue consumer, or UI Kit panel misbehaves during live verification.
- **Spikes:** The records' Day-1 spikes run on 5 Dec in a throwaway spike app outside the repository, deployed to development and to production. D2 runs the real-seat lens timing (0003), the model routes from a consumer (0008), the `rovo:skill` invoked by a second agent set up in Rovo Studio plus the action timeout (0012), and the production deploy, Sharing link and Confluence-in-one-install check on a clean second site. D1 runs the concurrent reveal (0002) inside PR-0, as its record says. Each result goes into its record's consequences before the PR it informs starts. The UI Kit and Realtime spike (0001) stays the first box of PR-6, since only D2's screens depend on it.
- **Proofs:** Each feature's proof is `e2e/<slug>.spec.ts`, Playwright on the development site, run by the Feature map's command and saved under `.claude/proof/<PR id>/`; the last PR named in the feature's row adds the spec. Before Join 1 the D1 PRs have no deployed entry point of their own (the panel runs on `FakeEngine`), so they prove themselves by tests through the fakes and by Node integration tests against the real providers and REST APIs, and their live checks run at Join 1, when PR-8 wires the real engine. For `brief`, `personal-lens`, `sealed-round` and `cross-review`, PR-8 is the last PR in the feature's row: its half-day Join 1 verification box on 10 Dec adds those four specs and runs them with the other slice specs. A PR's **Files** include every `e2e/<slug>.spec.ts` it adds.

## Tracks, joins and capacity (5 to 17 Dec)

Capacity is 13 developer-days per developer (5 to 17 Dec 2026; 26 developer-days combined). Committed work totals **11.25 days** on Track A (D1, leaving 1.75 days of buffer/stretch capacity from 16 Dec) and **12.5 days** on Track B (D2: 1.0 day of Day-1 spikes and scenario drafting plus 11.5 days of PRs, leaving 0.5 day of buffer).

| Track | Landing order (committed) | Committed days | Capacity | Stretch PRs (only if ahead on 14 Dec) |
|---|---|---|---|---|
| Base (D1) | `PR-0` | 1.0 d | — | — |
| Track A (D1) | `PR-1` -> `PR-2` -> `PR-3` -> `PR-25` -> `PR-5` -> `PR-7` -> `PR-8` (with the Join 1 verification) -> `PR-10` -> `PR-11` -> `PR-12` -> `PR-13` -> `PR-24` -> `PR-23` | 10.25 d (**11.25 d** incl. `PR-0`) | 13.0 d | `PR-19` (1.5 d, merged as #50), `PR-20` (0.5 d), `PR-22` (skipped by the owner, 6 Dec) |
| Track B (D2) | Day-1 spikes & scenario draft (1.0 d) -> `PR-4` -> `PR-6` -> `PR-9` -> `PR-14` -> `PR-15` -> `PR-16` -> `PR-17` -> `PR-18` | **12.5 d** | 13.0 d | `PR-21` (1.5 d) |

Up to Join 1 both tracks are full, with no slack. If `PR-0` overruns its day, which also holds the guardrails that [0010](0010-guardrails.md) sizes at about a day, its fault-injecting store and queue move to `PR-5`, and the Join 1 box absorbs the rest.

**Named joins:**
- **Join 1 (End-to-End Slice; built 9 Dec, verified 10 Dec AM):** `PR-8` (Track A, wiring the real engine into `src/index.ts`) and `PR-9` (Track B, Confluence publisher and decision UI) both merge to `main` on 9 Dec. On 10 Dec AM D1 deploys the combined app and verifies the slice live on the development site (Scenario 1 seeded through minimal Confluence decision page on the panel) in `PR-8`'s half-day verification box. `PR-14` (`rovo-front-door`) waits for Join 1.
- **Join 2 (14 Dec AM — Core Engine Complete):** `PR-13` (Track A, completing `ask-agent`, `echo-check`, `collab-log`, and `review-reopen` in the real engine) merges to `main`. `PR-17` (`review-reopen` UI) waits for Join 2, which also supplies the complete engine for `PR-18` (`baseline`). `PR-15` and `PR-16` wait only for the Track A PR of their own feature (`PR-10`, `PR-12`).
- **Join 3 (Stretch, 17 Dec):** `PR-21` (`mcp-seat` B) waits for `PR-20` (`mcp-seat` A) only if both tracks enter stretch work.
- **Personal context ([0013](0013-personal-context.md)):** `PR-24` (Track A) lands on 15 Dec AM, before `PR-18`'s baseline runs start that afternoon, so both arms of the comparison carry the agent cards and decision memory. Track B's share is content: each persona's card page and seeded history, drafted with the scenarios on 5 Dec and committed in `PR-4`.
- **Hands-on checkpoints** (the owner's decision, 5 Dec 2026). A PR whose section ends with a `Hands-on checkpoint` box is a stop for its own track only; the other track keeps building. On Track A, once that PR is verified, the build parks the next Track A PR behind the checkpoint and starts a checkpoint session (build-session's checkpoint flow), which writes `.claude/proof/<PR>/checkpoint.md` and records the review with `checkpoint_report.py record`. On Track B, the Track B developer pauses after that PR for the review before starting their next PR. Reviewers fill in the review form `breakout-bubble-checkpoints.pdf`, which is kept in the Codegeist 2026 folder, outside the repo. Each checkpoint ends Good, Change or Later. A Change item is built as a Revise PR before that track's next plan PR. A Later item is parked and blocks nothing. A checkpoint that needs a PR from the other track waits until that PR is merged.

**Disjoint file ownership after `PR-0`:**
- **Track A (D1):** `src/domain/**`, `src/engine/**`, `src/turns/**`, `src/store/**`, `src/lens/**`, `src/model/**`, `src/log/**`, `src/testing/**`, `src/index.ts`, `manifest.yml`, `package.json`, `package-lock.json`, `tsconfig.json`, `scripts/**`, `.github/**`, `.dependency-cruiser.cjs`, `docs/decisions/flows/collab.tla`, `docs/decisions/flows/collab.cfg`.
- **Track B (D2):** `src/frontend/**`, `src/resolvers/**`, `src/seed/**`, `src/confluence/**`, `src/notify/**`, `src/rovo/**`, `skills/breakout-bubble/**`, `baseline/**`.
- **Manifest:** `manifest.yml` stays D1's. PR-0 writes each Rovo action's final `description` and `inputs` and points the agent's `prompt` at a `resource:` file under `src/rovo/`, so PR-14 changes no manifest line; if PR-6's spike finds a view that needs `Frame`, D1 adds its resource at D2's request.
- **Shared docs:** none after PR-0. `docs/feature-map.md` is written in full by PR-0; `.claude/skills/verify-breakout-bubble/SKILL.md` has one section per feature and track, fixed by PR-0, and each PR edits only its own. Each track adds the `e2e/<slug>.spec.ts` files of the features it proves.

## Dependency graph

```mermaid
flowchart TD
  PR0["PR-0: Contract and guardrails (D1, 5 Dec)"]

  subgraph TrackA["Track A (D1: rules and machinery)"]
    PR1["PR-1: model-adapter (6 Dec)"]
    PR2["PR-2: brief (6 Dec)"]
    PR3["PR-3: personal-lens (7 Dec)"]
    PR25["PR-25: prompt guard, PR-0's round-3 fix (5 Dec)"]
    PR5["PR-5: sealed-round + TLC (8 Dec)"]
    PR7["PR-7: cross-review (9 Dec)"]
    PR8["PR-8: owner-decision A + wiring, Join 1 verification (9-10 Dec)"]
    PR10["PR-10: ask-agent A (11 Dec)"]
    PR11["PR-11: echo-check (12 Dec)"]
    PR12["PR-12: collab-log A (13 Dec)"]
    PR13["PR-13: review-reopen A (14 Dec)"]
    PR24["PR-24: personal-lens card and memory (14-15 Dec)"]
    PR23["PR-23: replay run (15 Dec)"]
    PR19["PR-19: teamwork-graph-lens (Stretch, 16 Dec)"]
    PR20["PR-20: mcp-seat A (Stretch, 17 Dec)"]
    PR22["PR-22: assignable-agent (Stretch, skipped)"]
  end

  subgraph TrackB["Track B (D2: screens, story and Rovo)"]
    PR4["PR-4: site-setup (7 Dec)"]
    PR6["PR-6: collab-panel (8 Dec)"]
    PR9["PR-9: owner-decision B (9 Dec)"]
    PR14["PR-14: rovo-front-door (13 Dec)"]
    PR15["PR-15: ask-agent B (14 Dec)"]
    PR16["PR-16: collab-log B (14 Dec)"]
    PR17["PR-17: review-reopen B (15 Dec)"]
    PR18["PR-18: baseline (17 Dec)"]
    PR21["PR-21: mcp-seat B (Stretch, 17 Dec)"]
  end

  PR0 --> PR1 --> PR2 --> PR3 --> PR25 --> PR5 --> PR7 --> PR8 --> PR10 --> PR11 --> PR12 --> PR13 --> PR24 --> PR23
  PR0 --> PR4 --> PR6 --> PR9 --> PR14 --> PR15 --> PR16 --> PR17 --> PR18

  PR8 -. "Join 1 (built 9 Dec, verified 10 Dec)" .-> PR14
  PR10 -. "ask-agent A (11 Dec)" .-> PR15
  PR12 -. "collab-log A (13 Dec)" .-> PR16
  PR13 -. "Join 2 (14 Dec AM)" .-> PR17
  PR24 -. "card and memory (15 Dec AM)" .-> PR18

  PR23 -. "Stretch (16 Dec+)" .-> PR19 -.-> PR20
  PR20 -. "Join 3 stretch (17 Dec)" .-> PR21
  PR18 -. "Stretch (14 Dec+)" .-> PR21
  PR13 -. "Blocked on host approval" .-> PR22
```

## Day-by-day schedule (5 to 17 Dec)

| Date | D1 (Track A) | D2 (Track B) | Milestone / Join |
|---|---|---|---|
| 5 Dec | `PR-0` contract, guardrails, fakes, manifest, CI, and the 0002 reveal spike (1.0 d); `PR-25` prompt guard, `PR-0`'s round-3 fix, after `PR-1` to `PR-3` were built ahead of schedule (0.25 d, PM) | Day-1 spikes in a throwaway app (lens timing, model routes, `rovo:skill` with a second agent and the timeout, production deploy with Sharing link and Confluence on a clean site) and draft 3 scenarios (1.0 d) | `PR-0` lands; both tracks branch independently |
| 6 Dec | `PR-1` `model-adapter` (0.5 d, AM); `PR-2` `brief` (0.5 d, PM) | `PR-4` `site-setup` (1.0 d of 1.5 d) | Model routes, 0004 security core, seeder underway |
| 7 Dec | `PR-3` `personal-lens` (0.5 d, AM); `PR-5` `sealed-round` (0.5 d of 1.5 d, PM) | `PR-4` `site-setup` finishes (0.5 d, AM); `PR-6` `collab-panel` (0.5 d of 1.5 d, PM) | Dev site seeded; lenses complete |
| 8 Dec | `PR-5` `sealed-round` finishes (1.0 d of 1.5 d; store, engine, turns, TLC) | `PR-6` `collab-panel` finishes (1.0 d of 1.5 d; Realtime panel on `FakeEngine`) | TLC formal check in CI; live panel on fakes |
| 9 Dec | `PR-7` `cross-review` (0.5 d, AM); `PR-8` `owner-decision` A + real engine wiring (0.5 d of 1.0 d, PM) | `PR-9` `owner-decision` B (1.0 d; Confluence publisher and decision UI) | **Join 1:** `PR-8` and `PR-9` merge; slice built |
| 10 Dec | `PR-8` Join 1 verification: slice specs added and run live (0.5 d, AM); `PR-10` `ask-agent` A (0.5 d of 1.5 d, PM) | `PR-14` `rovo-front-door` (1.0 d of 4.0 d) | **Join 1 verified** by noon: end-to-end slice live on dev site; Best Agents front door begins |
| 11 Dec | `PR-10` `ask-agent` A finishes (1.0 d) | `PR-14` `rovo-front-door` (2.0 d of 4.0 d) | Asks and answer holds complete in engine |
| 12 Dec | `PR-11` `echo-check` (1.0 d) | `PR-14` `rovo-front-door` (3.0 d of 4.0 d) | Echo check complete |
| 13 Dec | `PR-12` `collab-log` A (0.5 d, AM); `PR-13` `review-reopen` A (0.5 d of 1.0 d, PM) | `PR-14` `rovo-front-door` finishes (4.0 d of 4.0 d) | Log queries complete; Rovo front door live |
| 14 Dec | `PR-13` `review-reopen` A finishes (0.5 d, AM); `PR-24` `personal-lens` card and memory (0.5 d of 1.0 d, PM); stretch gate evaluated | `PR-15` `ask-agent` B (0.5 d, AM); `PR-16` `collab-log` B (0.5 d, PM) | **Join 2:** all committed Track A core PRs merged (AM); stretch gate evaluated; asks and log UI live |
| 15 Dec | `PR-24` finishes (0.5 d, AM); `PR-23` replay run (0.5 d, PM) | `PR-17` `review-reopen` B (0.5 d, AM); `PR-18` `baseline` starts (0.5 d, PM; UTC day 1 runs) | All 13 core flows and personal context complete; baseline runs start |
| 16 Dec | Buffer, or `PR-19` `teamwork-graph-lens` (1.0 d of 1.5 d, stretch) | `PR-18` `baseline` (1.0 d coding + UTC day 2 runs) | Baseline harness and scenario 2 runs complete |
| 17 Dec | Pre-submission checks (`forge-app-review`, `forge-cost-optimizer`); stretch `PR-19` finishes and `PR-20` `mcp-seat` A only if well ahead | `PR-18` `baseline` finishes (0.5 d, AM; UTC day 3 runs, table, recorded runs; 0.5 d buffer PM) | Committed build complete; ready for 18 to 22 Dec video and write-up |

---

## PR-0: Contract, guardrails and stub scaffold

- **Owner / track:** D1 (Base) · **Feature:** Foundation (contract and guardrails) · **Review-gated:** Yes (stub screens and shared contract)
- **Flags:** none · **Estimate:** 1.0 d · **Target:** 5 Dec

- [ ] **Depends on:** none (initializes `~/projects/breakout-bubble` from `Breakout-Bubble` and copies `docs/decisions/`).
- [ ] **Files:** `package.json`, `package-lock.json`, `tsconfig.json`, `manifest.yml`, `.dependency-cruiser.cjs`, `eslint.config.*`, `.prettierrc*`, `.gitleaks.toml`, `.githooks/*`, `.github/workflows/ci.yml`, `.github/dependabot.yml`, `scripts/check-comments.ts`, `scripts/check-docs.ts`, `scripts/check-manifest.ts`, `playwright.config.ts`, `e2e/smoke.spec.ts`, `AGENTS.md`, `CLAUDE.md`, `docs/decisions/**`, `docs/feature-map.md`, `.claude/skills/verify-breakout-bubble/SKILL.md`, `src/domain/**` (types, `PanelView`, `VisibleView` brand, scenario format), `src/engine/ports.ts`, `src/engine/api.ts`, `src/engine/index.ts`, `src/log/**`, `src/testing/**`, `src/index.ts`, plus thin factory stubs in `src/store/index.ts`, `src/lens/index.ts`, `src/model/index.ts`, `src/turns/index.ts`, `src/notify/index.ts`, `src/confluence/index.ts`, `src/seed/index.ts`, `src/resolvers/index.ts`, `src/rovo/index.ts`, `src/frontend/panel.tsx`, `src/frontend/admin.tsx`, `skills/breakout-bubble/SKILL.md`.
- [ ] **Tooling:** Use Forge MCP tools `get-api-required-scopes`, `list-forge-modules`, and `forge-app-manifest-guide` to verify every module declaration, scope (none with `allowImpersonation`), `sql`, Realtime, `app.rovo`, Rovo agent/actions/skill, and egress entry in `manifest.yml`.
- [ ] **Change:** Fix every shared contract (`src/domain` types, `PanelView` per phase, `VisibleView`, scenario format, ports, `EngineApi`), declare all core modules up front in `manifest.yml` (issue panel, admin page, resolvers, queue consumer, the migration consumer and its hourly scheduled trigger, `sql`, Realtime, `app.rovo`, Rovo agent, actions and skill, each action with its final `description` and `inputs` and the agent's `prompt` as a `resource:` file under `src/rovo/`, egress to Cloudflare and Groq only, and lens/Jira/Confluence scopes with no `allowImpersonation`), build `src/log` and `src/testing` (including `FakeEngine` returning scripted `PanelView` per phase, plus fault-injecting store and queue that redeliver events, drop pushes, expire leases, and crash between any two statements), install all npm dependencies and commit `package-lock.json`, configure `npm ci` and `npm run ci` enforcing all 12 non-formal guardrails from `docs/decisions/guardrails.md`, seed `docs/feature-map.md` from this plan's Feature map, `AGENTS.md`, `CLAUDE.md` (`@AGENTS.md`), and `.claude/skills/verify-breakout-bubble/SKILL.md`, and wire `FakeEngine` in `src/index.ts`. The `EngineApi` contract includes `openReplay` and the `agentView` read query, which `FakeEngine` scripts. The contract also carries the personal context of [0013](0013-personal-context.md): evidence kinds `card` and `memory` (with `decision:ID` and `history:KEY` ids beside the Jira and Confluence ones), the scenario format's per-persona `card` page and one or two `history` items (`seedKey`, `title`, `workItemSeedKey`, `participants`, `owner`, `outcome`, `reason`, `decidedAt`), the seeded history the composition root hands to the engine (there is no seeding command), the budget shares (card 500 and memory 400 tokens within the own lens's 1,900), the agent-view item's `kind`, and each seat's card status in `PanelView` (`present`, `missing`, `no_confluence`); `FakeEngine` scripts a card and two memory items per seat. `docs/feature-map.md` is written in full, each row with its proof command, and the verify skill with one fixed section per feature and track. `package.json` declares the `baseline` script (`baseline/cli.ts`). `e2e/smoke.spec.ts` drives the deployed stub panel, showing that Playwright finds and runs the specs. In the throwaway spike app, run the 0002 spike: the schema migration on install, then two concurrent conditional updates, confirming one reveal.
- [ ] **User-visible result:** App deploys cleanly to the development site; opening a Jira work item renders the stub Breakout Bubble issue panel showing scripted phases from `FakeEngine`, and the admin page opens without error.
- [ ] **Unit verification:** `npm ci` and `npm run ci` pass; negative checks confirm `dependency-cruiser`, domain purity ESLint, `publishGlobal` 3-arg rule, `no-console`, comment AST check, docs allowlist, manifest $0 check, `gitleaks`, and `zizmor` each fail on a violation and pass on clean code.
- [ ] **Live verification:** Deploy to the development site and run `npx playwright test e2e/smoke.spec.ts` on a Jira work item, saving the proof under `.claude/proof/PR-0/`; pass predicate: stub panel and admin page render with zero console or bridge errors and `forge sql` module is provisioned.
- [ ] **Perf verification:** n/a.

## PR-1: `model-adapter` — Free model routes, fallback and prompt budgeting

- **Owner / track:** D1 (Track A) · **Feature:** `model-adapter` · **Review-gated:** No
- **Flags:** `risk: money` · **Estimate:** 0.5 d · **Target:** 6 Dec (AM)

- [ ] **Spike:** Uses the 5 Dec model-route spike's latency, token and rate-limit numbers.
- [ ] **Depends on:** `PR-0`.
- [ ] **Files:** `src/model/**`, `src/domain/prompt.ts`, `src/domain/schemas.ts`, `src/domain/index.ts`, `.claude/skills/verify-breakout-bubble/SKILL.md` (own section).
- [ ] **Change:** Implement `ModelAdapter` with Cloudflare primary, Groq fallback (parsing `x-ratelimit-reset-tokens` and quota exhaustion), replay route (accepting recorded replies injected by `src/index.ts`), the `REPLAY_SET` switch that runs every turn on the replay route with a named check set from `src/model/check-sets/` (replies keyed by turn kind, seat and prompt mode), and one-token `ping()` per route that also names an active check set, plus `budgetPrompt()` and hand-written tool-call JSON parsers and schemas in `src/domain`.
- [ ] **User-visible result:** Agent turns execute through one interface on $0 routes with automatic fallback, bounded prompts within Groq's 8,000 TPM limit, and route reachability status for site setup.
- [ ] **Unit verification:** Vitest + fast-check tests verify Cloudflare-to-Groq fallback, 429 reset parsing, quota-spent signalling, replay route lookup, `REPLAY_SET` selecting a check set and its absence leaving the live routes, schema parse failures, and `budgetPrompt()` trimming only lowest-ranked lens objects while preserving protocol and brief; `npm run ci` passes.
- [ ] **Live verification:** A Node integration test runs `ModelAdapter` against real Cloudflare and Groq with the developer's free keys from a local `.env`; pass predicate: both routes answer `ping()`, return valid tool-call JSON for a sample position, and no paid endpoint is called. The in-Forge proof runs at Join 1.
- [ ] **Perf verification:** n/a (spike box records turn latency and token counts).

## PR-2: `brief` — Visible-set construction, brief ranking and sharing checks

- **Owner / track:** D1 (Track A) · **Feature:** `brief` · **Review-gated:** No
- **Flags:** `risk: security`, `algorithm` · **Estimate:** 0.5 d · **Target:** 6 Dec (PM)

- [ ] **Depends on:** `PR-1`.
- [ ] **Files:** `src/domain/visible.ts`, `src/domain/brief.ts`, `src/domain/sharing.ts`, `src/domain/index.ts`, `.claude/skills/verify-breakout-bubble/SKILL.md` (own section).
- [ ] **Tooling:** Run `forge-security-review` against the visible-set, brief removal, and crossing/paraphrase-overlap checks (0004) and resolve every critical or high finding before merge.
- [ ] **Change:** Implement `visibleSet()` (the sole constructor of `VisibleView`, stripping removed brief items from both seats' own lenses and the shared view), `buildBrief()` (work item plus up to 8 ranked initiator objects, flagging non-shared items as withheld), `sharedReaders()`, `crossing()`, and `paraphraseOverlap()` in pure TypeScript.
- [ ] **User-visible result:** Proposed briefs highlight withheld items and removed items cannot enter either seat's `VisibleView`; crossing items citing private objects or paraphrasing private excerpts are held.
- [ ] **Unit verification:** Vitest + fast-check property tests prove no removed brief item ever enters either seat's `VisibleView`, no object missing either reader passes `crossing()`, and private-excerpt overlap above threshold returns `hold`; `npm run ci` passes.
- [ ] **Live verification:** Pure domain module with no standalone Forge surface; live Jira panel proof (removing a proposed brief item and verifying its absence from both prompts' logs) executes at Join 1 (`PR-8`'s verification box with `PR-9`, 10 Dec AM), where `PR-8` adds `e2e/brief.spec.ts`, using the section appended to `.claude/skills/verify-breakout-bubble/SKILL.md`.
- [ ] **Perf verification:** n/a.

## PR-3: `personal-lens` — Persona and present-user lenses with visibility checks

- **Owner / track:** D1 (Track A) · **Feature:** `personal-lens` · **Review-gated:** No
- **Flags:** `risk: security` · **Estimate:** 0.5 d · **Target:** 7 Dec (AM)

- [ ] **Spike:** Uses the 5 Dec lens-timing spike's numbers against the 25 s resolver and 20 s Rovo limits.
- [ ] **Depends on:** `PR-2`.
- [ ] **Files:** `src/lens/**`, `.claude/skills/verify-breakout-bubble/SKILL.md` (own section).
- [ ] **Change:** Implement `PersonaLensSource` (JQL and CQL for entity-property-tagged objects read `asApp()`, readers taken from tags) and `AccountLensSource` (`asUser()` reads plus `readableBy` batch JQL/CQL checks, marking Jira comments with a role or group `visibility` restriction as readable by their own seat only), plus the entry functions `readForOpen` (both persona lenses for a demo open, the initiator's for a real one), `readForAccept` (the invitee's lens and which of the initiator's objects the invitee can read) and `readForApprove` (which of the invitee's objects the initiator can read). The agent card and decision memory come in `PR-24`; a persona's card page, tagged like any seeded object, already arrives here as an ordinary page.
- [ ] **User-visible result:** Persona seats return exactly their tagged evidence objects and real accounts return only work items, pages, and comments the present user can read.
- [ ] **Unit verification:** Vitest tests cover tag parsing, `readableBy` intersection, Confluence-absent degradation, and restricted Jira comment isolation; `npm run ci` passes.
- [ ] **Live verification:** Node integration tests run the entry functions against recorded Jira and Confluence REST responses for two permission sets. The live check with two real accounts (a restricted project, a restricted page and an internal comment) and the persona reads after seeding run at Join 1, once the resolvers call these functions; pass predicate: no lens or readers set holds an object its person cannot read.
- [ ] **Perf verification:** n/a (spike box records timing against 25 s / 20 s).

## PR-25: `model-adapter` — Prompt guard: model prompts only from a VisibleView

- **Owner / track:** D1 (Track A) · **Feature:** `model-adapter` · **Review-gated:** No
- **Flags:** `risk: security` · **Estimate:** 0.25 d · **Target:** 5 Dec (PM)

- [ ] **Depends on:** `PR-3`.
- [ ] **Files:** `src/domain/prompt.ts`, `src/domain/model.ts`, `src/domain/index.ts`, `src/engine/ports.ts` (the `ModelAdapter` port), `src/model/**`, `src/testing/**`, and the tests beside them.
- [ ] **Change:** Close H18, the high finding of Codex's round-3 review of `PR-0` (#22): nothing forces a model prompt through a `VisibleView`. `ModelCall.prompt` is the unbranded `Prompt`, `BudgetedPrompt` is a plain interface and `budgetParts` is exported, so `budgetPrompt(state: CollabState)` and a turn builder passing `state.evidence` both pass `tsc`, ESLint and dependency-cruiser. Brand `Prompt` and `BudgetedPrompt` so that the only way to build one is `budgetPrompt(view: VisibleView, protocol)` from a `VisibleView`, and make `ModelCall.prompt`, and with it the `ModelAdapter` port, take only the branded type. Stop exporting `budgetParts`. Add both probes to the planted violations of `PR-0`'s negative checks.
- [ ] **User-visible result:** Nothing new on screen. A turn builder (`PR-5`, `PR-7`, `PR-10`) can hand a model only a prompt built from its seat's `VisibleView`, so no sealed position or peer-only object reaches a prompt before the reveal.
- [ ] **Unit verification:** The two H18 probes, `budgetPrompt(state: CollabState)` in `src/domain/prompt.ts` and a turn builder passing `state.evidence` as `readonly VisibleObject[]` to a prompt function, each fail `tsc`, ESLint or dependency-cruiser; a mutation run that strips the brand is killed; `PR-1`'s unit tests and the `test:live` skip path still pass; `npm run ci` passes; FSRT is run and its findings reported.
- [ ] **Live verification:** n/a: no deployed surface changes, and the model routes' live check (`npm run test:live`) runs as before.
- [ ] **Perf verification:** n/a.
- [ ] **Review:** `PR-0`'s round-3 fix, reviewed in normal rounds (the owner's decision, 5 Dec 2026): at most 3, by Codex, or by the independent adversarial Opus 5.5 reviewer at xhigh effort only when Codex is unavailable. Its PR body says `Refs #1` (`PR-0`'s issue).

## PR-4: `site-setup` — Demo scenarios, idempotent seeder and admin page

- **Owner / track:** D2 (Track B) · **Feature:** `site-setup` · **Review-gated:** Yes (admin setup page)
- **Flags:** `risk: security` · **Estimate:** 1.5 d · **Target:** 7 Dec (AM)

- [ ] **Spike:** Uses the 5 Dec result on Confluence in one install and the Sharing link.
- [ ] **Depends on:** `PR-0`.
- [ ] **Files:** `src/seed/**`, `src/frontend/admin.tsx`, `src/frontend/components/setup/**`, `src/resolvers/setup.ts`, `src/resolvers/index.ts`, `.claude/skills/verify-breakout-bubble/SKILL.md` (own section).
- [ ] **Tooling:** Use Forge UI Kit MCP tools (`list-ui-kit-components`, `get-ui-kit-component-reference`, `atlassian-design-tokens`) for the admin page, and run a one-time development check with the Atlassian connector (Rovo MCP, running as the developer's account and spending site Rovo credits; never imported in app code) to confirm what Jira and Confluence return for each persona after seeding.
- [ ] **Change:** Commit the three drafted scenarios (settings sync, retiring API v1, release go/no-go; Alex and Sam personas, one private object per persona, each persona's agent card page labelled `breakout-bubble-card` and tagged for that persona only, each persona's one or two seeded history items as data (one shared with the other persona, one with a person who is not seated, so a claim citing it is held), planted-gap answer keys, and initial scenario-1 replay fixture; the seeder writes the card pages through its ordinary page path and the history needs no seeding call), implement idempotent REST seeding with stable entity-property keys and connectivity reporting (Confluence plus model `ping()`, naming any active check set), and build the UI Kit admin setup page and setup resolver.
- [ ] **User-visible result:** An admin clicks **Set up demo** on the Breakout Bubble admin page, creates all three scenarios' Jira work items, Confluence pages, and persona tags, and sees Confluence and model-route connectivity status; running setup a second time changes nothing.
- [ ] **Unit verification:** Vitest tests verify idempotent search-before-create behaviour, scenario schema compliance (a card and one or two history items per persona), private-object presence per persona, and connectivity report assembly; `npm run ci` passes.
- [ ] **Live verification:** Run the Playwright check in `.claude/skills/verify-breakout-bubble/SKILL.md` on a fresh development site: click **Set up demo** twice; pass predicate: first run creates all three scenarios' work items, Confluence pages (each persona's card page included), and tags and reports Confluence connectivity (the model routes report through PR-0's stub until Join 1, where the real ping is checked); second run creates zero duplicate items or pages.
- [ ] **Perf verification:** n/a.

## PR-5: `sealed-round` — SQL store, phase machine, turns worker and formal check

- **Owner / track:** D1 (Track A) · **Feature:** `sealed-round` · **Review-gated:** No
- **Flags:** `tricky`, `risk: concurrency`, `risk: security`, `algorithm` · **Estimate:** 1.5 d · **Target:** 8 Dec

- [ ] **Spike:** Uses PR-0's 0002 reveal spike.
- [ ] **Depends on:** `PR-25`.
- [ ] **Files:** `src/store/**`, `src/domain/phase.ts`, `src/domain/citations.ts`, `src/domain/index.ts`, `src/engine/**`, `src/turns/**`, `manifest.yml` (the consumer's `timeoutSeconds`), `docs/decisions/flows/collab.tla`, `docs/decisions/flows/collab.cfg`, `.github/workflows/ci.yml` (add TLC step), `.claude/skills/verify-breakout-bubble/SKILL.md` (own section).
- [ ] **Tooling:** Build the TLC CI formal check from `docs/decisions/flows/collab.tla` using pstack's `create-formal-verification-skill`, extending `collab.tla` to two decisions (`reopen_decision_id` and per-decision version gate), `lease_token` fencing, stored-result check before model call, read-while-present (no queued lens turns), the review stored as one row with its gaps and asks derived in a separate step so TLC can interrupt between them, rules 8 and 10 as revised in `flows/collab.md` (a page recorded or marked skipped; the initiator's lens read at open, an invitee's never before accept), and the Claude review's refinements listed there (fail-closed crossing with `hold` rows written after the reveal, decisions inserted only while `reviewing`, takeover of a stored result without an attempt).
- [ ] **Change:** Implement the Forge SQL `CollabStore` and its migrations (all 13 tables from `architecture.md`, run from the install and upgrade events and an hourly scheduled trigger, since the upgrade event fires on major versions only), `plan(state)` and `checkCitations()`, core engine commands (`openCollab`, `acceptInvite`, `declineInvite`, `withdraw`, `approveBrief`, `submitPosition`, `retryTurn` (a conditional reset from `failed` that takes one of the site's daily starts), `ensureFollowUps`, per-site daily budget, read queries), claim crossing at the reveal (each revealed claim passes `crossing()` and a held claim gets a `hold` row, so the peer's `VisibleView` carries only shareable claims; crossing fails closed, so views and prompts recompute `crossing()` and an item whose `hold` row is missing stays withheld until `ensureFollowUps` writes it), the `agentView` read query over `turn.object_ids`, the Forge `TurnQueue` adapter (one concurrency key per install, limit 2) with the consumer's `timeoutSeconds` set from the 5 Dec spike, and the turns queue consumer (fenced `lease_token` claims, `attempts < 2`, stored-result check, taking over an expired lease without an attempt when the result is stored, rate-limit attempt refund, `waiting_quota` UTC-day resume, and prompt builder importing `VisibleView` only from `src/domain`).
- [ ] **User-visible result:** Both seats write sealed positions from their own lenses with `sealed_at` recorded before the single atomic reveal; citations outside `VisibleView` are rejected and retried once before failing with Retry.
- [ ] **Unit verification:** TLC passes with zero violations and no deadlock on the extended `collab.tla`; fast-check proves `checkCitations()` rejects any citation outside `VisibleView`; fault-injection regression tests drive the real engine and turns worker through `src/testing` fakes covering Fix A (lost log entry), Fix B (third attempt), `collab_nofence2` (stale consumer without lease token), `collab_failedpos` (turn failed after result saved), parallel double-submit reveal (`RevealAtMostOnce`), `NoEarlyPositionInPrompt`, `SealedPositionImmutable`, `OptInBeforeLensRead`, rate-limit attempt refund, `waiting_quota` UTC resume, parallel log appends, lost push recovery (`NoQueuedTurnStranded`), a claim citing its author's private seeded object held at the reveal and absent from the peer's `VisibleView`, including after a crash or a peer read between the reveal and its `hold` rows, a stored result after a second attempt whose lease expired completing without a third call, Retry refused when the day's starts are spent, and the `TurnQueue` adapter setting the concurrency key; `npm run ci` passes.
- [ ] **Live verification:** The concurrent reveal on Forge SQL is first shown by PR-0's spike. At Join 1, on the deployed app: two concurrent submissions produce one `revealed_at` transition and one reveal log entry, and a held claim reaches the peer only as withheld.
- [ ] **Perf verification:** n/a.

## PR-6: `collab-panel` — Realtime notifier, panel resolvers and issue panel UI

- **Owner / track:** D2 (Track B) · **Feature:** `collab-panel` · **Review-gated:** Yes (primary Jira issue panel)
- **Flags:** `risk: security` · **Estimate:** 1.5 d · **Target:** 8 Dec

- [ ] **Spike (first box):** Build a UI Kit issue panel skeleton with a live Realtime subscription (`publishGlobal` + `signRealtimeToken` subscribe token) on the development site; confirm UI Kit covers all panel views or note any view requiring `Frame`.
- [ ] **Depends on:** `PR-4`.
- [ ] **Files:** `src/notify/**`, `src/resolvers/panel.ts`, `src/resolvers/index.ts`, `src/frontend/panel.tsx`, `src/frontend/components/panel/**`, `.claude/skills/verify-breakout-bubble/SKILL.md` (own section).
- [ ] **Tooling:** Use Forge UI Kit MCP tools (`list-ui-kit-components`, `get-ui-kit-component-reference`, `atlassian-design-tokens`) for every UI Kit component and token.
- [ ] **Change:** Implement `src/notify` (`publishGlobal` carrying only collab id, phase, and version with a signed token, plus viewer subscribe token issuance), panel read/command resolvers reading the acting account strictly from Forge request context, and the UI Kit issue panel covering all phases (seat picker, invite/accept/decline/withdraw, brief display with withheld markers, item removal and approval, live phase transitions via Realtime re-read without reload, echo warning banner, persona switcher for demo collabs, single-seat action gating for real collabs, `waiting_quota` with the **Watch a recorded run** button calling `openReplay`, and Retry), open, accept and approve resolvers that call `readForOpen`, `readForAccept` and `readForApprove` before the engine command, and a minimal **What this agent could see** list per turn from `agentView`, labelling card and memory items by kind, with one line when a seat has no agent card (missing, or Confluence not connected).
- [ ] **User-visible result:** Opening a seeded work item shows the Breakout Bubble panel; users start a breakout, trim and approve the brief, watch phases advance live without reloading, switch Alex/Sam in demo mode, and see only their own seat's actions in two-account mode.
- [ ] **Unit verification:** Vitest tests verify resolver context-account enforcement, Realtime subscribe-token participant checks, and `PanelView` phase rendering against `FakeEngine`; `npm run ci` passes (including the `publishGlobal` 3-arg lint rule).
- [ ] **Live verification:** Deploy Track B (`FakeEngine`) to the development site and run the Playwright scenario in `.claude/skills/verify-breakout-bubble/SKILL.md`; pass predicate: triggering a phase advance updates the open panel via Realtime without page reload, Alex/Sam switching works on a demo collab, and a second real account sees only its own seat's actions. The lens reads in the open, accept and approve resolvers run live at Join 1 with two accounts of different permissions.
- [ ] **Perf verification:** n/a.
- [ ] Hands-on checkpoint BB-1 (8 Dec PM, about 40 min, both developers): on the development site, press Set up demo twice on the admin page; read the three scenarios, each persona's agent card and seeded decision history; on scenario 1's work item, open the panel from the app's actions button; start a breakout, trim the brief and approve it; step through the phases on `FakeEngine`, switching between Alex and Sam; open "What this agent could see". Good: Confluence shows as connected and the second press creates nothing new; the stories read as real work, and each side holds a fact the other lacks; the panel updates live without a refresh, and it is always clear whose seat is whose.

## PR-7: `cross-review` — Review turns, insert-only review row and gap crossing

- **Owner / track:** D1 (Track A) · **Feature:** `cross-review` · **Review-gated:** No
- **Flags:** `risk: concurrency` · **Estimate:** 0.5 d · **Target:** 9 Dec (AM)

- [ ] **Depends on:** `PR-5`.
- [ ] **Files:** `src/domain/phase.ts`, `src/engine/review.ts`, `src/engine/index.ts`, `src/turns/review.ts`, `src/turns/index.ts`, `src/store/review.ts`, `src/store/index.ts`, `src/model/check-sets/held-gap.json`, `.claude/skills/verify-breakout-bubble/SKILL.md` (own section).
- [ ] **Change:** Add review turns in `src/turns` (prompt built from `VisibleView`, which carries only the peer's claims that are not held) and `submitReview` in `src/engine` that inserts the parsed reply once into the insert-only `review` table, derives deterministic index-keyed `gap` rows with `raised_by`, applies `crossing()` to each gap (creating `hold` rows for gaps citing private objects), and advances phase when both reviews finish.
- [ ] **User-visible result:** After the reveal, each agent produces cited gaps attributed to its raiser, with private-evidence gaps held as withheld rather than leaked.
- [ ] **Unit verification:** Fault-injection tests drive `submitReview` through crashes between inserting `review` and deriving `gap` rows, confirming redelivery re-derives identical gaps from the single stored review without tearing across two model replies, and confirms gaps citing private objects become `hold` rows; `npm run ci` passes.
- [ ] **Live verification:** Verified live in `PR-8`'s Join 1 verification box (10 Dec AM), which adds `e2e/cross-review.spec.ts`, via `.claude/skills/verify-breakout-bubble/SKILL.md`; pass predicate: on the live routes, revealed Scenario 1 produces cited gaps with "caught by" attribution for both seats; with `REPLAY_SET=held-gap`, a check set in which one gap cites its raiser's private object, that gap is held and reaches the other seat only as withheld.
- [ ] **Perf verification:** n/a.

## PR-8: `owner-decision` (Track A) — Routing, resolution, publish turn and engine wiring

- **Owner / track:** D1 (Track A) · **Feature:** `owner-decision` · **Review-gated:** No
- **Flags:** `algorithm` · **Estimate:** 1.0 d (0.5 d build, 0.5 d Join 1 verification) · **Target:** 9 Dec (PM) build, 10 Dec (AM) verification

- [ ] **Depends on:** `PR-7`; its verification box also needs `PR-9` on `main`.
- [ ] **Files:** `src/domain/phase.ts`, `src/domain/routing.ts`, `src/domain/index.ts`, `src/engine/decision.ts`, `src/engine/index.ts`, `src/turns/publish.ts`, `src/turns/index.ts`, `src/store/decision.ts`, `src/store/index.ts`, `src/index.ts`, `.dependency-cruiser.cjs`, `e2e/brief.spec.ts`, `e2e/personal-lens.spec.ts`, `e2e/sealed-round.spec.ts`, `e2e/cross-review.spec.ts`, `.claude/skills/verify-breakout-bubble/SKILL.md` (own section).
- [ ] **Change:** Implement `routeOwner()` (seat domain match with assignee then initiator fallback), visible-gap resolution in `ensureFollowUps` (excluding held or declined gaps from agreed gaps and decisions; creating stance and judgement decisions carrying both positions, each inserted only while the collab is `reviewing`, with every move to `recording` guarded by no undecided decision), `decide`, `reassign`, gap dismissal with reason, `recordPublished`, publish turns (an id carrying the collab version at which recording began, Confluence errors giving the attempt back, closing cleanly when Confluence is absent), hold expiry (`expire`) at close, and replace `FakeEngine` and test fakes in `src/index.ts` with the real engine, store, lenses, model adapter (wired to `src/seed` recorded runs), and turns worker while adding the `dependency-cruiser` rule that `src/index.ts` never imports `src/testing`.
- [ ] **User-visible result:** Contested gaps and differing stances route to their owner, decisions advance through `recording` to `closed` via a publish turn, and the deployed app runs entirely on the real engine.
- [ ] **Unit verification:** Vitest tests verify `routeOwner()` mapping and fallbacks, exclusion of held/declined gaps from resolution, `decide`/`reassign`/dismissal rules, hold expiry at close, a share racing two resolving consumers never leaving `recording` with an open decision, a crash after the page create adopting that page on redelivery, no-Confluence graceful close, and `dependency-cruiser` rejection of any `src/testing` import in `src/index.ts`; `npm run ci` passes.
- [ ] **Live verification (Join 1 — slice verified 10 Dec AM):** After `PR-8` and `PR-9` both merge to `main`, deploy, run the end-to-end slice scenario in `.claude/skills/verify-breakout-bubble/SKILL.md` on Scenario 1, and run the slice specs (`collab-panel`, `personal-lens`, `brief`, `sealed-round`, `cross-review`, `owner-decision`), saving the proof under `.claude/proof/PR-8/`; pass predicate: site setup -> open breakout -> both lenses -> trim one brief item (absent from both turns' **What this agent could see** lists) -> sealed positions -> reveal -> cross-review -> owner decides -> minimal Confluence decision page created and linked from the Jira work item, all updating live on the panel without reload; the open, accept and approve resolvers read each lens as its person (two accounts with different permissions), the model routes answer the setup ping, and turns run on the deployed queue with its concurrency key.
- [ ] **Perf verification:** n/a.
- [ ] Hands-on checkpoint BB-2 (10 Dec from noon, after the Join 1 live check, with PR-9 merged; about 60 min; Track A developer, plus someone new to the app if possible; Track B developer optional): run scenario 1 end to end on real models (`REPLAY_SET` unset), from starting the breakout through the owners' decisions to the Confluence decision page; if a second account is free, run it with one person per seat. Good: the two positions differ, and each traces to its own side's information; a planted gap is raised and credited to the side that held it; each decision reaches the right owner; the page links to its sources rather than copying them, and shows withheld items only as withheld; nothing private crosses to the other seat.

## PR-9: `owner-decision` (Track B) — Confluence decision publisher and decision UI

- **Owner / track:** D2 (Track B) · **Feature:** `owner-decision` · **Review-gated:** Yes (decision/hold UI and Confluence page)
- **Flags:** `risk: security` · **Estimate:** 1.0 d · **Target:** 9 Dec (PM)

- [ ] **Depends on:** `PR-6` *(merges independently to `main`; combines with `PR-8` at Join 1, merged 9 Dec and verified live 10 Dec AM, for the end-to-end slice)*.
- [ ] **Files:** `src/confluence/**`, `src/frontend/components/decision/**`, `src/frontend/panel.tsx`, `src/resolvers/decision.ts`, `src/resolvers/index.ts`, `.claude/skills/verify-breakout-bubble/SKILL.md` (own section).
- [ ] **Tooling:** Use Forge UI Kit MCP tools (`list-ui-kit-components`, `get-ui-kit-component-reference`, `atlassian-design-tokens`) for the decision cards and reusable held-item share/decline card.
- [ ] **Change:** Implement `DecisionPublisher` in `src/confluence` (looks up the collab's fixed page title and adopts a page it finds, otherwise creates a Confluence decision page containing both positions, links rather than excerpts for cited objects, withheld claims shown only as withheld, and decisions, adds a Jira remote link whose `globalId` is the collab id, and reports skipped cleanly when Confluence is absent) and add the decision controls (pick A, pick B, write own, dismiss gap with reason, reassign) and reusable hold share/decline card (warning that sharing cannot be recalled) to the panel and resolvers.
- [ ] **User-visible result:** Owners resolve, dismiss, or reassign decisions and act on held items from the panel; closing creates and links the Confluence decision page (or reports it skipped when Confluence is unconnected).
- [ ] **Unit verification:** Vitest tests verify Confluence storage-format rendering (links only, never private excerpts; withheld items redacted), remote-link creation, adopting an existing page with the collab's title instead of creating a second, no-Confluence fallback, and decision/hold resolver commands; `npm run ci` passes.
- [ ] **Live verification:** Run the decision-and-publish scenario in `.claude/skills/verify-breakout-bubble/SKILL.md` on the development site (before the join, a Node integration test renders the page body and creates it on the development site through REST; the panel-driven proof runs at Join 1 with `PR-8`); pass predicate: picking a position, dismissing a gap with reason, and reassigning all persist, and a Confluence page carrying both positions and links is created and linked from the Jira work item.
- [ ] **Perf verification:** n/a.

## PR-10: `ask-agent` (Track A) — Post-reveal asks, answer turns and crossing holds

- **Owner / track:** D1 (Track A) · **Feature:** `ask-agent` · **Review-gated:** No
- **Flags:** `tricky`, `risk: concurrency`, `risk: security` · **Estimate:** 1.5 d · **Target:** 11 Dec

- [ ] **Depends on:** `PR-8`.
- [ ] **Files:** `src/domain/phase.ts`, `src/engine/ask.ts`, `src/engine/index.ts`, `src/turns/answer.ts`, `src/turns/index.ts`, `src/store/ask.ts`, `src/store/index.ts`, `src/model/check-sets/held-answer.json`, `.claude/skills/verify-breakout-bubble/SKILL.md` (own section).
- [ ] **Change:** Derive up to 2 asks per side from the stored `review` row, apply `crossing()` to each ask's question and gap (an ask that fails it becomes `withheld`, is logged `hold` and gets no answer turn), queue and run answer turns (checking the 50k per-breakout token ceiling on claim and expiring remaining asks when spent), store the answer in `submitAnswer` with a conditional update from `open` and apply `crossing()` to the stored answer (creating `hold` rows when an answer needs a private object), implement conditional `share` and `decline` commands from `held`, and gate escalation in `ensureFollowUps` until every answer turn has finished (`done`, `failed`, or `expired`, held answers included).
- [ ] **User-visible result:** During review an agent asks the other up to two questions; answers citing shared objects attach to the gap/decision card, while answers needing private objects are held for owner share/decline without blocking the collab.
- [ ] **Unit verification:** Fault-injection tests enforce `AsksBoundedAfterReveal` (no ask before reveal, max 2/side), a withheld ask (its question overlapping the asker's private excerpts, or its gap held) never reaching the other agent, `HeldAnswerGated` (shared crosses, declined/expired never crosses), resolution waiting until queued answer turns finish, 50k token ceiling expiry on claim, and idempotent `share`/`decline` conditional updates; `npm run ci` passes.
- [ ] **Live verification:** Deploy with `REPLAY_SET=held-answer`, a check set in which one answer cites the answering persona's private object, and run a Scenario 1 breakout via `.claude/skills/verify-breakout-bubble/SKILL.md`; pass predicate: an ask triggers an answer turn, an answer citing a private object is stored as `held` (never exposed to the peer) until `share` is invoked, and at most 2 asks per side are accepted.
- [ ] **Perf verification:** n/a.

## PR-11: `echo-check` — Deterministic echo detection and devil's-advocate mode

- **Owner / track:** D1 (Track A) · **Feature:** `echo-check` · **Review-gated:** No
- **Flags:** `algorithm` · **Estimate:** 1.0 d · **Target:** 12 Dec

- [ ] **Depends on:** `PR-10`.
- [ ] **Files:** `src/domain/echo.ts`, `src/domain/index.ts`, `src/engine/reveal.ts`, `src/engine/index.ts`, `src/turns/review.ts`, `src/model/check-sets/echo.json`, `.claude/skills/verify-breakout-bubble/SKILL.md` (own section).
- [ ] **Change:** Implement pure `echo()` (same stance and citation Jaccard >= 0.5 with zero model call), run it before the reveal and write `collab.echo` in the reveal statement itself, append an `echo` log entry, and switch review turns into devil's-advocate mode (instructing each agent to attack the shared stance from evidence outside the citation overlap with no extra turns).
- [ ] **User-visible result:** When both agents converge on the same stance and overlapping citations, the panel displays an echo warning and the review round runs in devil's-advocate mode.
- [ ] **Unit verification:** Vitest + fast-check tests prove Jaccard threshold boundaries (`< 0.5` vs `>= 0.5`), differing-stance non-triggers, zero model calls during echo computation, and devil's-advocate prompt construction; `npm run ci` passes.
- [ ] **Live verification:** Run the echo scenario in `.claude/skills/verify-breakout-bubble/SKILL.md` on the development site with `REPLAY_SET=echo`, a check set whose two positions take the same stance with citation Jaccard >= 0.5; pass predicate: panel displays the echo warning banner and log records `echo` with zero extra model turns. The `echo` set holds review replies only for devil's-advocate prompts, so a review turn built in the normal mode finds no reply and fails: the run passes only if the round ran in devil's-advocate mode.
- [ ] **Perf verification:** n/a.

## PR-12: `collab-log` (Track A) — Append-only log queries, redaction and immutability

- **Owner / track:** D1 (Track A) · **Feature:** `collab-log` · **Review-gated:** No
- **Flags:** `risk: security` · **Estimate:** 0.5 d · **Target:** 13 Dec (AM)

- [ ] **Depends on:** `PR-11`.
- [ ] **Files:** `src/store/log.ts`, `src/store/index.ts`, `src/engine/log.ts`, `src/engine/index.ts`, `.claude/skills/verify-breakout-bubble/SKILL.md` (own section).
- [ ] **Change:** Expose ordered append-only log reads (by `at`, then auto-increment `id`), per-viewer redaction replacing unreadable object references with `private object`, and the "what each agent could see" query backed by `turn.object_ids` (post-trimming prompt evidence), while ensuring `CollabStore` exposes no update or delete operation on `log_entry`.
- [ ] **User-visible result:** Every read, share, ask, and decision is retrievable in order with per-viewer privacy redaction, and each turn reports the exact evidence set that entered its prompt.
- [ ] **Unit verification:** Vitest tests verify chronological `(at, id)` ordering under parallel appends, per-viewer redaction of private objects, exact `turn.object_ids` matching post-trimming prompts, Fix A log-repair coverage across all effects, and rejection/absence of edit and delete paths on `log_entry`; `npm run ci` passes.
- [ ] **Live verification:** The live log check runs in PR-16, which adds the resolver and view; here the store and query are proved by tests through the fakes.
- [ ] **Perf verification:** n/a.

## PR-13: `review-reopen` (Track A) — Crash-safe reopen and multi-decision version gate

- **Owner / track:** D1 (Track A) · **Feature:** `review-reopen` · **Review-gated:** No
- **Flags:** `risk: concurrency` · **Estimate:** 1.0 d · **Target:** 14 Dec (AM)

- [ ] **Depends on:** `PR-12`.
- [ ] **Files:** `src/domain/phase.ts`, `src/engine/reopen.ts`, `src/engine/index.ts`, `src/store/reopen.ts`, `src/store/index.ts`, `src/model/check-sets/two-decisions.json`, `.claude/skills/verify-breakout-bubble/SKILL.md` (own section).
- [ ] **Change:** Implement `reopen` enforcing the non-decider guard and two-statement crash-safe order (first updating `collab` to `phase = 'escalated'`, `version = version + 1`, `reopen_decision_id`, `reopen_reason`; second marking that decision `reopened`), `ensureFollowUps` crash recovery for half-completed reopens, recording gated on every decision being decided and the reopened decision matching the current `collab.version`, and keeping `active_key` `NULL` on close and reopen.
- [ ] **User-visible result:** Only the non-deciding participant can reopen a closed decision with a reason; the reopened decision returns to its owner while untouched decisions keep their outcomes, and re-deciding advances cleanly to a new Confluence page version.
- [ ] **Unit verification:** Fault-injection regression tests drive the real engine through Fix C (crash between reopen statements never leaves a closed collab with an open decision), `collab2dec` (reopening one of two decisions advances to `recording` and `closed` without deadlock once re-decided at the new version), `ReopenByNonDecider`, `ClosedHasDecisionAndPage`, and `active_key` non-collision with a newer breakout on the same work item; `npm run ci` passes.
- [ ] **Live verification:** Run the reopen engine probe in `.claude/skills/verify-breakout-bubble/SKILL.md` on the development site, on a breakout closed with two decisions under `REPLAY_SET=two-decisions`, a check set whose stances differ and whose gap needs judgement; pass predicate: decider reopen is rejected, non-decider reopen logs `reopen`, re-deciding only the reopened decision re-records and re-closes the collab; the same-page version update is checked in PR-17.
- [ ] **Perf verification:** n/a.

## PR-14: `rovo-front-door` — Rovo chat agent, fast actions and reusable skill

- **Owner / track:** D2 (Track B) · **Feature:** `rovo-front-door` · **Review-gated:** Yes (Rovo chat and skill interaction)
- **Flags:** `risk: security` · **Estimate:** 4.0 d · **Target:** 13 Dec

- [ ] **Spike:** Uses the 5 Dec `rovo:skill` spike, its timeout measurement and the second agent it set up in Rovo Studio.
- [ ] **Depends on:** `PR-9`, **Join 1: `PR-8` (expected 9 Dec)**.
- [ ] **Files:** `src/rovo/**`, `skills/breakout-bubble/SKILL.md`, `skills/breakout-bubble/references/**`, `.claude/skills/verify-breakout-bubble/SKILL.md` (own section).
- [ ] **Change:** Implement the three fast Rovo actions (`startBreakout`, calling `readForOpen` (both persona lenses for a demo, the initiator's as them for a real breakout) and then `openCollab`, and returning the panel link plus what step it awaits; `getBreakoutPhase`; `listWaitingDecisions`) and author the `rovo:skill` protocol instructions and references in `skills/breakout-bubble/` bound to those actions.
- [ ] **User-visible result:** Users in Rovo chat open a breakout on a work item, check its phase, and list decisions waiting on them; another Rovo agent invokes the Breakout Bubble skill on a work item and receives a queued breakout back.
- [ ] **Unit verification:** Vitest tests verify all three action handlers (including idempotent retry via `active_key`, context-derived acting account, and response payload telling the user which approval/accept step is pending) and validate `skills/breakout-bubble/` structure against the docs allowlist; `npm run ci` passes.
- [ ] **Live verification:** Run the Rovo chat and cross-agent skill scenarios in `.claude/skills/verify-breakout-bubble/SKILL.md` on the development site; pass predicate: Rovo chat opens a breakout on a seeded work item, reports its phase, and lists waiting decisions, and the second Rovo Studio agent from the 5 Dec spike invokes the `rovo:skill` and receives a queued breakout link back.
- [ ] **Perf verification:** Metric: end-to-end Rovo action wall-clock latency (seconds) for `startBreakout`, `getBreakoutPhase`, and `listWaitingDecisions`. Probe: timed Rovo chat invocations and Forge function logs on a seeded work item and a real-account work item. Trunk baseline: Day-1 Rovo timeout spike measurement and `PR-0` stub-action latency measured first. Fail threshold: any action >= 20 s or exceeding the Day-1 spike's measured Rovo chat timeout.
- [ ] Hands-on checkpoint BB-3 (13 Dec PM, about 30 min, both developers): in Rovo chat, ask Breakout Bubble to open a breakout, report its phase and list the decisions waiting; have the second agent start a breakout through the `breakout-bubble` skill; follow every link the answers give. Good: every answer arrives in under 20 s and names the next step; the second agent gets a queued breakout with no extra setup; each link opens the right breakout.

## PR-15: `ask-agent` (Track B) — Asks, attached answers and held-answer UI

- **Owner / track:** D2 (Track B) · **Feature:** `ask-agent` · **Review-gated:** Yes (asks and held-answer controls)
- **Flags:** none · **Estimate:** 0.5 d · **Target:** 14 Dec (AM)

- [ ] **Depends on:** `PR-14`, `PR-10` (Track A, expected 11 Dec).
- [ ] **Files:** `src/frontend/components/asks/**`, `src/frontend/panel.tsx`, `src/resolvers/ask.ts`, `src/resolvers/index.ts`, `.claude/skills/verify-breakout-bubble/SKILL.md` (own section).
- [ ] **Tooling:** Use Forge UI Kit MCP tools (`list-ui-kit-components`, `get-ui-kit-component-reference`, `atlassian-design-tokens`).
- [ ] **Change:** Render each agent's asks (a withheld ask only as withheld), attach public or shared answers to their gap and decision cards, wire held answers to the share/decline card (stating that a share is logged and cannot be recalled), and connect the resolver handlers to `EngineApi.share` and `EngineApi.decline`.
- [ ] **User-visible result:** Participants see peer questions and answers on decision cards and can share or decline held answers directly from the panel.
- [ ] **Unit verification:** Vitest tests verify ask/answer rendering, held-answer owner-only action visibility, and `share`/`decline` resolver wiring; `npm run ci` passes.
- [ ] **Live verification:** Run the Playwright held-answer scenario in `.claude/skills/verify-breakout-bubble/SKILL.md` on the development site with `REPLAY_SET=held-answer` (PR-10's check set); pass predicate: a private-object answer appears as withheld to the asker and offers Share/Decline to its owner, and sharing reveals the answer on the decision card and logs `share`.
- [ ] **Perf verification:** n/a.

## PR-16: `collab-log` (Track B) — Audit timeline and agent-visibility view

- **Owner / track:** D2 (Track B) · **Feature:** `collab-log` · **Review-gated:** Yes (audit log and visibility panel view)
- **Flags:** `risk: security` · **Estimate:** 0.5 d · **Target:** 14 Dec (PM)

- [ ] **Depends on:** `PR-15`, `PR-12` (Track A, expected 13 Dec AM).
- [ ] **Files:** `src/frontend/components/log/**`, `src/frontend/panel.tsx`, `src/resolvers/log.ts`, `src/resolvers/index.ts`, `.claude/skills/verify-breakout-bubble/SKILL.md` (own section).
- [ ] **Tooling:** Use Forge UI Kit MCP tools (`list-ui-kit-components`, `get-ui-kit-component-reference`, `atlassian-design-tokens`).
- [ ] **Change:** Add the append-only audit log view (listing every read, share, ask, and decide in order with per-viewer `private object` redaction) and the "what each agent could see" tab showing per-turn `object_ids`, wired to the log resolver.
- [ ] **User-visible result:** Users inspect the full ordered audit trail and verify exactly which evidence objects entered each agent's prompt, with private objects redacted for non-readers.
- [ ] **Unit verification:** Vitest tests verify ordered log rendering, per-viewer redaction display, and per-turn visibility lists; `npm run ci` passes.
- [ ] **Live verification:** Run the Playwright log scenario in `.claude/skills/verify-breakout-bubble/SKILL.md` on a completed breakout on the development site; pass predicate: read, share, ask, and decide entries render in order, "what each agent could see" excludes a removed brief item, and a second real account sees `private object` for unreadable items. This is also the live check of PR-12's log query.
- [ ] **Perf verification:** n/a.

## PR-17: `review-reopen` (Track B) — Disagree UI and Confluence page version update

- **Owner / track:** D2 (Track B) · **Feature:** `review-reopen` · **Review-gated:** Yes (reopen interaction and page update)
- **Flags:** none · **Estimate:** 0.5 d · **Target:** 15 Dec (AM)

- [ ] **Depends on:** `PR-16`, **Join 2: `PR-13` (expected 14 Dec AM)**.
- [ ] **Files:** `src/confluence/update.ts`, `src/confluence/index.ts`, `src/frontend/components/reopen/**`, `src/frontend/panel.tsx`, `src/resolvers/reopen.ts`, `src/resolvers/index.ts`, `.claude/skills/verify-breakout-bubble/SKILL.md` (own section).
- [ ] **Tooling:** Use Forge UI Kit MCP tools (`list-ui-kit-components`, `get-ui-kit-component-reference`, `atlassian-design-tokens`).
- [ ] **Change:** Add the **I disagree** button and reason form for the non-deciding participant on closed breakouts, wire it to `EngineApi.reopen`, and extend `src/confluence` so re-recording after a reopen updates the existing Confluence decision page as a new version rather than creating a duplicate, reading the current version first and skipping the write when the page already shows the collab's current version.
- [ ] **User-visible result:** The participant who did not decide can click **I disagree** with a reason to reopen the decision to its owner, and the revised outcome updates the same Confluence page version.
- [ ] **Unit verification:** Vitest tests verify non-decider button gating, reason requirement, resolver wiring, and Confluence page-version increment on update; `npm run ci` passes.
- [ ] **Live verification:** Run the Playwright reopen scenario in `.claude/skills/verify-breakout-bubble/SKILL.md` on the development site, on a breakout closed under `REPLAY_SET=two-decisions` (PR-13's check set); pass predicate: the non-decider clicks **I disagree** with a reason, the decision reopens and logs `reopen`, and re-deciding increments the same Confluence page's version number.
- [ ] **Perf verification:** n/a.

## PR-18: `baseline` — Comparison harness, measured results and recorded runs

- **Owner / track:** D2 (Track B) · **Feature:** `baseline` · **Review-gated:** Yes (demo panel measured-results table)
- **Flags:** none · **Estimate:** 2.0 d active coding (model runs paced across 15 to 17 Dec UTC quota resets) · **Target:** 17 Dec

- [ ] **Depends on:** `PR-17`, `PR-24` (Track A, expected 15 Dec AM, before the first runs).
- [ ] **Files:** `baseline/**`, `src/seed/recorded-runs.json`, `src/seed/index.ts`, `src/frontend/components/baseline/**`, `src/frontend/panel.tsx`, `src/resolvers/baseline.ts`, `src/resolvers/index.ts`, `.claude/skills/verify-breakout-bubble/SKILL.md` (own section).
- [ ] **Tooling:** Use Forge UI Kit MCP tools (`list-ui-kit-components`, `get-ui-kit-component-reference`, `atlassian-design-tokens`) for the measured-results table shown on demo collabs.
- [ ] **Change:** Build the Node CLI harness in `baseline/` wiring real `engine`, `turns`, `model`, `seed`, and `testing` fakes against D2's own free Cloudflare/Groq keys in a gitignored `.env`, run 3 scenarios x 5 runs per arm (single shared-context agent on Cloudflare vs Breakout Bubble) paced across 15 to 17 Dec, with both personas' cards and seeded history in both arms, so the single agent sees everything the two seats see between them, score caught gaps in code by planted-gap citation IDs, write `baseline/results/*.json`, display the measured table on demo collabs, and commit real recorded runs to `src/seed` for the replay route.
- [ ] **User-visible result:** `baseline/results/*.json` records the measured comparison across all three scenarios, demo collabs display the measured table, and **Watch a recorded run** replays real recorded turns through the live engine checks.
- [ ] **Unit verification:** Vitest tests verify deterministic citation-ID gap scoring, aggregation into the summary table, and replay-run schema validity; `gitleaks` confirms `.env` and API keys are absent from git; `npm run ci` passes.
- [ ] **Live verification:** Run the CLI harness across all 3 scenarios x 5 runs per arm and verify the demo panel check in `.claude/skills/verify-breakout-bubble/SKILL.md`; pass predicate: `baseline/results/*.json` contains 30 completed runs with model, route, date, token counts, and citation-scored gaps written as measured, and a demo panel renders the table and completes a recorded replay labelled as replayed.
- [ ] **Perf verification:** n/a.
- [ ] Hands-on checkpoint BB-5 (17 Dec PM, about 60 min, both developers plus someone new to the app): install on a clean site from the Sharing link using only the README, and time it; run scenario 1; compare against the Measured comparison table; open Watch a recorded run (the panel offers it only when both model routes report their quota spent, so use the development site with both forced to, as PR-23's check does, unless the clean site's quota is already spent); try Rovo once. Good: the install works from the README alone; the table says "measured", gives its run count and matches what the run shows; the replay is labelled as a recording; nothing assumes the developers' own sites.

## PR-24: `personal-lens` — Agent card and decision memory

- **Owner / track:** D1 (Track A) · **Feature:** `personal-lens` · **Review-gated:** No
- **Flags:** `risk: security` · **Estimate:** 1.0 d · **Target:** 14 Dec (PM) to 15 Dec (AM)

- [ ] **Depends on:** `PR-13`.
- [ ] **Files:** `src/lens/**`, `src/engine/memory.ts`, `src/engine/index.ts`, `src/store/memory.ts`, `src/store/index.ts`, `src/domain/budget.ts`, `src/domain/index.ts`, `src/testing/**`, `src/index.ts`, `e2e/personal-lens.spec.ts`, `.claude/skills/verify-breakout-bubble/SKILL.md` (own section).
- [ ] **Change:** Implement [0013](0013-personal-context.md). Each `readFor*` entry function first finds the present person's agent card with one CQL search as them (`type = page and label = "breakout-bubble-card" and creator = currentUser()`, newest first, one page) and stores it first as kind `card` with an excerpt of at most 1,500 characters; a persona's tagged card page becomes kind `card`; no Confluence or no page sets the seat's card status. The store's memory query returns a person's or persona's three most recent decided decisions in closed, non-replayed collabs; `openCollab` and `acceptInvite` merge them with the persona's seeded history from the composition root and add them as kind `memory` (title, outcome, reason, link), keyed `confluence:ID` when the earlier collab has a page and otherwise `decision:ID` or `history:KEY`, with readers from the readers checks (real seats with a page) or the earlier collab's participants. `budgetPrompt` gives the card 500 and memory 400 tokens within the own lens, dropping ranked objects first, then the oldest memory, never the card; the brief excludes both kinds; `src/testing`'s fixture lenses and in-memory store carry cards and memory, so the baseline harness gets them.
- [ ] **User-visible result:** On a seeded site each seat's **What this agent could see** list starts with its card and lists its recent decisions; a claim citing Alex's card or Alex's decision with a person who is not seated reaches Sam only as withheld, while one citing an earlier Alex and Sam decision crosses.
- [ ] **Unit verification:** Vitest tests cover the card search and its absence, the memory query's order, limit and exclusions (open, replayed and other-kind collabs), the merge with seeded history, readers for each id form, the budget's drop order, the brief excluding card and memory, and the paraphrase check holding a claim that rewords the author's private card; `npm run ci` passes.
- [ ] **Live verification:** Extend `e2e/personal-lens.spec.ts` and run it on the development site after setup; pass predicate: both persona seats show their card first and their seeded history; after one demo breakout closes, the next breakout for the same persona lists that decision; a real account without a card page sees the "no agent card" line, and with one sees it first; held card and memory claims show as withheld to the other side.
- [ ] **Perf verification:** n/a (one extra CQL search per lens read, inside the lens-timing spike's margin).
- [ ] Hands-on checkpoint BB-4 (15 Dec midday, with PR-17 merged and Set up demo run again; about 60 min; Track A developer; Track B developer optional): ask an agent a question after the reveal, then share one held answer and decline another; trigger the echo warning (for the held answers and the echo, set `REPLAY_SET` to the check set that produces them, since a free model cannot be counted on to; use real models for the rest); read the audit log and "What each agent could see"; press I disagree, re-decide, and reopen the Confluence page; check each agent card's status and that past decisions shape a position. Good: a declined answer never crosses; an echo turns the review to devil's advocate; the log is complete and in order; the reopen updates the same page as a new version. Any Change item that affects the engine lands before PR-18's first baseline run.

## PR-23: `model-adapter` — Watch a recorded run

- **Owner / track:** D1 (Track A) · **Feature:** `model-adapter` · **Review-gated:** No
- **Flags:** `risk: money` · **Estimate:** 0.5 d · **Target:** 15 Dec (PM)

- [ ] **Depends on:** `PR-24`.
- [ ] **Files:** `src/engine/replay.ts`, `src/engine/index.ts`, `src/domain/phase.ts`, `src/store/collab.ts`, `src/store/index.ts`, `src/index.ts`, `.claude/skills/verify-breakout-bubble/SKILL.md` (own section).
- [ ] **Change:** Implement `openReplay` for demo collabs: it opens a separate collab with `replayed` set, which takes no `active_key` and whose id derives from the waiting collab's, so a second press returns the same replay, and runs every turn on the replay route with the scenario's recorded replies, so all citation, sharing and echo checks still run in code and the run is labelled as replayed.
- [ ] **User-visible result:** When both free routes have spent their daily quota, **Watch a recorded run** on a demo collab completes a full breakout without calling a provider.
- [ ] **Unit verification:** Tests through the fakes: a replayed collab completes with zero provider calls, coexists with a waiting collab on the same work item, and runs every check; `npm run ci` passes.
- [ ] **Live verification:** With both routes forced to report their quota spent on the development site, press **Watch a recorded run** on a scenario-1 demo collab (PR-4's recorded fixture); pass predicate: the replayed breakout reaches its decision with zero provider calls in `site_usage`, and the panel labels it replayed.
- [ ] **Perf verification:** n/a.

---

## Stretch PRs (start only if a track is ahead on 14 Dec)

## PR-19: `teamwork-graph-lens` — Teamwork Graph lens source with REST fallback (Stretch)

- **Owner / track:** D1 (Track A) · **Feature:** `teamwork-graph-lens` · **Review-gated:** No
- **Flags:** `risk: security` · **Estimate:** 1.5 d · **Target:** 16 Dec (stretch, only if Track A is ahead on 14 Dec)

- [ ] **Depends on:** `PR-23`.
- [ ] **Files:** `src/lens/teamwork-graph.ts`, `src/lens/index.ts`, `src/index.ts`, `manifest.yml`, `.claude/skills/verify-breakout-bubble/SKILL.md` (own section).
- [ ] **Tooling:** Use Forge MCP tools `get-api-required-scopes`, `list-forge-modules`, and `forge-app-manifest-guide` before editing `manifest.yml` to verify every required Teamwork Graph scope (a missing scope silently returns empty results).
- [ ] **Change:** Add a third `LensSource` querying Teamwork Graph as the present user and merging objects alongside REST results, falling back silently to REST with no error when Teamwork Graph is unavailable or unpermitted.
- [ ] **User-visible result:** The present user's lens includes Teamwork Graph objects beside Jira/Confluence REST objects when available, and degrades cleanly to REST when unavailable.
- [ ] **Unit verification:** Vitest tests cover object deduplication, reader preservation, and error-free REST fallback when Teamwork Graph returns empty, 403, or timeout; `npm run ci` passes.
- [ ] **Live verification:** Run the Teamwork Graph lens check in `.claude/skills/verify-breakout-bubble/SKILL.md` on the development site; pass predicate: Teamwork Graph objects join REST objects when enabled, and disabling/mocking unavailability completes the lens read via REST with zero errors.
- [ ] **Perf verification:** n/a.

## PR-20: `mcp-seat` (Track A) — External MCP seat kind and manifest support (Stretch)

- **Owner / track:** D1 (Track A) · **Feature:** `mcp-seat` · **Review-gated:** No
- **Flags:** `risk: security` · **Estimate:** 0.5 d · **Target:** 17 Dec (stretch, only if Track A is ahead on 14 Dec)

- [ ] **Depends on:** `PR-19` (or `PR-23` if `PR-19` is skipped).
- [ ] **Files:** `src/domain/types.ts`, `src/domain/phase.ts`, `src/domain/index.ts`, `src/engine/api.ts`, `src/engine/mcp.ts`, `src/engine/position.ts`, `src/engine/commands.ts`, `src/engine/core.ts`, `src/engine/engine.ts`, `src/engine/contract.ts`, `src/engine/turn-work.ts`, `src/store/sql-store.ts`, `src/testing/` (fake engine and stores), `docs/decisions/flows/collab.tla` with `collab.cfg`, `collab-unfixed.cfg` and the new `collab-mcp.cfg`, `.github/workflows/ci.yml` (a `tlc-mcp` job), `.claude/skills/verify-sealed-round-tla/SKILL.md`, `.claude/skills/verify-breakout-bubble/SKILL.md` (own section). `manifest.yml` is unchanged: a `rovo:mcp` module lists action keys as `tools`, and each action needs a function whose handler `PR-21` writes in `src/rovo/`, so `PR-21` adds the module, its actions and functions.
- [ ] **Tooling:** Use Forge MCP tools `get-api-required-scopes`, `list-forge-modules`, and `forge-app-manifest-guide` to verify `rovo:mcp` module and scope declarations in `manifest.yml`.
- [ ] **Change:** Add seat kind `mcp` so `approveBrief` skips queueing a worker position turn for that seat and exposes `getSeatVisibleView` and `submitPosition` through `EngineApi` under the identical `checkCitations()` and `VisibleView` enforcement. A seat becomes `mcp` only through `openCollab` or `acceptInvite` with `mcp: true` on a real breakout, written with the seat's lens, so no join can race the brief's approval; its position is stored by one guarded insert (`insertExternalPosition`), and the reveal waits for its log entry in place of a done turn. `collab.tla` models the seat (`McpSeats`), and CI checks it with `collab-mcp.cfg` in a job of its own.
- [ ] **User-visible result:** A collab with an `mcp` seat waits for the external client to seal that seat's position rather than overwriting it in the worker, while enforcing the same citation checks.
- [ ] **Unit verification:** Vitest tests confirm no position turn is queued for an `mcp` seat, valid external submissions seal and trigger reveal once, and out-of-lens citations are rejected; `npm run ci` passes.
- [ ] **Live verification:** Verified end-to-end with an external MCP client at Stretch Join 3 (`PR-21`).
- [ ] **Perf verification:** n/a.

## PR-21: `mcp-seat` (Track B) — `rovo:mcp` tool handlers and panel badge (Stretch)

- **Owner / track:** D2 (Track B) · **Feature:** `mcp-seat` · **Review-gated:** Yes (external MCP seat interaction)
- **Flags:** `risk: security` · **Estimate:** 1.5 d · **Target:** 17 Dec (stretch, only if D2 is a full day ahead on 14 Dec and PR-20 has landed)

- [ ] **Depends on:** `PR-18`, **Join 3 (stretch): `PR-20` (expected 17 Dec)**.
- [ ] **Risk:** An outside agent brings its own context, such as code and local files, but the paraphrase check compares claims only with lens excerpts, so private code reworded into a claim would cross unchecked; the write-up names this limit if the seat ships.
- [ ] **Files:** `src/rovo/mcp.ts`, `src/rovo/index.ts`, `src/frontend/components/panel/**`, `.claude/skills/verify-breakout-bubble/SKILL.md` (own section).
- [ ] **Tooling:** Use Forge UI Kit MCP tools (`list-ui-kit-components`, `get-ui-kit-component-reference`, `atlassian-design-tokens`) for the external-seat panel badge.
- [ ] **Change:** Implement `rovo:mcp` tool handlers reading the seat's `VisibleView` and submitting a sealed position through `EngineApi.submitPosition`, and display an external-seat status badge on the panel.
- [ ] **User-visible result:** With site MCP enabled, an outside coding agent such as Claude Code joins one seat of a breakout and submits a position checked by the same citation guard.
- [ ] **Unit verification:** Vitest tests verify MCP tool schema validation, context-user authorization, and citation-error propagation; `npm run ci` passes.
- [ ] **Live verification:** Run the external-MCP scenario in `.claude/skills/verify-breakout-bubble/SKILL.md` from Claude Code against a site with MCP enabled; pass predicate: Claude Code reads its `VisibleView`, an out-of-lens citation is rejected, and a valid position seals and triggers the reveal.
- [ ] **Perf verification:** n/a.

## PR-22: `assignable-agent` — Jira assignable agent connector (Stretch, skipped)

- **Skipped:** on 6 Dec the owner chose to build only `PR-19` and `PR-20` of Track A's stretch PRs, so no session builds `PR-22`; Track A's chain ends after `PR-20`. The section below stays as the roadmap item.
- **Owner / track:** D1 (Track A) · **Feature:** `assignable-agent` · **Review-gated:** Yes (Jira assignment trigger)
- **Flags:** `risk: security`, `risk: money` · **Estimate:** 3.0 d · **Target:** Roadmap (blocked on owner approval of external Forge Remote host; starts only if approved and Track A is ahead on 14 Dec)

- [ ] **Depends on:** `PR-20` (or `PR-13`), plus explicit owner approval of an external Forge Remote host, a $0 budget exception, and a manifest egress allowlist update.
- [ ] **Files:** `manifest.yml`, `scripts/check-manifest.ts`, `src/index.ts`, remote connector endpoint module (if approved), `.claude/skills/verify-breakout-bubble/SKILL.md` (own section).
- [ ] **Tooling:** Use Forge MCP tools `get-api-required-scopes`, `list-forge-modules`, and `forge-app-manifest-guide` to verify `rovo:agentConnector` and Forge Remote scopes and manifest entries.
- [ ] **Change:** Wire a `rovo:agentConnector` remote endpoint that opens a breakout when a seeded Jira work item is assigned to the Breakout Bubble agent and posts the closed outcome back to the work item.
- [ ] **User-visible result:** Assigning a seeded Jira work item to the Breakout Bubble agent opens a breakout and posts its final decision back as a comment/link on the work item.
- [ ] **Unit verification:** Vitest tests verify Forge Remote request-signature validation, idempotent breakout creation via `active_key`, and outcome comment formatting; `npm run ci` passes.
- [ ] **Live verification:** Run the assignment scenario in `.claude/skills/verify-breakout-bubble/SKILL.md` on the development site; pass predicate: assigning a seeded work item to the agent opens one breakout and posts the closed decision outcome back to the work item.
- [ ] **Perf verification:** n/a.

---

## Scope questions

- **Unattributed PRs:** None. Every PR after `PR-0` serves one of the 17 accepted features and names its slug.
- **External host for `assignable-agent` (`PR-22`):** Because `rovo:agentConnector` requires a Forge Remote endpoint rather than a Forge function, enabling `PR-22` conflicts with the $0 budget and the manifest egress guardrail; it stays on the roadmap unless the owner approves an external host.

## Before submission

Run after the last feature PR and before freezing the Codegeist submission build (not separate feature PRs):

- [ ] **Install link:** deploy the app to production, enable Sharing in the Developer Console, install the link on a clean demo site, and run `e2e/smoke.spec.ts` and site setup there.
- [ ] Confirm the setup report on the production install names no active check set, so judges' breakouts run on the live routes.
- [ ] Run `forge-app-review` for release readiness across manifest, permissions, storage migrations, and UI Kit screens.
- [ ] Run `forge-cost-optimizer` to verify compute, SQL, Realtime, and egress usage stay within Forge's free allowances and the $0 budget.
- [ ] **Codegeist rules (section 4) IP and trademark check:** Confirm the demo video contains no third-party trademarks or copyrighted material without permission — specifically no Any or Anytype branding and no footage or slides from the talk that inspired the entry. Credit the inspiration in the Devpost write-up text only (Breakout Bubble ports no outside code, so a credit suffices).
- [ ] **Billing watch item (by 28 Dec 2026):** Check Atlassian community thread 77402 and decide whether a payment method must be added to the $0 developer space before 1 Jan 2027 so demo installs remain active when judging begins on 5 Jan 2027.

## Feature map

| Feature slug | How a user reaches it | Scenario that proves `done_means` | Proof command |
|---|---|---|---|
| `site-setup` | Jira Apps -> Breakout Bubble Admin page -> **Set up demo** | On a fresh development site, run **Set up demo** once and verify all three scenarios' Jira work items, Confluence pages, and persona tags are created and Confluence plus model-route connectivity is reported; run a second time and verify zero changes (`PR-4`). | `npx playwright test e2e/site-setup.spec.ts` |
| `collab-panel` | Open any Jira work item -> Breakout Bubble issue panel | Open a breakout on a seeded work item and verify phases advance live via Realtime without reloading; switch between Alex and Sam on one demo account; open a real two-account breakout and verify each account sees only its own seat's actions (`PR-6`, Join 1). | `npx playwright test e2e/collab-panel.spec.ts` |
| `personal-lens` | Triggered automatically on breakout open, invite accept, and brief approval | Read lenses for Alex and Sam on a seeded site and verify exact match to their tagged objects; read lenses for two real accounts and verify each holds linked work items, pages, and comments readable by that user and omits unreadable items and restricted comments (`PR-3`, `PR-8` at Join 1); verify each seat's card comes first and its three most recent decisions follow, seeded history included, that a decision from a closed breakout appears in the next one, and that a held card or memory claim reaches the other side only as withheld (`PR-24`). | `npx playwright test e2e/personal-lens.spec.ts` |
| `brief` | Breakout Bubble panel -> `briefing` phase -> remove item -> **Approve brief** | On a newly opened breakout, inspect the proposed brief with links and withheld badges, remove one item, approve, and check both turns' **What this agent could see** lists to verify the removed item appears in neither agent's prompt (`PR-2`, `PR-8` at Join 1). | `npx playwright test e2e/brief.spec.ts` and `npx vitest run src/domain` |
| `model-adapter` | Automatic on every agent turn, on **Set up demo** connectivity ping, and **Watch a recorded run** when the quota is spent | Run a full breakout and a forced-failure fallback test: verify every turn routes through `ModelAdapter` to Cloudflare or Groq ($0), one schema-invalid reply retries once then marks failed on a second failure, and logs contain no paid API call; with the quota spent, a recorded run completes with no provider call (`PR-1`, `PR-25`, `PR-5`, `PR-23`). | `npx playwright test e2e/model-adapter.spec.ts` |
| `sealed-round` | Automatic after **Approve brief** in the issue panel | Approve the brief and verify both positions are stored with `sealed_at` before `revealed_at`, neither pre-reveal prompt contains the peer's position or peer-only objects, and a citation outside `VisibleView` is rejected (`PR-5`, `PR-8` at Join 1). | `npx playwright test e2e/sealed-round.spec.ts` and `npx vitest run src/domain` |
| `cross-review` | Automatic after reveal in the issue panel | Let both review turns finish on Scenario 1 and verify each lists cited gaps showing "caught by" attribution for its raiser and that contested points produce decisions carrying both positions; with `REPLAY_SET=held-gap`, verify a gap citing a private object is held (`PR-7`, `PR-8`, Join 1). | `npx playwright test e2e/cross-review.spec.ts` |
| `ask-agent` | Automatic during `reviewing`; owner responds via held-answer card on the panel | With `REPLAY_SET=held-answer`, run a breakout where an ask requires a seeded private object: verify shared-evidence answers attach to the decision card, private-evidence answers are held until the owner shares or declines, and asks never exceed 2 per side (`PR-10`, `PR-15`). | `npx playwright test e2e/ask-agent.spec.ts` |
| `owner-decision` | Issue panel -> `escalated` decision cards -> pick A/B/own, dismiss gap, or reassign | Route decisions to their owners, pick a position or custom text, dismiss a gap with a reason, reassign a decision, and verify a Confluence decision page carrying both positions and object links is created and linked from the Jira work item (`PR-8`, `PR-9`, Join 1). | `npx playwright test e2e/owner-decision.spec.ts` |
| `review-reopen` | Closed breakout panel -> non-deciding participant clicks **I disagree** with a reason | On a breakout closed under `REPLAY_SET=two-decisions`, log in or switch to the non-decider, click **I disagree** with a reason, verify the decision reopens to its owner and is logged, and verify re-deciding updates the existing Confluence page as a new version (`PR-13`, `PR-17`). | `npx playwright test e2e/review-reopen.spec.ts` |
| `collab-log` | Issue panel -> **Audit log** and **What each agent could see** tabs | Complete a breakout with a read, share, ask, and decide; verify all entries appear in `(at, id)` order, per-turn evidence matches post-trimming prompts, unreadable items show as `private object` to non-readers, and edit/delete attempts fail (`PR-12`, `PR-16`). | `npx playwright test e2e/collab-log.spec.ts` |
| `echo-check` | Automatic at reveal -> echo warning banner on the issue panel | With `REPLAY_SET=echo`, run a breakout where both sealed positions take the same stance with citation Jaccard >= 0.5; verify code detects echo without a model call, displays the echo warning, and runs the review round in devil's-advocate mode (`PR-11`). | `npx playwright test e2e/echo-check.spec.ts` and `npx vitest run src/domain` |
| `baseline` | Local CLI `npm run baseline` and demo panel **Measured comparison** table | Run 5 single-agent and 5 Breakout Bubble trials across each of the 3 scenarios on developer free keys, score caught gaps by planted citation IDs, write `baseline/results/*.json` as measured, and display the table on demo collabs (`PR-18`). | `npm run baseline`, then `npx playwright test e2e/baseline.spec.ts` |
| `rovo-front-door` | Rovo chat -> Breakout Bubble agent; or another Rovo agent invoking the `rovo:skill` | In Rovo chat, ask Breakout Bubble to open a breakout on a work item, check its phase, and list waiting decisions, confirming every action answers under 20 s; invoke the `rovo:skill` from another Rovo agent and receive a queued breakout back (`PR-14`). | `npx playwright test e2e/rovo-front-door.spec.ts` |
| `teamwork-graph-lens` | Automatic during present-user lens read (Stretch) | Open a real-account breakout with Teamwork Graph enabled and verify Teamwork Graph objects join REST objects in the lens; repeat with Teamwork Graph unavailable and verify error-free REST fallback (`PR-19`, merged as #50). | `npx playwright test e2e/teamwork-graph-lens.spec.ts` |
| `assignable-agent` | Jira work item -> Assignee -> Breakout Bubble agent (Stretch, skipped) | Assign a seeded Jira work item to the Breakout Bubble agent and verify one breakout opens and posts its closed decision outcome back to the work item (`PR-22`). | `npx playwright test e2e/assignable-agent.spec.ts` |
| `mcp-seat` | External MCP client (e.g., Claude Code) connected via `rovo:mcp` (Stretch) | With site MCP enabled, join one seat from Claude Code, confirm an out-of-lens citation is rejected, and submit a valid position that seals and passes the identical citation check (`PR-20`, `PR-21`). | `npx playwright test e2e/mcp-seat.spec.ts` |
