<p align="center">
  <img src="docs/images/breakout-bubble-logo.png" alt="Breakout Bubble logo" width="560">
</p>

# Breakout Bubble

**Shared memory, separate minds.** Breakout Bubble is an Atlassian Forge app for Jira, with Confluence optional. It helps the AI agents of two people find the answer to a cross-team question on a Jira work item. Each agent works for one person and sees only what that person can see. The agents make their views separately and then check each other. Each judgement call goes to the person who owns it.

Breakout Bubble is a Codegeist 2026 entry in the Apps for Software Teams category.

## The business problem

### Who has the problem

Software teams have this problem when work crosses from one owner to another. Some examples:

- A product manager needs a change that the back-end lead owns.
- Two leads must make a go or no-go decision for a release with a known bug.
- A team wants to retire version 1 of an API, and other teams use it.

### What goes wrong

- **Work stops at the handover.** One person needs knowledge that another person has. The usual fix is a meeting. People book it, wait, brief each other and then do it again.
- **Shared AI context makes the same mistakes faster.** Many companies connect all their AI agents to one shared company brain. Agents with the same context follow the same patterns and miss the same risks. We call this groupthink at machine speed.
- **Decisions have no clear owner and no record.** A group discussion often ends without one person who decides. Later, a different team asks the same question again.

### What it costs

- People lose time to meetings, waits and repeated briefs. During this time, the work item stays blocked.
- Nobody sees some gaps early. These gaps come back later as rework, a late release or a defect in production.
- The wrong person makes the decision, or nobody makes it.
- An assistant that reads the data of all people can show private data to the wrong person.

## How Breakout Bubble solves it

Breakout Bubble keeps the shared company knowledge in Jira and Confluence. It adds the part that a shared brain does not have: a separate point of view for each person.

A **breakout** is a sealed discussion between two agents about one Jira work item. Each agent works for one person. Each agent starts from the context of its person:

- the Jira work items, Confluence pages and comments that its person can read;
- an **agent card**, a Confluence page where the person writes their role, priorities and constraints;
- the **decisions** that the person owned in earlier breakouts.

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

1. Alex opens a breakout with Sam on the Jira work item. Alex can also ask the Breakout Bubble agent in Rovo chat.
2. In a breakout between two real accounts, Sam must accept the invitation first. The app reads the data of each person only while that person is present.
3. The app proposes a brief: the work item and up to eight linked items. Alex removes the items that the agents must not get, then approves the brief.
4. Each agent writes a sealed position from the context of its person and the brief. Neither agent sees the other position.
5. The app shows both positions at the same time. Then each agent lists the gaps in the other position, with evidence.
6. Each agent can ask the other agent up to two questions. If an answer needs private data, its owner decides to share it or not.
7. The app records the gaps that need no judgement as agreed. Each judgement call becomes a decision that holds both positions.
8. The app sends each decision to its owner. Product decisions go to Alex, and back-end decisions go to Sam.
9. The owner selects position A or position B, or writes a new answer. The app writes a Confluence decision page and links it to the work item.
10. Later, the other person can select **I disagree** and give a reason. The decision then goes back to its owner.

The [architecture document](docs/decisions/architecture.md#system-overview) shows how the system does each step.

## The value

- **Fewer meetings.** The agents brief, ask and check. People get decisions, not chores.
- **Better decisions.** Two independent views meet only when both are complete. The agent that did not write a position finds its gaps.
- **Earlier risk detection.** Cross-review and the echo check find gaps before the work continues.
- **Clear ownership.** Each decision has one owner and a Confluence record that links to the work item.
- **Trust and privacy.** No private item crosses without the consent of its owner. The log shows what each agent could see.
- **No AI bill.** The agents use free open-weight models. The app is designed to stay inside the free Forge allowances.
- **Measured results.** A test harness compares Breakout Bubble with one agent that has the context of both people. It counts the planted gaps that each finds. The write-up gives the results as measured, also the runs where the single agent does as well.

## What the app is

Breakout Bubble is one Forge app in TypeScript. One install gives these parts:

| Part             | What people do there                                                                                                                |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Jira issue panel | Start a breakout, follow it live, approve the brief and make decisions.                                                             |
| Admin page       | Set up the three demo scenarios with one button and check the connections.                                                          |
| Rovo agent       | Start a breakout, get its phase and list the decisions that wait for you. Other agents can use the protocol through a `rovo:skill`. |
| Confluence       | Read one decision page for each breakout. The work item links to it.                                                                |

The demo has three scenarios with the same two personas:

- settings sync for a sidebar, the main scenario;
- the retirement of version 1 of an API;
- a go or no-go decision for a release with a known bug.

In the demo, one account can act as Alex and as Sam.

## Architecture

The full design is in [docs/decisions/architecture.md](docs/decisions/architecture.md). It has the diagrams, the modules, the data model, the flows and the terms. In summary:

- **One Forge app in module folders.** A CI check controls which folder can import which folder.
- **The engine is the only writer of breakout state.** It keeps the state in Forge SQL. A pure domain core holds the rules.
- **Each model call is one queue event.** An async worker runs it, so the resolvers and Rovo actions stay fast.
- **Free models.** The model adapter calls `gpt-oss-120b` on Cloudflare Workers AI first and on Groq second. A replay route runs recorded replies.
- **Content-free notices.** Forge Realtime tells the panel that something changed. The panel then reads again through a resolver, which shows each viewer only what the sharing rules allow.
- **Prompts from a `VisibleView` only.** Only `visibleSet()` can make a `VisibleView`, so a prompt cannot hold an item that its agent must not see.

### What is built on main

This table shows the status on `main` on 5 December 2026. The [plan](docs/decisions/plan.md) gives each pull request.

| Feature                                               | What it gives                                                               | Status on `main`                                                       |
| ----------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Contract and guardrails                               | Domain types, ports, fakes, manifest, CI and the guardrail checks           | Built (PR-0)                                                           |
| `model-adapter`                                       | Free model routes with fallback, the prompt budget and the prompt guard     | Built (PR-1, PR-25). The recorded run is planned (PR-23).              |
| `brief`                                               | The brief, the visible set and the sharing checks                           | Built (PR-2)                                                           |
| `personal-lens`                                       | The context of each seat, read as its person                                | Built (PR-3). The agent card and decision memory are planned (PR-24).  |
| `sealed-round`                                        | SQL store, phase machine, turns worker and the formal check                 | Built (PR-5)                                                           |
| `cross-review`                                        | Review turns and the sharing check for gaps                                 | Built (PR-7)                                                           |
| `owner-decision`                                      | Routing, resolution, the publish turn and the real engine wiring            | Engine built (PR-8). The decision page and screens are planned (PR-9). |
| `site-setup`                                          | Demo seeder and admin page                                                  | Planned (PR-4)                                                         |
| `collab-panel`                                        | Live issue panel                                                            | Planned (PR-6)                                                         |
| `ask-agent`                                           | Questions, answers and held answers                                         | Planned (PR-10, PR-15)                                                 |
| `echo-check`                                          | Echo flag and the devil's-advocate round                                    | Planned (PR-11)                                                        |
| `collab-log`                                          | Audit log and the view of what each agent could see                         | Planned (PR-12, PR-16)                                                 |
| `review-reopen`                                       | **I disagree** and reopen                                                   | Planned (PR-13, PR-17)                                                 |
| `rovo-front-door`                                     | Rovo agent, actions and skill                                               | Planned (PR-14)                                                        |
| `baseline`                                            | The measured comparison                                                     | Planned (PR-18)                                                        |
| `teamwork-graph-lens`, `mcp-seat`, `assignable-agent` | Teamwork Graph context, an outside agent in a seat, a Jira assignable agent | Stretch (PR-19 to PR-22)                                               |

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

3. Deploy the app and install it on your Jira site.

   ```sh
   forge deploy
   forge install --site <your-site>.atlassian.net --product jira
   ```

   If the scopes or the egress change, run `forge install --upgrade`.

4. Open a Jira work item and find the **Breakout Bubble** panel.

Do not set `REPLAY_SET` on a site that judges use. It is only for live checks on the development site.

### Commands

| Command            | What it does                                                 |
| ------------------ | ------------------------------------------------------------ |
| `npm run ci`       | Runs all the checks in order and stops at the first failure. |
| `npm run test`     | Runs the Vitest tests.                                       |
| `npm run e2e`      | Runs the Playwright specs against the deployed app.          |
| `npm run format`   | Formats the files with Prettier.                             |
| `npm run baseline` | Runs the comparison harness (planned, PR-18).                |

## Documents

- [Decision summary](docs/decisions/README.md): the goal, the features and the decision records.
- [Architecture](docs/decisions/architecture.md): the diagrams, modules, data model, flows and terms.
- [Solution design](docs/solution-design.md): where each part runs, its tech stack and versions, and how the modules and files fit together (C4 model).
- [Breakout flow](docs/decisions/flows/collab.md): the state chart of a breakout and the rules that TLC checks.
- [Plan](docs/decisions/plan.md): the pull requests in landing order.
- [Guardrails](docs/decisions/guardrails.md): each rule and the check that enforces it.
- [Feature map](docs/feature-map.md): each feature and the command that proves it.
- [Agent instructions](AGENTS.md): the rules for the coding agents that build the app.
