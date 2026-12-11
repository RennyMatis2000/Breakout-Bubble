# Solution design

This document shows where Breakout Bubble runs, which technology each part uses, and how the source files fit together. It uses the [C4 model](https://c4model.com): a system context, the containers, the components inside the app, and a deployment view for the physical design.

The decisions and the step-by-step flows are in [architecture.md](decisions/architecture.md). This document describes the code on `main` at `540a8fc` (11 December 2026). Every pull request of the [plan](decisions/plan.md) is built except PR-22, which the owner skipped.

In the diagrams, a solid arrow is a call that the code on `main` makes. A dotted arrow is a fallback.

## System context

C4 level 1 shows the people who use Breakout Bubble and the systems it depends on.

```mermaid
flowchart LR
  person([Person on a Jira work item<br/>for example a product manager])
  admin([Jira site admin])
  rovo[Rovo<br/>Atlassian's agent platform]
  mcp[Outside MCP client<br/>for example Claude Code]
  bb[Breakout Bubble<br/>Forge app on the Jira site]
  jira[Jira Cloud<br/>work items, comments, links]
  conf[Confluence Cloud<br/>pages and decision pages]
  models[Model providers<br/>Cloudflare Workers AI, Groq]
  person -->|opens breakouts, approves briefs, decides| bb
  person -->|asks in chat| rovo
  rovo -->|calls the app's actions| bb
  mcp -->|calls the app's MCP tools| bb
  admin -->|sets up the demo| bb
  bb -->|reads as the person or as the app, writes the demo and links| jira
  bb -->|reads pages, writes the demo and decision pages| conf
  bb -->|sends prompts| models
```

Breakout Bubble is one Forge app. Jira is required and Confluence is optional (`compatibility` in `manifest.yml`). The app sends prompts only to the two model providers that the manifest allows. The demo and the decision pages need Confluence, so a demo site installs the app on both products.

## Physical design

The C4 deployment view shows where each part runs and where the data lives. The first diagram is the app at run time. The second, under [Developer machine and CI](#developer-machine-and-ci), is how the code is checked and deployed. The tables give the technology and the versions for each tier. The versions are the ranges in `package.json` and the values in `manifest.yml` and `.github/`.

```mermaid
flowchart LR
  subgraph browser[Browser]
    panel[Jira issue panel<br/>UI Kit]
    adminpage[Jira admin page<br/>UI Kit]
    chat[Rovo chat]
  end
  mcp[Outside MCP client]
  subgraph forge[Forge platform, nodejs24.x]
    fns[Functions<br/>2 resolvers, 3 Rovo actions, 4 MCP actions]
    triggers[Triggers<br/>install, upgrade, hourly]
    queues[[Async events<br/>turns and migrations queues]]
    consumers[Queue consumers<br/>900 s timeout]
    sql[(Forge SQL<br/>MySQL engine, 15 tables)]
    realtime[Forge Realtime<br/>notices to the panel]
  end
  subgraph products[Atlassian products]
    rest[Jira and Confluence<br/>REST APIs]
  end
  subgraph providers[Model providers, egress]
    cf[Cloudflare Workers AI<br/>api.cloudflare.com]
    groq[Groq<br/>api.groq.com]
  end
  panel -->|invoke| fns
  adminpage -->|invoke| fns
  chat -->|action call| fns
  mcp -->|MCP tool call| fns
  fns -->|push| queues
  triggers -->|push| queues
  queues --> consumers
  fns --> sql
  consumers --> sql
  fns -->|asUser or asApp| rest
  consumers -->|decision page, asApp| rest
  consumers -->|fetch| cf
  consumers -.->|fallback| groq
  fns -->|notice| realtime
  consumers -->|notice| realtime
  realtime -->|subscribe| panel
```

### Browser

| Part        | Manifest module                                                       | Technology                                                                                              | On `main`                                                                               |
| ----------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Issue panel | `jira:issuePanel` `breakout-panel`, resource `src/frontend/panel.tsx` | UI Kit (`render: native`) with `@forge/react` `^12.6.0`, `react` `^18.3.1` and `@forge/bridge` `^7.4.0` | Calls the panel resolver with `invoke`, and reads again when a Realtime notice arrives. |
| Admin page  | `jira:adminPage` `breakout-admin`, resource `src/frontend/admin.tsx`  | The same as the issue panel                                                                             | Calls `getSetup` and `setUpDemo`, which seeds the three demo scenarios.                 |
| Rovo chat   | `rovo:agent` `breakout-bubble-agent`                                  | Atlassian's Rovo interface                                                                              | The agent's prompt is `src/rovo/prompts/agent.txt`. It has three actions and one skill. |

UI Kit screens render in Atlassian's own front end. The app has no Custom UI and no static web bundle.

### Atlassian cloud

All functions run in Forge's `nodejs24.x` runtime. The app uses these Forge packages: `@forge/api` `^8.5.1`, `@forge/resolver` `^2.0.2`, `@forge/events` `^3.0.11`, `@forge/sql` `^4.0.11` and `@forge/realtime` `^1.0.3`.

| Part                  | Manifest                                                                                                           | What it does                                                                                                                                                                                                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Resolver functions    | `panel-resolver-fn`, `admin-resolver-fn`                                                                           | Answer the screens. They run the engine's commands and queries, with the account from Forge's context.                                                                                                                                                                             |
| Rovo action functions | `start-breakout-fn`, `get-breakout-phase-fn`, `waiting-decisions-fn`                                               | Answer the Rovo agent at once. Each reads or queues; none waits for a model. `get-breakout-phase` is also an MCP tool.                                                                                                                                                             |
| MCP action functions  | `open-mcp-breakout-fn`, `accept-mcp-invite-fn`, `seat-visible-view-fn`, `submit-seat-position-fn`                  | Let an outside MCP client take the caller's own seat of a real breakout as an `mcp` seat, read that seat's visible view and seal its position under the same citation check.                                                                                                       |
| Async events          | queues `turns` and `migrations` (`@forge/events`)                                                                  | Carry one event for each turn and for each migration request. Every turn event has one concurrency key for the install, with limit 2, so a site runs at most two turns at once.                                                                                                    |
| Queue consumers       | `turns-consumer-fn`, `migration-consumer-fn`, each with `timeoutSeconds: 900`                                      | The turns worker runs one model turn for each event. The migration consumer applies the SQL migrations.                                                                                                                                                                            |
| Product trigger       | `migration-on-install` on `avi:forge:installed:app` and `avi:forge:upgraded:app`                                   | Pushes a migration event.                                                                                                                                                                                                                                                          |
| Scheduled triggers    | `migration-hourly` and `turns-sweep-hourly`, both `interval: hour`                                                 | The first pushes a migration event, because the upgrade event fires on major versions only. The second re-sends lost turn pushes and resumes breakouts that waited for the model quota (architecture.md, Flow 9).                                                                  |
| Forge SQL             | `sql` `main`, `engine: mysql`                                                                                      | Holds all breakout state in 13 tables: `collab`, `seat`, `evidence`, `brief_item`, `turn`, `position`, `review`, `gap`, `ask`, `hold`, `decision`, `log_entry` and `site_usage`. The demo seed registry adds `seed_object` and `seed_lock`. Only `src/store` imports `@forge/sql`. |
| Entity properties     | `jira:entityProperty` `seed-tag-issue`, `confluence:contentProperty` `seed-tag-page`                               | Index the `breakoutbubble_seed` tag on seeded work items and pages, so JQL and CQL can find them by scenario, seed key and persona.                                                                                                                                                |
| Forge Realtime        | no manifest module                                                                                                 | Only `src/notify` may import `@forge/realtime`. The notifier publishes a notice with the breakout's id, phase and version on a channel locked to that breakout; the panel subscribes and reads again.                                                                              |
| Forge KVS             | not used                                                                                                           | The app keeps no data in the key-value store or in custom entities. All state is in Forge SQL.                                                                                                                                                                                     |
| Rovo agent and skill  | `rovo:agent` `breakout-bubble-agent` (tag `bbubble`), three `action` modules, `rovo:skill` `breakout-bubble-skill` | The agent starts breakouts, reports their phase and lists the decisions waiting on the person. The skill comes from `skills/breakout-bubble/SKILL.md` and depends on the same three actions.                                                                                       |
| Rovo MCP server       | `rovo:mcp` `breakout-bubble-mcp`, four more `action` modules                                                       | Exposes five tools to an outside MCP client: `open-mcp-breakout`, `accept-mcp-invite`, `get-breakout-phase`, `get-seat-visible-view` and `submit-seat-position`.                                                                                                                   |

### Jira and Confluence REST APIs

The app calls Jira and Confluence through `requestJira` and `requestConfluence` from `@forge/api`, and the Teamwork Graph through `requestTeamworkGraph`. The reads for each seat are in `src/lens`, where `src/lens/forge.ts` picks the identity for each call. The demo setup's calls are in `src/seed`, and the decision page's in `src/confluence`.

| Lens                    | Identity                     | Calls                                                                                                                                                                                                                                                                                                                                     |
| ----------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A real account's lens   | as the user, `asUser()`      | Jira `/rest/api/3/issue/{key}`, `/issue/{key}/comment`, `/issue/{key}/remotelink`, `/issue/bulkfetch`, `/comment/list`, `/myself` and `/user`. Confluence `/wiki/rest/api/content/search` (CQL). `/myself` and `/user` run as the user for both kinds of lens.                                                                            |
| A persona's lens (demo) | as the app, then as the user | Finds the seeded, tagged work items, comments and pages as the app, with `/search/jql`, `/comment/list`, `/issue/{key}/remotelink` and a CQL search. The readers come from the seed tags. It then checks as the user which of those items the present person can read, with `/issue/bulkfetch`, `/comment/list` and a CQL `id in` search. |

A real account's lens can also ask the Teamwork Graph (PR-19, stretch). `TeamworkGraphLensSource` in `src/lens/teamwork-graph.ts` wraps the REST lens: at open and accept it runs the persisted Cypher query that `TWG_LENS_QUERY_KEY` names, with `POST /graphql/twg` as the user, and adds at most 10 Jira and Confluence objects one hop from the work item. The graph only finds ids. The app reads each object again through `/issue/bulkfetch` and a CQL search as the user, so the content and the read check stay the REST ones. A demo opens, `readForApprove` and the reader checks never ask the graph. When the variable is unset, or the query fails or takes longer than 3 seconds, the lens reads REST only.

A call as the user returns only what that person can see in Jira and Confluence. Before an item crosses to the other seat, the app checks as the user which of the other seat's items the present person can read.

The app writes to Jira and Confluence in two places, both as the app. The demo setup (`src/seed/seeder.ts`) checks as the user that the person is a Jira admin, then creates the seeded work items, comments, links, pages, agent cards and their seed tags. The decision publisher (`src/confluence/publisher.ts`) creates or updates the decision page and adds a remote link to it on the work item. The manifest declares these scopes: `read:jira-work`, `write:jira-work`, `read:jira-user`, `search:confluence`, `read:page:confluence`, `write:page:confluence`, `read:space:confluence`, `write:space:confluence`, `read:label:confluence` and `write:label:confluence`. The Teamwork Graph lens adds `read:graph:issue:jira` and `read:graph:page:confluence`. Those two need an org admin to approve the install, and adding them made the next deploy a major version.

### Model providers

| Route                        | Egress address       | Endpoint                                                                                 | Model                     | Forge variables                                 |
| ---------------------------- | -------------------- | ---------------------------------------------------------------------------------------- | ------------------------- | ----------------------------------------------- |
| Cloudflare Workers AI, first | `api.cloudflare.com` | `/client/v4/accounts/{CLOUDFLARE_ACCOUNT_ID}/ai/v1/chat/completions` (OpenAI-compatible) | `@cf/openai/gpt-oss-120b` | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` |
| Groq, fallback               | `api.groq.com`       | `/openai/v1/chat/completions`                                                            | `openai/gpt-oss-120b`     | `GROQ_API_KEY`, optional                        |
| Replay                       | none                 | Runs inside the function                                                                 | Recorded replies          | `REPLAY_SET`, development site only             |

Both addresses are in `permissions.external.fetch.backend`, each with `inScopeEUD: true`. Only `src/model` calls them, with Forge's `fetch` from `@forge/api`. The replay route needs no egress. It answers a replayed breakout from its recorded run in `src/seed/recorded-runs.json`, which holds one run for each of the three scenarios. When `REPLAY_SET` names a check set in `src/model/check-sets/`, that check set answers every turn; this is for live checks on the development site only. `BREAKOUT_STARTS_PER_DAY` sets how many breakouts a site can start each UTC day. `TWG_LENS_QUERY_KEY` names the persisted Cypher query of the Teamwork Graph lens.

### Developer machine and CI

```mermaid
flowchart TB
  subgraph dev[Developer machine]
    work[Code, tests and checks<br/>Node 24, npm run ci]
    hook[git pre-commit hook<br/>gitleaks 8.30.1]
    forgecli[Forge CLI<br/>deploy, install, variables]
    e2e[Playwright on Chrome<br/>e2e specs]
    harness[Baseline harness<br/>npm run baseline]
  end
  subgraph github[GitHub]
    bot[Dependabot<br/>npm and actions, weekly]
    repo[(Repository)]
    ci[GitHub Actions, ci workflow<br/>jobs npm run ci, tlc and tlc-mcp]
  end
  site[Development site<br/>the app on Jira and Confluence]
  work --> hook
  hook -->|git push| repo
  bot -->|pull requests| repo
  repo -->|pull request or push to main| ci
  forgecli -->|forge deploy| site
  e2e -->|drives the panel| site
```

| Tool                  | Version                                        | Where                    | What it does                                                                                |
| --------------------- | ---------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------- |
| Node and npm          | `>=24.22.1` (`engines`); CI uses 24.22.3       | Developer machine and CI | Runs the checks, the tests, the scripts and the CLIs.                                       |
| TypeScript            | `~6.0.3`                                       | Both                     | `npm run typecheck`.                                                                        |
| ESLint                | `^10.16.0`, with `typescript-eslint` `^8.74.0` | Both                     | `npm run lint`, with no warnings allowed.                                                   |
| Prettier              | `^3.10.1`                                      | Both                     | `npm run format:check`.                                                                     |
| dependency-cruiser    | `^18.9.0`                                      | Both                     | `npm run depcruise`, the import rules in the Components section.                            |
| Vitest                | `^5.1.2`, with `fast-check` `^4.11.0`          | Both                     | `npm run test`, unit and property tests.                                                    |
| Playwright            | `^1.65.1`, Chrome channel                      | Developer machine        | `npm run e2e`, one spec for each feature, against the deployed app on the development site. |
| gitleaks              | 8.30.1                                         | Pre-commit hook and CI   | Scans for secrets.                                                                          |
| zizmor                | 1.33.1, through `uvx`                          | Both                     | `npm run audit:actions`, audits the workflow files.                                         |
| TLC (`tla2tools.jar`) | 1.7.4, on Java 21                              | CI job `tlc`             | Model-checks the breakout flow in `docs/decisions/flows/collab.tla`.                        |
| Forge CLI             | `@forge/cli@latest`, installed globally        | Developer machine        | `forge deploy`, `forge install` and `forge variables set`.                                  |

The GitHub Actions workflow `ci` runs on every pull request and on every push to `main`. It has `contents: read` permission only, and every action is pinned to a commit SHA.

- Job `npm run ci` runs on `ubuntu-latest` with a 20-minute limit. It uses `actions/checkout` v7.0.1, `actions/setup-node` v7.2.0 and `astral-sh/setup-uv` v10.4.2. It installs gitleaks 8.30.1 after a SHA-256 check, then runs `npm ci` and `npm run ci`.
- `npm run ci` runs these steps in order and stops at the first failure: `typecheck`, `lint`, `format:check`, `depcruise`, `check:comments`, `check:docs`, `check:manifest`, `check:supply-chain`, `test`, `secrets` and `audit:actions`.
- Job `tlc` has a 60-minute limit. It runs TLC only when `collab.tla`, its configuration files or the workflow change. TLC must pass with `collab.cfg`, and it must still find the known bugs with `collab-unfixed.cfg`.
- Job `tlc-mcp` has a 120-minute limit and the same trigger. TLC must pass with `collab-mcp.cfg`, which models a seat whose position an outside MCP client seals.

Dependabot checks npm and GitHub Actions each week, with a 7-day cooldown. It ignores major versions of npm packages.

### Baseline harness

`npm run baseline` runs `baseline/cli.ts` with Node on the developer machine, outside Forge. It compares Breakout Bubble with one agent that has the context of both people (architecture.md, Flow 11), on the live model routes, with the keys from a local env file. It saves each run under `baseline/results/`. With `--write-summary` it also writes `src/seed/measured-comparison.json`, which the issue panel shows, and the recorded runs in `src/seed/recorded-runs.json`. The import rule lets the harness import `domain`, `engine`, `turns`, `model`, `seed` and `testing`.

## Containers

C4 level 2 shows the parts of Breakout Bubble that run or store data on their own, and how they talk to each other.

```mermaid
flowchart LR
  person([Person on a work item])
  admin([Site admin])
  subgraph bb[Breakout Bubble, one Forge app]
    panel[Issue panel<br/>UI Kit screen]
    adminui[Admin page<br/>UI Kit screen]
    agent[Rovo agent and skill]
    mcpserver[Rovo MCP server]
    fns[Resolver, Rovo action<br/>and MCP action functions]
    sweep[Hourly sweep<br/>scheduled function]
    worker[Turns worker<br/>queue consumer]
    migrate[Migration runner<br/>trigger and consumer]
    db[(Forge SQL)]
    rt[Realtime channel<br/>notices to the panel]
  end
  products[Jira and Confluence]
  models[Cloudflare Workers AI<br/>Groq fallback]
  client([Outside MCP client])
  person --> panel
  person --> agent
  client --> mcpserver
  mcpserver -->|tool call| fns
  admin --> adminui
  panel -->|invoke| fns
  adminui -->|invoke| fns
  agent -->|action call| fns
  fns -->|lens reads| products
  fns -->|commands| db
  fns -->|push turn| worker
  sweep -->|push lost turn| worker
  worker -->|results| db
  worker -->|prompt| models
  migrate -->|schema| db
  worker -->|decision page| products
  fns -->|notice| rt
  worker -->|notice| rt
  rt -->|subscribe| panel
```

| Container             | Technology                                                  | What it does                                                                                                                                           | On `main`                                     |
| --------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| Issue panel           | UI Kit, `@forge/react`, React 18                            | Shows one viewer the breakouts on the work item, from the `PanelView` view model.                                                                      | Built. Live through Realtime.                 |
| Admin page            | UI Kit                                                      | Shows the setup report and the model routes, and starts the demo setup.                                                                                | Built, with the demo setup.                   |
| Rovo agent and skill  | Rovo agent, actions and skill                               | Starts a breakout from chat, reports its phase and lists the decisions waiting on the person.                                                          | Built (PR-14).                                |
| Resolver functions    | Forge functions, `@forge/resolver`, Node 24                 | Run the engine's commands and queries for the screens, with the account from Forge's context, never from the payload.                                  | Built on the real engine.                     |
| Rovo action functions | Forge functions, Node 24                                    | Run the same engine commands and queries for the agent, and answer at once.                                                                            | Built on the real engine.                     |
| Rovo MCP server       | `rovo:mcp` module and four MCP action functions             | Lets an outside MCP client hold one seat of a real breakout and seal its position.                                                                     | Built (PR-20, PR-21).                         |
| Turns worker          | Forge queue consumer, `@forge/events`                       | Claims one turn, builds its prompt from a `VisibleView` only, calls the model, and hands the result to the engine.                                     | Built, with the decision page write.          |
| Hourly sweep          | Forge scheduled trigger                                     | Runs `ensureFollowUps` on every breakout whose stored state plans a step.                                                                              | Built.                                        |
| Migration runner      | Forge product trigger, scheduled trigger and queue consumer | Applies the SQL migrations on install, on a major upgrade and every hour. A run with nothing pending changes nothing.                                  | Built.                                        |
| Forge SQL             | Forge SQL, MySQL engine                                     | Holds every breakout, turn, position, review, gap, ask, hold, decision and log entry, and the daily start count for each site.                         | Built, 13 tables and 2 for the seed registry. |
| Realtime channel      | Forge Realtime                                              | Tells an open panel that its breakout changed. The notice holds only the breakout's id, phase and version; the panel reads again through its resolver. | Built (PR-6).                                 |

## Components

C4 level 3 shows the modules inside the app's back end. Each module is a folder under `src/` with one entry file, `index.ts`. Other modules import a module only through that file. `src/engine/ports.ts` is the one other entry, for wiring.

In this diagram, a solid arrow is an import that `.dependency-cruiser.cjs` allows. A dotted arrow is a call at run time through a port, which `src/index.ts` wires. Every module may import `src/domain` and `src/log`, so the diagram leaves out those arrows. It also leaves out `src/index.ts`, which imports every module except `src/testing`.

```mermaid
flowchart TB
  frontend[src/frontend<br/>UI Kit screens, in the browser]
  resolvers[src/resolvers<br/>panel and admin resolvers]
  rovo[src/rovo<br/>Rovo actions and MCP tools]
  testing[src/testing<br/>fakes, tests only]
  lens[src/lens<br/>Jira and Confluence reads]
  seed[src/seed<br/>scenarios, seeder, recorded runs]
  engine[src/engine<br/>commands, queries, turn work]
  turns[src/turns<br/>turns worker, queue adapter]
  store[src/store<br/>Forge SQL]
  notify[src/notify<br/>Realtime notices]
  model[src/model<br/>model routes]
  confluence[src/confluence<br/>decision page]
  subgraph shared[Imported by every module]
    domain[src/domain<br/>types and pure rules]
    log[src/log<br/>logger]
  end
  frontend -.->|invoke| resolvers
  resolvers --> lens
  resolvers --> seed
  resolvers --> engine
  resolvers --> model
  resolvers --> notify
  rovo --> lens
  rovo --> engine
  testing --> engine
  turns --> engine
  engine -.->|store port| store
  engine -.->|notifier port| notify
  engine -.->|queue port| turns
  turns -.->|model port| model
  turns -.->|publisher port| confluence
```

`src/index.ts` builds these ports. The engine uses the store, the queue, the notifier and the clock. The turns worker gets the model routes and the publisher.

| Port        | Built in `src/index.ts` from                               | Module                                                 |
| ----------- | ---------------------------------------------------------- | ------------------------------------------------------ |
| `store`     | `createForgeStore()`                                       | `src/store`                                            |
| `queue`     | `createForgeTurnQueue(new Queue({ key: turnsQueue }))`     | `src/turns`                                            |
| `notifier`  | `createNotifier()`                                         | `src/notify`                                           |
| `clock`     | `{ now: () => new Date() }`                                | `src/index.ts`                                         |
| `model`     | `createModelRoutes({ io: forgeIo, logger, recordedRuns })` | `src/model`, with the recorded replies from `src/seed` |
| `publisher` | `createDecisionPublisher()`                                | `src/confluence`                                       |

The engine gets the seeded history of each persona from `src/seed` too. The tests swap every port for a fake from `src/testing`.

### Modules

| Module           | Entry file                                     | What it owns                                                                                                                                                                                                                    | May import                                                             | Owner   | On `main`                                           |
| ---------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------- | --------------------------------------------------- |
| `src/domain`     | `src/domain/index.ts`                          | All types and the `PanelView` view models. The pure rules: `visibleSet()`, the phase table and `plan(state)`, sharing and holds, the echo check, citations, owner routing, the prompt budget, and the parsers and JSON schemas. | nothing                                                                | Track A | Built.                                              |
| `src/engine`     | `src/engine/index.ts`, wiring in `ports.ts`    | The commands, the read queries, the port interfaces, `ensureFollowUps`, the turn work and the sweep, and the daily start budget for each site.                                                                                  | `domain`, `log`                                                        | Track A | Built.                                              |
| `src/turns`      | `src/turns/index.ts`                           | The turns worker: claims a turn, runs it by kind (position, review, answer, publish) and builds the prompt from a `VisibleView` only. Also the Forge queue adapter and consumer.                                                | `domain`, `engine`, `log`                                              | Track A | Built.                                              |
| `src/store`      | `src/store/index.ts`                           | `SqlCollabStore` on Forge SQL, the 13 tables and their migrations, the seed registry and its 2 tables, and the migration queue.                                                                                                 | `domain`, `log`                                                        | Track A | Built.                                              |
| `src/lens`       | `src/lens/index.ts`                            | The lens reads: `readForOpen`, `readForAccept` and `readForApprove`. A real account's lens reads as the user, with Teamwork Graph objects when the owner has set the lens up; a persona's lens reads seeded objects as the app. | `domain`, `log`                                                        | Track A | Built (PR-3, PR-24, PR-19).                         |
| `src/model`      | `src/model/index.ts`                           | The model routes (Cloudflare, Groq, replay), the check sets, the ping for the setup report, and quota and rate-limit handling. The only module that calls a model provider.                                                     | `domain`, `log`                                                        | Track A | Built (PR-1, PR-25, PR-23).                         |
| `src/log`        | `src/log/index.ts`                             | The app logger. It drops evidence text and prompts, and it is the only user of `console`.                                                                                                                                       | nothing                                                                | Track A | Built.                                              |
| `src/testing`    | `src/testing/index.ts`                         | The fakes: `FakeEngine`, `InMemoryStore`, `FaultyStore`, `InlineQueue`, `ScriptedModel`, fixture lenses and a fixed clock.                                                                                                      | `domain`, `engine`                                                     | Track A | Built. Tests only; `src/index.ts` never imports it. |
| `src/resolvers`  | `src/resolvers/index.ts`                       | The panel and admin resolvers. They take the account and the work item from Forge's context.                                                                                                                                    | `domain`, `engine`, `lens`, `model`, `notify`, `seed`, `log`           | Track B | Built.                                              |
| `src/rovo`       | `src/rovo/index.ts`                            | The three Rovo actions, the four MCP actions and the agent's prompt, `prompts/agent.txt`.                                                                                                                                       | `domain`, `engine`, `lens`, `log`                                      | Track B | Built.                                              |
| `src/frontend`   | `panel.tsx` and `admin.tsx`, from the manifest | The UI Kit screens and the panel icon. They reach the back end only through the resolvers.                                                                                                                                      | `react`, `@forge/react`, `@forge/bridge`, and types only from `domain` | Track B | Built.                                              |
| `src/notify`     | `src/notify/index.ts`                          | The Realtime notifier and the subscribe token. The only importer of `@forge/realtime`.                                                                                                                                          | `domain`, `log`                                                        | Track B | Built.                                              |
| `src/confluence` | `src/confluence/index.ts`                      | The decision publisher, which writes the decision page and links it from the work item.                                                                                                                                         | `domain`, `log`                                                        | Track B | Built.                                              |
| `src/seed`       | `src/seed/index.ts`                            | The three demo scenarios, the seeder, the recorded replies, the measured comparison and the setup report.                                                                                                                       | `domain`, `log`                                                        | Track B | Built.                                              |

Track A and Track B are the two build tracks in `AGENTS.md`. Track A also owns `src/index.ts`, `manifest.yml`, `package.json`, `package-lock.json`, `tsconfig.json`, `scripts/`, `.github/` and `.dependency-cruiser.cjs`. Track B also owns `skills/breakout-bubble/` and `baseline/`.

`.dependency-cruiser.cjs` also checks these rules in `npm run ci`:

- A module reaches another module only through its `index.ts`. Only `src/engine`, `src/testing`, `src/index.ts` and `baseline/` may import `src/engine/ports.ts`.
- Only `src/store` imports `@forge/sql`, and only `src/notify` imports `@forge/realtime`.
- The prompt builder in `src/turns/prompt.ts` imports only from `src/domain`.
- No module imports `src/index.ts`, and `src/index.ts` never imports `src/testing`.
- App code uses no development dependency, and there are no circular imports.

### From the manifest to the code

Every Forge function in `manifest.yml` calls one export of `src/index.ts`.

| Manifest module                                                         | Function key              | Export of `src/index.ts` | Built from                                         | Module          |
| ----------------------------------------------------------------------- | ------------------------- | ------------------------ | -------------------------------------------------- | --------------- |
| `jira:issuePanel` `breakout-panel`                                      | `panel-resolver-fn`       | `panelResolver`          | `createPanelResolver(engine)`                      | `src/resolvers` |
| `jira:adminPage` `breakout-admin`                                       | `admin-resolver-fn`       | `adminResolver`          | `createAdminResolver(model, { registry })`         | `src/resolvers` |
| `action` `start-breakout`                                               | `start-breakout-fn`       | `startBreakout`          | `createRovoActions(engine).startBreakout`          | `src/rovo`      |
| `action` `get-breakout-phase`                                           | `get-breakout-phase-fn`   | `getBreakoutPhase`       | `createRovoActions(engine).getBreakoutPhase`       | `src/rovo`      |
| `action` `list-waiting-decisions`                                       | `waiting-decisions-fn`    | `listWaitingDecisions`   | `createRovoActions(engine).listWaitingDecisions`   | `src/rovo`      |
| `action` `open-mcp-breakout`                                            | `open-mcp-breakout-fn`    | `openMcpBreakout`        | `createMcpActions(engine).openMcpBreakout`         | `src/rovo`      |
| `action` `accept-mcp-invite`                                            | `accept-mcp-invite-fn`    | `acceptMcpInvite`        | `createMcpActions(engine).acceptMcpInvite`         | `src/rovo`      |
| `action` `get-seat-visible-view`                                        | `seat-visible-view-fn`    | `getSeatVisibleView`     | `createMcpActions(engine).getSeatVisibleView`      | `src/rovo`      |
| `action` `submit-seat-position`                                         | `submit-seat-position-fn` | `submitSeatPosition`     | `createMcpActions(engine).submitSeatPosition`      | `src/rovo`      |
| `consumer` `turns-consumer`, queue `turns`                              | `turns-consumer-fn`       | `turnsConsumer`          | `createForgeTurnsConsumer(createTurnsWorker(...))` | `src/turns`     |
| `consumer` `migration-consumer`, queue `migrations`                     | `migration-consumer-fn`   | `migrationConsumer`      | `runMigrations()`                                  | `src/store`     |
| `trigger` `migration-on-install`, `scheduledTrigger` `migration-hourly` | `enqueue-migration-fn`    | `enqueueMigration`       | `requestMigration('lifecycle' or 'hourly')`        | `src/store`     |
| `scheduledTrigger` `turns-sweep-hourly`                                 | `sweep-turns-fn`          | `sweepTurns`             | `createTurnWork(ports, options).sweep()`           | `src/engine`    |

The manifest's `resources` point at files directly: `panel` at `src/frontend/panel.tsx`, `admin` at `src/frontend/admin.tsx`, `icons` at `src/frontend/icons` and `agent-prompt` at `src/rovo/prompts`. The `rovo:skill` reads `skills/breakout-bubble/`. The `rovo:mcp` module lists five of the actions as its tools.

## File map

| Folder or file            | Key files                                                                                                                                                                                              | Role                                                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/index.ts`            |                                                                                                                                                                                                        | The composition root. Builds the ports, the engine, the turn work, the Rovo actions and the MCP actions, and exports the 13 Forge handlers.         |
| `src/domain/`             | `types.ts`, `phase.ts`, `visible.ts`, `sharing.ts`, `brief.ts`, `echo.ts`, `citations.ts`, `routing.ts`, `budget.ts`, `prompt.ts`, `schemas.ts`, `panel.ts`, `scenario.ts`, `seed-tag.ts`, `replay.ts` | Types and pure rules, with no imports.                                                                                                              |
| `src/engine/`             | `ports.ts`, `api.ts`, `commands.ts`, `core.ts`, `views.ts`, `turn-work.ts`, `decision.ts`, `ask.ts`, `seats.ts`, `contract.ts`, `memory.ts`, `reopen.ts`, `replay.ts`, `mcp.ts`, `log.ts`              | The engine, the only writer of breakout state.                                                                                                      |
| `src/turns/`              | `worker.ts`, `forge.ts`, `prompt.ts`, `publish.ts`                                                                                                                                                     | The turns worker, the queue adapter and the prompt builder.                                                                                         |
| `src/store/`              | `sql-store.ts`, `schema.ts`, `seed-registry.ts`, `forge.ts`                                                                                                                                            | The Forge SQL store and the migrations.                                                                                                             |
| `src/lens/`               | `reads.ts`, `account.ts`, `persona.ts`, `jira.ts`, `confluence.ts`, `forge.ts`, `rest.ts`, `tags.ts`, `teamwork-graph.ts`                                                                              | The reads of Jira and Confluence for each seat.                                                                                                     |
| `src/model/`              | `routes.ts`, `providers.ts`, `forge.ts`, `check-sets/`, `live-check.ts`, `routes.live.ts`                                                                                                              | The model routes. `npm run test:live` runs `routes.live.ts` against the real providers.                                                             |
| `src/log/`                | `logger.ts`                                                                                                                                                                                            | The logger.                                                                                                                                         |
| `src/testing/`            | `fake-engine.ts`, `memory-store.ts`, `faulty-store.ts`, `inline-queue.ts`, `fakes.ts`, `prompts.ts`, `scenario-lenses.ts`                                                                              | The fakes for the tests.                                                                                                                            |
| `src/resolvers/`          | `index.ts`, `panel.ts`, `setup.ts`, `decision.ts`, `ask.ts`, `log.ts`, `reopen.ts`, `baseline.ts`                                                                                                      | The panel and admin resolvers.                                                                                                                      |
| `src/rovo/`               | `index.ts`, `mcp.ts`, `context.ts`, `prompts/agent.txt`                                                                                                                                                | The Rovo actions, the MCP actions and the agent's prompt.                                                                                           |
| `src/frontend/`           | `panel.tsx`, `admin.tsx`, `components/`, `icons/panel.svg`                                                                                                                                             | The UI Kit screens. `components/` holds the panel's sections (brief, decisions, asks, reopen, audit log, measured comparison) and the setup report. |
| `src/notify/`             | `index.ts`                                                                                                                                                                                             | The Realtime notifier and the subscribe token.                                                                                                      |
| `src/confluence/`         | `publisher.ts`, `render.ts`, `update.ts`, `http.ts`                                                                                                                                                    | The decision publisher: renders the page, creates or updates it, and links it from the work item.                                                   |
| `src/seed/`               | `scenarios.ts`, `seeder.ts`, `rest.ts`, `replay.ts`, `recorded-runs.json`, `measured-comparison.json`                                                                                                  | The demo scenarios, the seeder, the recorded runs and the measured comparison.                                                                      |
| `skills/breakout-bubble/` | `SKILL.md`                                                                                                                                                                                             | The `rovo:skill`. Forge needs this layout.                                                                                                          |
| `baseline/`               | `cli.ts`, `runner.ts`, `score.ts`, `http.ts`, `results/`                                                                                                                                               | The comparison harness and its saved runs.                                                                                                          |
| `e2e/`                    | one `<feature>.spec.ts` for each feature in the feature map, `smoke.spec.ts`, `site.ts`, `forge-errors.ts`                                                                                             | The Playwright specs and their helpers.                                                                                                             |
| `scripts/`                | `check-docs.ts`, `check-comments.ts`, `check-manifest.ts`, `check-supply-chain.ts`, `check-secret-paths.ts`, `resolve-ts.ts`                                                                           | The repository's own checks in `npm run ci`, and the loader that lets Node run the TypeScript scripts.                                              |
| `docs/decisions/`         | `architecture.md`, `plan.md`, `guardrails.md`, `0001` to `0013`, `flows/collab.tla` and its configurations                                                                                             | The decisions, the plan, the guardrails and the TLC model of the breakout flow.                                                                     |
| `docs/`                   | `feature-map.md`, `solution-design.md`, `images/`                                                                                                                                                      | The feature map, this document and the README images.                                                                                               |
| `.github/`                | `workflows/ci.yml`, `dependabot.yml`                                                                                                                                                                   | CI and dependency updates.                                                                                                                          |
| `.githooks/`              | `pre-commit`                                                                                                                                                                                           | Runs gitleaks on the staged files before each commit.                                                                                               |
| `.claude/skills/`         | `verify-breakout-bubble/SKILL.md`, `verify-sealed-round-tla/SKILL.md`                                                                                                                                  | How the coding agents verify a feature on the development site and check the TLC model.                                                             |
| Root                      | `manifest.yml`, `package.json`, `tsconfig.json`, `eslint.config.mjs`, `vitest.config.mts`, `playwright.config.ts`, `.dependency-cruiser.cjs`, `.gitleaks.toml`, `.prettierrc.json`                     | The Forge manifest and the build, test and check configuration.                                                                                     |
