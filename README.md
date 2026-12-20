<p align="center">
  <img src="docs/images/breakout-bubble-logo.png" alt="Breakout Bubble logo" width="560">
</p>

# Breakout Bubble

Breakout Bubble is an Atlassian Forge app for Jira, with Confluence optional. It helps the AI agents of two people answer a cross-team question on a Jira work item. Each agent works for one person and sees only what that person can see. The agents make their views separately and then check each other. Each judgement call goes to the person who owns it.

Breakout Bubble is a Codegeist 2026 entry in the Apps for Software Teams category.

The first sections explain the problem, the use case and the value for business readers. The Architecture section explains the design for technical readers.

## The business problem

### Who has the problem

Software teams have this problem when work crosses from one owner to another. Some examples:

- A product manager needs a change that the back-end lead owns.
- Two leads must make a go or no-go decision for a release with a known bug.
- A team wants to retire version 1 of an API, and other teams use it.

### What goes wrong

- Work stops at the handover. One person needs knowledge that another person has. The usual fix is a meeting. People book it, wait, brief each other and then do it again.
- Shared AI context makes the same mistakes faster. Many companies connect all their AI agents to one shared company brain. Agents with the same context follow the same patterns and miss the same risks. We call this groupthink at machine speed.
- Decisions have no clear owner and no record. A group discussion often ends without one person who decides. Later, a different team asks the same question again.

### What it costs

- People lose time to meetings, waits and repeated briefs. During this time, the work item stays blocked.
- Nobody sees some gaps early. These gaps come back later as rework, a late release or a defect in production.
- The wrong person makes the decision, or nobody makes it.
- An assistant that reads the data of all people can show private data to the wrong person.

## How Breakout Bubble solves it

Breakout Bubble keeps the shared company knowledge in Jira and Confluence. It adds a separate point of view for each person, which a shared brain does not have.

A breakout is a sealed discussion between two agents about one Jira work item. Each agent works for one person and starts from the context of that person:

- the Jira work items, Confluence pages and comments that the person can read;
- an agent card, a Confluence page where the person writes their role, priorities and constraints;
- the decisions that the person owned in earlier breakouts.

The protocol has these safeguards:

| Safeguard          | What it does                                                                                                                             | What it prevents                            |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Separate context   | Each agent reads only the context of its person and the approved brief.                                                                  | The same context and the same blind spots   |
| Sealed first round | Each agent writes its position before it sees the other position.                                                                        | An anchor on the first answer               |
| Cross-review       | Each agent must find gaps in the other position. Each gap cites evidence.                                                                | The blind spots of the author               |
| Echo check         | Code flags two positions with the same stance and mostly the same evidence. Then each agent must attack that stance with other evidence. | Silent agreement                            |
| Sharing rules      | An item crosses to the other side only if both people can read it, or if its owner shares it.                                            | A leak of private data                      |
| Owner routing      | Each judgement call goes to the person who owns that area.                                                                               | The wrong person decides, or nobody decides |
| Decision record    | The decision goes to a Confluence page that links to the work item. The page keeps both positions.                                       | Lost decisions and false consensus          |
| Audit log          | The app records each read, share, question and decision. Nobody can change or delete an entry.                                           | Agent actions that nobody can check         |

## The use case, step by step

This example is the main demo scenario: settings sync for a sidebar. Alex is the product manager. Sam is the back-end lead.

![Alex's context goes only to Alex's agent, and Sam's context goes only to Sam's agent. The two agents work in the breakout bubble in four steps: agree the brief, write sealed positions, show both positions at once with an echo check, and review each other. Each decision goes to its owner, and the app records it on a Confluence decision page.](docs/images/how-a-breakout-works.svg)

The steps are:

1. Alex opens a breakout with Sam on the Jira work item. Alex can also ask the Breakout Bubble agent in Rovo chat.
2. In a breakout between two real accounts, Sam must accept the invitation first. The app reads the data of each person only while that person is present.
3. The app proposes a brief: the work item and up to eight linked items. Alex removes the items that the agents must not get, then approves the brief.
4. Each agent writes a sealed position from the context of its person and the brief. Neither agent sees the other position.
5. The app shows both positions at the same time. Then each agent lists the gaps in the other position, with evidence.
6. Each agent can ask the other agent up to two questions. If an answer needs private data, its owner decides to share it or not.
7. The app records the gaps that need no judgement as agreed. Each judgement call becomes a decision that holds both positions.
8. The app sends each decision to its owner. Product decisions go to Alex, and back-end decisions go to Sam.
9. The owner selects position A or position B, or writes a new answer. The app writes a Confluence decision page and links it to the work item.
10. Later, the other person can select "I disagree" and give a reason. The decision then goes back to its owner.

This diagram shows the same breakout as messages between the people, the app and the two agents.

```mermaid
sequenceDiagram
  actor Alex as Alex, product manager
  participant App as Breakout Bubble
  participant AgentA as Alex's agent
  participant AgentS as Sam's agent
  actor Sam as Sam, back-end lead
  Alex->>App: Opens a breakout with Sam on the work item
  App->>Sam: Sends the invitation
  Sam->>App: Accepts
  App->>Alex: Proposes the brief
  Alex->>App: Removes items and approves the brief
  par Sealed round
    App->>AgentA: Brief and Alex's context
    AgentA-->>App: Sealed position
  and
    App->>AgentS: Brief and Sam's context
    AgentS-->>App: Sealed position
  end
  Note over App: Shows both positions at the same time and runs the echo check
  App->>AgentA: Sam's position
  AgentA-->>App: Gaps, with evidence
  App->>AgentS: Alex's position
  AgentS-->>App: Gaps, with evidence
  Note over AgentA,AgentS: Each agent can ask up to two questions
  App->>Alex: Product decisions
  App->>Sam: Back-end decisions
  Alex->>App: Selects position A or B, or writes a new answer
  Sam->>App: Decides the back-end calls
  Note over Alex,Sam: The app writes the Confluence decision page and links it to the work item
```

The [architecture document](docs/decisions/architecture.md#system-overview) shows how the system does each step.

## The value

- The agents brief, ask and check. People go to fewer meetings and spend their time on the decisions.
- Two independent views meet only when both are complete. The agent that did not write a position finds its gaps.
- Cross-review and the echo check find gaps before the work continues.
- Each decision has one owner and a Confluence record that links to the work item.
- Within Jira and Confluence, no private item crosses without the consent of its owner. An item crosses only if both people can read it, or if its owner shares it. The log shows what each agent could see. This check covers the objects that the app reads into a seat's lens. An outside MCP client in a seat can also bring its own context, such as local code and files, and the app compares claims only with lens excerpts, so a private detail from those files that is reworded into a claim crosses unchecked.
- The agents use free open-weight models, so there is no AI bill. The app is designed to stay inside the free Forge allowances.

### Measured comparison

A test harness compares Breakout Bubble with one agent that has the context of both people. It counts the planted gaps that each finds. These are the results of 30 runs on 7 December 2026, 5 for each arm of each scenario, with `gpt-oss-120b`:

| Scenario         | Planted gaps | Gaps caught, Breakout Bubble | Gaps caught, single agent | Tokens per run, Breakout Bubble | Tokens per run, single agent | Route      |
| ---------------- | ------------ | ---------------------------- | ------------------------- | ------------------------------- | ---------------------------- | ---------- |
| Settings sync    | 5            | 4.4                          | 5                         | 6,969                           | 1,483                        | Cloudflare |
| Retiring API v1  | 4            | 4                            | 4                         | 6,448                           | 1,663                        | Cloudflare |
| Release go/no-go | 4            | 4                            | 4                         | 7,248                           | 1,666                        | Groq       |

The single agent found as many gaps or more, with about a quarter of the tokens. Breakout Bubble does not win on recall or cost. It gives what one agent with everyone's context cannot: a separate lens for each person, private items that stay withheld until their owner shares them, each judgement call routed to its owner, and an audit log of what each agent read, shared and decided. The issue panel shows the same table, from `src/seed/measured-comparison.json`.

## What the app is

Breakout Bubble is one Forge app in TypeScript. One install gives these parts:

| Part             | What people do there                                                                                                                             |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Jira issue panel | Start a breakout, follow it live, approve the brief and make decisions.                                                                          |
| Admin page       | Set up the three demo scenarios with one button and check the connections.                                                                       |
| Rovo agent       | Start a breakout, get its phase and list the decisions that wait for you. The manifest also declares a `rovo:skill` with the same three actions. |
| MCP tools        | An outside agent, such as Claude Code, takes one seat of a real breakout and seals its position through the `rovo:mcp` module.                   |
| Confluence       | Read one decision page for each breakout. The work item links to it.                                                                             |

The demo has three scenarios with the same two personas:

- settings sync for a sidebar, the main scenario;
- the retirement of version 1 of an API;
- a go or no-go decision for a release with a known bug.

In the demo, one account can act as Alex and as Sam.

This diagram shows who uses the app and which systems it connects to.

```mermaid
flowchart LR
  person([Person on a Jira work item])
  admin([Jira site admin])
  rovo[Rovo<br/>Atlassian's agent platform]
  bb[Breakout Bubble<br/>Forge app on the Jira site]
  jira[Jira<br/>work items, comments, links]
  conf[Confluence<br/>pages and decision pages]
  models[Free AI models<br/>Cloudflare Workers AI, Groq]
  person -->|opens breakouts, approves briefs, decides| bb
  person -->|asks in chat| rovo
  rovo -->|calls the app's actions| bb
  admin -->|sets up the demo| bb
  bb -->|reads as the person| jira
  bb -->|reads pages, writes the decision page| conf
  bb -->|sends prompts| models
```

## Architecture

Breakout Bubble runs on the Atlassian Forge platform, in the `nodejs24.x` runtime. The [architecture document](docs/decisions/architecture.md) gives the decisions, the data model, the breakout lifecycle and each flow. The [solution design](docs/solution-design.md) gives the full C4 model, with each version.

### Application architecture

```mermaid
flowchart LR
  subgraph site[Atlassian site]
    person[Person on a<br/>Jira work item]
    rovo[Rovo chat<br/>agent and skill]
    admin[Admin page<br/>set up the demo]
    jc[(Jira and Confluence<br/>work items, pages, agent cards)]
  end
  subgraph app[Breakout Bubble on Forge]
    doors[Resolvers, Rovo actions<br/>and MCP tools]
    engine[Engine<br/>domain rules, sharing checks]
    sql[(Forge SQL<br/>breakouts, turns, log)]
    queue[[Queue<br/>one event per turn]]
    worker[Turns worker<br/>hands results to the engine]
  end
  subgraph ai[Free models]
    cf[Cloudflare Workers AI<br/>gpt-oss-120b]
    groq[Groq<br/>fallback]
  end
  page[Confluence<br/>decision page]

  person --> doors
  rovo --> doors
  admin --> doors
  jc -->|lens, read as<br/>each person| doors
  doors --> engine --> sql -->|push| queue --> worker
  worker -->|positions, reviews,<br/>answers| cf
  cf -.->|quota or error| groq
  worker -->|publish turn| page
```

- The issue panel and the admin page call resolvers. Rovo chat calls Rovo actions, and an outside MCP client calls the app's MCP tools. Each one takes the account from Forge's context and reads the context of that person as that person.
- All changes to a breakout go through the engine. The engine applies the pure rules of the domain core and writes to Forge SQL. Nothing else writes breakout state.
- Each model call and the Confluence page run as turns, with one queue event for each turn. An async consumer runs them, with retries and a 900 s limit. Each result goes back to an engine command.
- A prompt holds only a `VisibleView`. Only `visibleSet()` can make one, so a prompt cannot hold an item that its agent must not see.
- When a breakout changes, the engine sends a Forge Realtime notice that holds only the breakout's id, phase and version. An open panel then reads again through a resolver, which shows each viewer only what the sharing rules allow.

### Physical design

```mermaid
flowchart LR
  subgraph browser[Browser]
    panel[Jira issue panel<br/>UI Kit]
    adminpage[Jira admin page<br/>UI Kit]
    chat[Rovo chat]
  end
  mcp[Outside MCP client<br/>for example Claude Code]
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
  fns -->|notice| realtime
  consumers -->|notice| realtime
  realtime -->|subscribe| panel
  consumers -->|fetch| cf
  consumers -.->|fallback| groq
```

| Tier                | What runs there                                                                                    | Technology                                                  |
| ------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Browser             | The Jira issue panel, the admin page and Rovo chat                                                 | UI Kit, with `@forge/react` 12 and React 18                 |
| Forge functions     | 13 functions: 2 resolvers, 3 Rovo actions, 4 MCP actions, 2 queue consumers and 2 trigger handlers | Node 24, `@forge/resolver`, `@forge/events`                 |
| Forge SQL           | All breakout state in 13 tables, and the demo seed registry in 2 more                              | MySQL engine, through `@forge/sql`                          |
| Forge Realtime      | A notice to the open panel when a breakout changes                                                 | `@forge/realtime`                                           |
| Jira and Confluence | The reads for each agent, the demo setup and the decision page                                     | REST APIs, through `@forge/api`                             |
| Model providers     | Positions, reviews and answers                                                                     | `gpt-oss-120b` on Cloudflare Workers AI first, then on Groq |
| GitHub              | `npm run ci` and the TLC model checks on each pull request                                         | GitHub Actions and Dependabot                               |

The `rovo:mcp` module `breakout-bubble-mcp` exposes five tools to an outside MCP client: the four MCP actions and the Rovo action `get-breakout-phase`. The app keeps its state only in Forge SQL. It sends prompts only to the two addresses that `manifest.yml` allows.

### Code structure

Each module is a folder under `src/` with one `index.ts`. A module imports another module only through that file. dependency-cruiser checks these rules in `npm run ci`. `src/index.ts` connects the modules and exports the Forge handlers.

In this diagram, a solid arrow is an allowed import. A dotted arrow is a call at run time through a port. All modules can import `src/domain` and `src/log`.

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

This is how one request moves through the code:

1. The panel calls a resolver in `src/resolvers`. The Rovo actions and MCP tools in `src/rovo` use the same engine.
2. The resolver reads the context of the person from Jira and Confluence, through `src/lens`.
3. The engine in `src/engine` runs the command. `src/store` writes the result to Forge SQL.
4. The engine pushes one queue event for each model turn.
5. The turns worker in `src/turns` makes the prompt and calls the model through `src/model`.
6. The worker gives the reply to the engine. The engine stores it and plans the next step.
7. Each hour, a sweep sends again any turn whose queue event was lost.

### What is built on main

This table shows the status on `main` on 11 December 2026. The [plan](docs/decisions/plan.md) gives each pull request.

| Feature                 | What it gives                                                                             | Status on `main`                                                         |
| ----------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Contract and guardrails | Domain types, ports, fakes, manifest, CI and the guardrail checks                         | Built (PR-0)                                                             |
| `model-adapter`         | Free model routes with fallback, the prompt budget, the prompt guard and the recorded run | Built (PR-1, PR-25, PR-23)                                               |
| `brief`                 | The brief, the visible set and the sharing checks                                         | Built (PR-2)                                                             |
| `personal-lens`         | The context of each seat, read as its person, with the agent card and decision memory     | Built (PR-3, PR-24)                                                      |
| `sealed-round`          | SQL store, phase machine, turns worker and the formal check                               | Built (PR-5)                                                             |
| `cross-review`          | Review turns and the sharing check for gaps                                               | Built (PR-7)                                                             |
| `owner-decision`        | Routing, resolution, the publish turn, the decision page and its screens                  | Built (PR-8, PR-9)                                                       |
| `site-setup`            | Demo seeder and admin page                                                                | Built (PR-4)                                                             |
| `collab-panel`          | Live issue panel                                                                          | Built (PR-6)                                                             |
| `ask-agent`             | Questions, answers and held answers                                                       | Built (PR-10, PR-15)                                                     |
| `echo-check`            | Echo flag and the devil's-advocate round                                                  | Built (PR-11)                                                            |
| `collab-log`            | Audit log and the view of what each agent could see                                       | Built (PR-12, PR-16)                                                     |
| `review-reopen`         | "I disagree" and reopen                                                                   | Built (PR-13, PR-17)                                                     |
| `rovo-front-door`       | Rovo agent, actions and skill                                                             | Built (PR-14). Not checked live (see Known limitations).                 |
| `baseline`              | The measured comparison                                                                   | Built (PR-18)                                                            |
| `teamwork-graph-lens`   | Teamwork Graph objects added to a real account's lens                                     | Built (PR-19, stretch). Off until the owner sets it up (see Deploy).     |
| `mcp-seat`              | An outside agent in a seat, over MCP                                                      | Built (PR-20, PR-21, stretch). Not checked live (see Known limitations). |
| `assignable-agent`      | A Jira assignable agent                                                                   | Skipped (PR-22)                                                          |

## Try it on a test site

These steps are for judges and anyone else who wants to run the demo without building the app. You need a Jira and Confluence Cloud site where you are an org admin. The site needs a Jira software project. The setup puts the demo work items in a project with key KAN if there is one, and otherwise in the first project it finds. It puts the demo pages in its own Confluence space, Breakout Bubble (key BBDEMO), which it creates when the site has none.

1. Open the [installation link](https://developer.atlassian.com/console/install/84ef0db4-1683-48c0-92b9-f91c99262da1?signature=AYABeDnvavBjgRCSeWaZ4wpRhskAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBj7UhzwM4ZUS5bYhaCb0AcwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDNJGk8czTmM9Mb6dlQIBEIA7DIwOsg8fTNt1%2BKVEs32gdK0jt1GlktGYM%2BslO9jvoDtzaxhLmjDDcDd4XQSj8ptymOzQJgrI3%2BB8yzwAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHMZJk9oL%2B9BrYfaIziFHcmAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMWWUNkgIENyQwoyYXAgEQgDuIVS9l4iq3xTcc85ITPWQV5KAhiRWfgI198UeTAQ8fC3%2FelAEHeMj7V5lxDwLbDL6JxjKM1klHEf3FXwAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAdzqOJct2L5UWY0mlNHdIMkAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAwfnsyiOvbiM5p%2BcwkCARCAO56WCsbBlRKvLWzxX4ZqgNJ4zctblYH2VOKQDBemzkIEDXUR%2FFNtbiR8pjJPFl%2FcUe4sBN4e0alJPtuZAgAAAAAMAAAQAAAAAAAAAAAAAAAAAPAu9ccNBiyhuKGniU7Xuev%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLslCcIjTDkOP1vPHiKzXdA6mesvJNuxVdpXQCNoro%2BVB%2B9ehIffEg6i4p5dWXxvCGAlpwBosv%2Fz3T0dHFhdhGUC30%3D&product=jira&product=confluence) and install the app. Select both Jira and Confluence. Confluence is optional in the manifest, but the demo needs it: Alex's seeded pages and the decision pages are in Confluence. Install as an org admin.
2. In Jira, open Settings, then Apps, then **Breakout Bubble setup**. Click **Set up demo**. If the page shows an error after about 25 seconds, click **Set up demo** again: the first run may outlast Forge's time limit, and a second run picks up where it stopped. The setup report shows `Confluence: connected` and the work item key of each of the three scenarios. It must show `Active check set: none`.
3. Click **Set up demo** again. Each scenario now shows 0 created and 10 existing. This confirms the seed is complete and that a second run makes no duplicates.
4. Open the Settings sync work item from the setup report. If the Breakout Bubble panel is not on the work item, open **View app actions** in the work item's title row and select **Breakout Bubble**. In a service project, click the **Breakout Bubble** button under the title.
5. Click **Start a breakout**, then **With Sam**. Approve the brief as Alex, then follow the breakout. Use **Act as seat A** and **Act as seat B** to play Alex and Sam with one account: share or decline held items, and decide each decision as its owner. The breakout ends with a Confluence decision page that the work item links to.

Each site can start 3 breakouts per UTC day, and a Retry of a failed breakout takes one of them. The count resets at 00:00 UTC. When the free model quota runs out during a demo breakout, the panel offers **Watch a recorded run**.

## Install and run

### Prerequisites

- Node 24.22.1 or later, and npm.
- gitleaks 8.30.1 and uv on your `PATH`. `npm run ci` uses both.
- Google Chrome, for the Playwright specs.
- The Forge CLI, to deploy the app: `npm install -g @forge/cli@latest`.
- A free Cloudflare Workers AI account. A free Groq key is optional.
- Deployer access to the Forge app. Ask the app owner for it. Do not run `forge register`.

### Build and check

1. Clone the repository into a folder outside OneDrive or other sync tools. Sync tools lock files and break `npm` installs.

   ```sh
   git clone https://github.com/RennyMatis2000/Breakout-Bubble.git
   cd Breakout-Bubble
   ```

2. Install the packages from the lockfile. This command also sets the git hooks.

   ```sh
   npm ci
   ```

3. Run all the checks. CI runs the same command.

   ```sh
   npm run ci
   ```

### Deploy to a development site

1. Log in to Forge.

   ```sh
   forge login
   ```

2. Set the model keys as Forge variables. Encrypt the token and the key.

   ```sh
   forge variables set --encrypt CLOUDFLARE_API_TOKEN <token>
   forge variables set CLOUDFLARE_ACCOUNT_ID <account-id>
   forge variables set --encrypt GROQ_API_KEY <key>
   ```

   Without `GROQ_API_KEY`, the app uses Cloudflare only. `BREAKOUT_STARTS_PER_DAY` sets the number of breakouts that a site can start each UTC day. The default is 3.

3. Deploy the app and install it on your Jira and Confluence site. The demo needs Confluence for Alex's pages and the decision pages.

   ```sh
   forge deploy
   forge install --site <your-site>.atlassian.net --product jira
   forge install --site <your-site>.atlassian.net --product confluence
   ```

   If the scopes or the egress change, run `forge install --upgrade`.

4. Optional: turn on the Teamwork Graph lens. Without it, a real account's lens reads Jira and Confluence through REST only. The app owner does this once:
   1. Register the persisted Cypher query that the [verify skill](.claude/skills/verify-breakout-bubble/SKILL.md) prints, in Teamwork Graph Labs or through `POST /gateway/api/twg/cypher-queries`.
   2. Set its key as a Forge variable:

      ```sh
      forge variables set TWG_LENS_QUERY_KEY <query-key>
      ```

   3. Run `forge deploy`. The lens needs the scopes `read:graph:issue:jira` and `read:graph:page:confluence`, which made this a major version.
   4. Upgrade the install with `forge install --upgrade`, as an org admin who approves the two graph scopes.

5. Open a Jira work item and find the Breakout Bubble panel.

Do not set `REPLAY_SET` on a site that judges use. It is only for live checks on the development site.

### Commands

| Command            | What it does                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------- |
| `npm run ci`       | Runs all the checks in order and stops at the first failure.                                      |
| `npm run test`     | Runs the Vitest tests.                                                                            |
| `npm run e2e`      | Runs the Playwright specs against the deployed app.                                               |
| `npm run format`   | Formats the files with Prettier.                                                                  |
| `npm run baseline` | Runs the comparison harness on the live model routes and saves each run under `baseline/results`. |

## Known limitations

These are known and not fixed for the Codegeist submission.

- Privacy across seats covers Jira and Confluence only. An outside MCP client in a seat can bring local code and files that the app never reads, so a private detail from them that the client rewords into a claim crosses to the other seat unchecked.
- An item removed from the brief can come back through decision memory. Removal drops the item's id from the prompts, but a memory item carries an earlier decision's own id and text. If that text quotes the removed item, the agent still sees the quote. A new site sees this only from the second breakout on a scenario, after an earlier decision exists.
- Two memory items can share the title "Which stance to take", because every stance decision has that title.
- **Watch a recorded run** is offered only while a demo breakout waits for the free model quota. It is not offered when the site's 3 starts for the day are spent: new breakouts wait until 00:00 UTC.
- A recorded run keeps the brief of the breakout it replays, including the items removed from it. If a removed page is one that the recorded run cites, the replay's turns fail their citation check. This needs both a removal and a spent quota.
- The collab store does not run the SQL migrations on demand. The install trigger runs them, and so do **Set up demo** and the hourly trigger. A panel opened in the moments after install, before the first migration has run, shows a load error until the page is reloaded.
- Answers can name objects by their raw ids in the text, as in `jira:KAN-7` or `jira-comment:10002`. The panel shows the answer text as the model wrote it.
- The audit log shows times to the minute, so entries within one minute can look out of order. The log is ordered by time and then by entry id.
- Citation links sit next to each other with no separator.
- The lines of what an agent could see repeat the object kind: the kind label, then a prefix such as `work_item:`.
- The list of breakouts on a work item labels each button with its phase only, so several closed breakouts show identical `closed` buttons with no date or partner.
- The Rovo agent, its actions and the `rovo:skill` were not checked live: the development site has no Rovo chat in Jira. The MCP seat and its panel badge were not checked live either: that needs an org admin to turn on the app's tools for the site.
- The app sends prompts to Cloudflare Workers AI and Groq, so it is not eligible for the Runs on Atlassian badge.

## Privacy

Last updated 20 December 2026. This section is the app's privacy policy: it says what Breakout Bubble stores, where it sends data and how to remove it.

### What the app stores

The app stores its data in Forge SQL, inside Atlassian's Forge hosting for the site it is installed on. Data from one site is never visible to another site.

- For each person in a breakout, a decision owner or the work item's assignee: their Atlassian account id and display name.
- For each breakout: the work item key, the positions, claims, reviews and answers that the agents wrote, the share and decline choices each person made, the decisions and who made them, and an audit log of these steps.
- For each Jira, Confluence or Teamwork Graph object an agent read during a breakout: its id, title, a short excerpt, its link, and whether it was restricted. Each object is stored only for the seat that could read it, and the other seat never sees it unless its owner shares a claim that cites it.
- Daily counts of breakouts started and model tokens used per site.

The app stores no email addresses, passwords or API tokens of users, and no prompt text.

### Where data goes

To write a position, review or answer, the app sends a prompt to the open-weight model gpt-oss-120b on Cloudflare Workers AI, or on Groq when Cloudflare is unavailable or out of quota. A prompt holds the work item's text and the titles and excerpts of the objects that the seat's own person can read. Each person's Jira and Confluence content is read only after they join the breakout. Cloudflare states it does not train on or keep prompts. Groq states it does not train on them and may keep logs for up to 30 days. An outside MCP client that a person connects to a seat reads that seat's view, as that person. The app sends data nowhere else, has no analytics and shows no ads.

The decision page the app writes to Confluence stays on your site under your site's own permissions.

### How to remove data

Uninstalling the app from a site removes the app's Forge SQL data for that site. Atlassian keeps a soft-deleted copy for 28 days so the installation can be recovered, then destroys it, under its Forge data lifecycle. Decision pages and demo items written to Jira and Confluence stay until you delete them there.

### Contact

Questions about this policy or the app go to [the repository's issues](https://github.com/RennyMatis2000/Breakout-Bubble/issues).

## Documents

- [Decision summary](docs/decisions/README.md): the goal, the features and the decision records.
- [Architecture](docs/decisions/architecture.md): the decisions, modules, data model, flows and terms.
- [Solution design](docs/solution-design.md): the C4 model, with the tech stack and versions of each part, the modules and the files.
- [Breakout flow](docs/decisions/flows/collab.md): the state chart of a breakout and the rules that TLC checks.
- [Plan](docs/decisions/plan.md): the pull requests in landing order.
- [Guardrails](docs/decisions/guardrails.md): each rule and the check that enforces it.
- [Feature map](docs/feature-map.md): each feature and the command that proves it.
- [Agent instructions](AGENTS.md): the rules for the coding agents that build the app.
