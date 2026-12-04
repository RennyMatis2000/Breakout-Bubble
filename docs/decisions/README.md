# breakout-bubble: decision summary

**Goal.** Breakout Bubble, a Forge app for Jira and Confluence, gives each person's AI agent its own frank, independent voice: two people's agents each form a sealed position from their own person's context, then cross-review and question each other, escalate judgement calls to the owner and record the decision in Confluence, so that a shared company brain does not become groupthink at machine speed.

| Users | Scale | Budget | Deploy | Team | Timeline |
|---|---|---|---|---|---|
| Codegeist judges, each with one account on a Forge demo development site, playing both seats through seeded personas; the real product serves small software teams, two real accounts per collab | tiny: a few collabs per site, two seats each, tens of evidence objects per lens (assumed) | $0: no Forge LLMs or paid APIs; compute and storage stay inside Forge's free allowances (assumed, being checked) | one Forge app on Atlassian hosting, Jira required and Confluence optional, installed by unlisted sharing link on a demo site with Rovo | two developers, both full time; one works in Python, Java, C#, React/TypeScript, FastAPI and SQL, the other through AI coding agents and needs modules with clear contracts | build 5 to 17 Dec 2026 (about 26 developer-days), end-to-end slice built by 9 Dec and verified live by 10 Dec noon; 18 to 22 Dec for the video, write-up and buffer; deadline 22 Dec 2026 12:00 PT |

**Tier.** harder, over 2 h to build: full spec, architecture note and task list, up to three build rounds per PR.

## Features (accepted)

| Feature | Done means |
|---|---|
| An admin seeds a fresh site with the demo scenarios | On a fresh demo site, one setup run creates the three scenarios' Jira work items, Confluence pages and persona attributions, and reports whether Confluence is connected and the model provider is reachable; a second run changes nothing. |
| Open and follow a collab from a Jira work item | On a seeded work item a user opens a collab between two seats and sees each phase change without reloading; one account can switch between the Alex and Sam seats, and with two real accounts each sees only their own seat's actions. |
| Each seat gets its own lens from Jira and Confluence, led by the person's agent card and decision memory | For each persona the lens holds exactly the objects seeded for it, its card first and its three most recent decisions, seeded history included; for a real account it holds that person's card when they have one, the decisions they owned in earlier closed breakouts, and the work items and pages linked to them, and nothing that person cannot read. |
| The initiator sees and trims what is shared | The initiator sees the proposed brief with links and removes an item; the log shows the removed item in neither agent's prompt. |
| Agent turns run on models that cost the developer nothing, behind one interface | Every agent turn goes through one interface to a model route that bills the developer nothing, with a fallback route; output that fails the schema is retried once, then marked failed; the log shows no paid API call. |
| Each agent writes a sealed position from its own lens | Both positions are stored with sealed_at before the reveal; before the reveal neither agent's prompt holds the other's position or any object only in the other's lens; a citation outside the agent's visible set is rejected. |
| Each agent reviews the other's position | After the reveal each agent lists gaps in the other's position, each citing evidence and shown as caught by its raiser; contested points become decisions carrying both positions. |
| One agent asks the other for help | During review one agent asks the other a question; the answer cites only objects both people can read; an answer that needs a private object is held and its owner is asked whether to share; each side has a capped number of asks. |
| Judgement calls go to their owner and land in Confluence | Each decision reaches its owner, who picks a position or writes their own, may dismiss a gap with a reason or reassign the decision; a Confluence decision page with both positions is created and linked from the Jira work item. |
| The other participant can review and reopen a decision | The other participant sees the decision afterwards and can mark 'I disagree' with a reason, which reopens it to the owner and is logged. |
| An append-only log of every read, share, ask and decision | The log lists every read, share, ask and decide in order, a view shows what each agent could see, and an attempt to edit or delete an entry fails. |
| Code flags agents that agree on the same evidence | When both positions take the same stance and their citation sets overlap above the threshold, computed in code with no model call, the collab shows an echo warning and runs a devil's-advocate round. |
| A harness compares Breakout Bubble with one shared-context agent | For each of three scenarios, several runs of one agent given both lenses and of a Breakout Bubble collab are compared by the gaps' cited IDs, and the results table is written as measured. |
| Rovo chat opens collabs and lists decisions waiting on you, and other agents can invoke the protocol as a skill | In Rovo chat a user asks the Breakout Bubble agent to open a collab on a work item, check its phase and list decisions waiting on them, each action answering within Rovo's time limit; another Rovo agent invokes the Breakout Bubble skill on a work item and gets a queued collab back. |
| Teamwork Graph adds to the present user's lens | For the present user, objects from Teamwork Graph join the lens beside the REST ones; when Teamwork Graph is unavailable the lens falls back to REST without an error. |
| Assigning a Jira work item to the Breakout Bubble agent opens a collab | Assigning a seeded work item to the Breakout Bubble agent opens a collab on it and posts the outcome back to the work item. |
| An outside coding agent joins a collab as a seat | With the site's MCP access enabled, an outside client such as Claude Code fills one seat through rovo:mcp and its position passes the same citation check. |

## Decisions (hardest to reverse first)

| # | Area | Decision | Reversibility | Status | Prototype |
|---|---|---|---|---|---|
| [0001](0001-stack-ui.md) | Language and framework | Build on Forge in TypeScript with UI Kit screens | hard | accepted | yes |
| [0002](0002-data-model-storage.md) | Data model and database | The collab engine is the only writer of collab state, stored in Forge SQL, with the guarantees in a pure TypeScript domain core | hard | accepted | yes |
| [0003](0003-seats-identity.md) | Auth and identity | Persona seats read seeded, tagged objects as the app; a real seat's lens is read as that person while they are present, when they open or accept a breakout | hard | accepted | yes |
| [0004](0004-sharing-rules.md) | Security: data sharing between seats | Agents read their whole lens, but anything that crosses sides must cite only objects both people can read | hard | accepted | no |
| [0005](0005-scope-order.md) | Scope | Build the core first, then the Rovo front door and Teamwork Graph lens; the assignable agent and MCP seat are stretch | medium | accepted | no |
| [0006](0006-collab-runtime.md) | Background jobs and live updates | Run each agent turn as one async event and notify screens with a content-free Realtime message they answer by re-reading | medium | accepted | no |
| [0007](0007-repo-layout.md) | Repo layout | Keep the code outside OneDrive as one Forge app split into module folders with CI-checked import rules | medium | accepted | no |
| [0008](0008-ai-engine.md) | AI engine | Run agent turns on free open-weight models through Forge egress: Cloudflare Workers AI first, Groq as fallback; Rovo is the chat front door | medium | accepted | yes |
| [0009](0009-testing.md) | Testing | Test the engine through ports with fakes and a scripted model, prove the rules on the domain core, and verify end to end on the developer site | medium | accepted | no |
| [0010](0010-guardrails.md) | Guardrails | Enforce the module boundaries, the visible-set type, content-free logging, secrets, docs, CI supply chain, verification and the collab model by tooling from PR-0 | medium | accepted | no |
| [0013](0013-personal-context.md) | Personal context | Each seat's lens starts with the person's agent card and their decision memory | medium | accepted | no |
| [0011](0011-demo-scenarios.md) | Scope | Seed three scenarios with the same two personas, led by the settings-sync story | easy | accepted | no |
| [0012](0012-category-bonus.md) | Category and bonus prize | Enter Apps for Software Teams and aim for Best Agents, with a reusable rovo:skill and fast Rovo actions | easy | accepted | yes |

**Guardrails:** 13 rules, each with its enforcer, in [guardrails.md](guardrails.md).

## Design

- [architecture.md](architecture.md): the parts and how they fit, the data model, the flows and the terms.
- [flows/collab.md](flows/collab.md): the collab flow as a state chart.
- [plan.md](plan.md): 25 PRs in landing order, PR-0 to PR-22, with the feature map (accepted).
- Cross-model reviews: [architecture](reviews/architecture.md), [plan](reviews/plan.md).

## Not decided here

- Sign-in: Forge handles Atlassian sign-in; who may act is settled in seats-identity and sharing-rules.
- API style: Forge fixes how screens call functions (resolvers through the bridge); there is no public API.
- Hosting and deploy: Codegeist requires Forge; distribution is the unlisted sharing link.
- Payments: The app charges nothing.
- Observability: Forge's logs and developer console; the logging rule is a guardrail.
- Guardrail: naming: The layout rules already fix which folder may import what.

## Open questions

- On 2 Dec 2026 developers reported Atlassian's billing console asking $0 developer spaces for a payment method before 1 Jan 2027 or the subscription will be deactivated; judging starts 5 Jan 2027. If deactivation stops the app's functions, every install, judges' sites included, stops working. Watch community thread 77402 and decide by 28 Dec whether to add a payment method; projected usage stays well inside the free allowances, so the bill would be $0.
- Does one install across Jira and Confluence (app.compatibility) share Forge storage between the products, and does the sharing link connect Confluence in the same install? Spike before any Confluence module reads app storage.

## Library

The library had no blocks when planning ran (4 Dec 2026); decisions cite the official Forge docs instead.

## Next step

From this project's folder, in a fresh session, run `/build-session`. It builds the PRs in plan.md in order, guardrails first when there are any, and keeps a handover between sessions. To build with pstack alone:

```
/pstack:poteto-mode build docs/decisions/plan.md one PR at a time, each with its own proof.
```

To change a decision, edit `decisions.json` and rerun the project-decisions `write` command.
