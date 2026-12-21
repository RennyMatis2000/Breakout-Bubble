<p align="center">
  <img src="docs/images/breakout-bubble-logo.png" alt="Breakout Bubble logo" width="420">
</p>

# Breakout Bubble

Breakout Bubble is an Atlassian Forge app for Jira and Confluence, entered in Codegeist 2026 (Apps for Software Teams). On a Jira work item, two people's AI agents each write a sealed position from their own person's context, review each other's, and send every judgement call to the person who owns it, with the outcome recorded on a Confluence page.

[![Watch the Breakout Bubble demo video on YouTube](https://img.youtube.com/vi/iVdESY991M0/maxresdefault.jpg)](https://youtu.be/iVdESY991M0)

Software work stalls where it crosses owners: a product manager needs a change the back-end lead owns, or two leads must call go or no-go on a release. The usual fix is a meeting: people book it, wait, brief each other and often leave without one person who decides. Connecting every AI agent to one shared company brain is faster, but agents with the same context fall into groupthink and miss the same risks, and an assistant that reads everyone's data can show one person's private items to another.

Each person gets an agent that argues from what they can see, and a private item reaches the other side only with its owner's consent. The team gets gaps caught before work continues, each decision made by its owner, and a decision page linked from the work item, without booking a meeting. In 30 measured runs, one agent given both people's context found as many planted gaps for about a quarter of the tokens. What Breakout Bubble adds is the separate lenses, the consent, an owner for each call and the record.

## How it works

![Alex's context goes only to Alex's agent, and Sam's context goes only to Sam's agent. The two agents work in the breakout bubble in four steps: agree the brief, write sealed positions, show both positions at once with an echo check, and review each other. Each decision goes to its owner, and the app records it on a Confluence decision page.](docs/images/how-a-breakout-works.svg)

Each agent reads only its person's lens: the Jira work items, comments and Confluence pages that person can read, their agent card (a Confluence page with their role, priorities and constraints) and the decisions they owned in earlier breakouts. The person who opens the breakout approves a brief of up to eight linked items that both agents share. Both positions are revealed at once, and code flags an echo when they share a stance and most of their evidence, which switches the review to devil's advocate. Anything that cites an item the other person can't read is held until its owner shares or declines it, and every read, share, question and decision goes to an append-only log.

```mermaid
flowchart TB
  subgraph entry[Where people act]
    direction LR
    panel[Jira issue panel<br/>and admin page, UI Kit]
    rovo[Rovo agent<br/>in Rovo chat]
    mcp[Outside MCP client<br/>through rovo:mcp]
  end
  subgraph app[Breakout Bubble on Forge, nodejs24.x]
    direction LR
    fns[Resolvers, Rovo actions<br/>and MCP actions] --> engine[Engine<br/>rules and sharing checks]
    engine --> sql[(Forge SQL<br/>breakouts, turns, log)]
    engine -->|push| queue[[Async events<br/>one per turn]]
    queue --> worker[Queue consumer<br/>turns worker]
    worker -->|result| engine
    engine -->|id, phase, version| rt[Forge Realtime<br/>notice to the open panel]
  end
  subgraph products[Atlassian products]
    direction LR
    jira[(Jira<br/>work items, comments)]
    conf[(Confluence<br/>agent cards, decision pages)]
  end
  subgraph models[gpt-oss-120b, free tier]
    direction LR
    cf[Cloudflare Workers AI] -.->|quota or error| groq[Groq]
  end
  entry -->|invoke, action, tool call| app
  app -->|lens read as the person,<br/>decision page and its link| products
  app -->|prompts from the turns worker| models
```

A request enters through a Forge function, which reads the acting person's lens as them and runs an engine command. The engine writes Forge SQL and pushes one queue event per model turn. A consumer runs the turn and hands the result back to the engine, and a Realtime notice tells the open panel to re-read.

| Piece                           | What it does here                                                                                                                                                                                             |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Jira issue panel and admin page | The panel starts a breakout, shows it live, takes the brief approval, the share choices and the decisions. The admin page's **Set up demo** seeds three scenarios and checks Confluence and the model routes. |
| Forge resolvers                 | Take the account from Forge's context, read that person's lens as them only while they are present, and call the engine.                                                                                      |
| Forge SQL                       | Holds all breakout state: seats, evidence, positions, reviews, decisions, turns and the log. Only the engine writes it.                                                                                       |
| Async events and consumers      | Each model call and the decision page run as a turn, one queue event each, in a consumer with retries and a 900 s limit. Hourly scheduled triggers re-send lost turns and run the SQL migrations.             |
| Forge Realtime                  | Carries a notice with only the breakout's id, phase and version. The open panel then re-reads through a resolver, which shows each viewer only what the sharing rules allow.                                  |
| Confluence                      | Holds each person's agent card and the decision page, which keeps both positions and the owner's call and is linked from the work item.                                                                       |
| Rovo agent                      | Starts a breakout, reports its phase and lists the decisions waiting on you, from Rovo chat. A `rovo:skill` carries the same three actions.                                                                   |
| `rovo:mcp` server               | Lets an outside MCP client, such as Claude Code, hold one seat of a real breakout: it reads that seat's visible evidence and seals its position through the same citation check.                              |
| Teamwork Graph lens             | Adds nearby graph objects to a real account's lens once a Cypher query is registered. The production install has none, so its lenses read Jira and Confluence through REST.                                   |

The models are the open-weight `gpt-oss-120b` on Cloudflare Workers AI, with Groq as the fallback when Cloudflare fails or runs out of quota. Those two hosts are the only egress `manifest.yml` allows. A prompt is built only from a `VisibleView`, which only `visibleSet()` can construct, so a prompt can't carry an item its agent may not see.

## Install and try it

You need a Jira Cloud site with Confluence, a Jira software project, and an org admin account. Setup puts the demo work items in project KAN if the site has one, otherwise in the first project it finds, and the demo pages in a new Confluence space, Breakout Bubble (key BBDEMO).

1. Open the [installation link](https://developer.atlassian.com/console/install/84ef0db4-1683-48c0-92b9-f91c99262da1?signature=AYABeDnvavBjgRCSeWaZ4wpRhskAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBj7UhzwM4ZUS5bYhaCb0AcwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDNJGk8czTmM9Mb6dlQIBEIA7DIwOsg8fTNt1%2BKVEs32gdK0jt1GlktGYM%2BslO9jvoDtzaxhLmjDDcDd4XQSj8ptymOzQJgrI3%2BB8yzwAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHMZJk9oL%2B9BrYfaIziFHcmAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMWWUNkgIENyQwoyYXAgEQgDuIVS9l4iq3xTcc85ITPWQV5KAhiRWfgI198UeTAQ8fC3%2FelAEHeMj7V5lxDwLbDL6JxjKM1klHEf3FXwAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAdzqOJct2L5UWY0mlNHdIMkAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAwfnsyiOvbiM5p%2BcwkCARCAO56WCsbBlRKvLWzxX4ZqgNJ4zctblYH2VOKQDBemzkIEDXUR%2FFNtbiR8pjJPFl%2FcUe4sBN4e0alJPtuZAgAAAAAMAAAQAAAAAAAAAAAAAAAAAPAu9ccNBiyhuKGniU7Xuev%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLslCcIjTDkOP1vPHiKzXdA6mesvJNuxVdpXQCNoro%2BVB%2B9ehIffEg6i4p5dWXxvCGAlpwBosv%2Fz3T0dHFhdhGUC30%3D&product=jira&product=confluence) as an org admin and install the app. Select both Jira and Confluence: the demo's seeded pages and decision pages are in Confluence.
2. In Jira, open Settings, then Apps, then **Breakout Bubble setup**, and click **Set up demo**. If the page shows an error after about 25 seconds, click it again: the second run picks up where the first stopped. The report shows `Confluence: connected`, `Active check set: none` and a work item for each scenario: Settings sync, Retiring API v1 and Release go/no-go.
3. Open the Settings sync work item. If the Breakout Bubble panel isn't on it, open **View app actions** in the title row and select **Breakout Bubble**.
4. Click **Start a breakout**, then **With Sam**. You are Alex. Remove any brief item you want kept back, then approve the brief.
5. The two sealed positions and the reviews run on the live models. Use **Act as seat A** and **Act as seat B** to play Alex and Sam with one account: share or decline held items, and decide each decision as its owner.
6. The breakout closes with a Confluence decision page linked from the work item. The participant who doesn't own a decision can press **I disagree** and give a reason, which sends it back to its owner.

## Limitations

- The production install allows 10 breakout starts per site per UTC day, shared by everyone on the site, and the count resets at 00:00 UTC. A **Retry** of a failed turn costs a start.
- Every breakout calls the live models, and the free model quota, about 10 to 12 breakouts a day, is shared by every site that installs the app. When both providers' quota is spent, the breakout waits until 00:00 UTC and a demo breakout offers **Watch a recorded run**, which replays recorded replies through the same live checks. It isn't offered when only the site's starts are spent.
- A breakout can be withdrawn only while a real invitation is still open. After that it runs to its decision page, and a failed turn can only be retried. A work item holds one open breakout per pair, so starting again with the same partner returns the open one. Use another demo work item for a fresh run.
- The Rovo agent and the MCP seat weren't checked live: the development site has no Rovo chat in Jira, and the MCP tools need an org admin to turn them on. An MCP client can also reword its own local files into claims, which the sharing check never sees.
- An item removed from the brief can still reach an agent through decision memory when an earlier decision on the same scenario quoted it. This shows from the second breakout on a scenario.
- The app sends prompts to Cloudflare and Groq, so it isn't eligible for the Runs on Atlassian badge.

## Privacy

Last updated 20 December 2026. This is the app's privacy policy: what Breakout Bubble stores, where it sends data and how to remove it.

The app stores its data in Forge SQL, in Atlassian's Forge hosting for the site it is installed on, and no site sees another site's data. It stores:

- for each person in a breakout, each decision owner and the work item's assignee: their Atlassian account id and display name;
- for each breakout: the work item key, the positions, claims, reviews and answers the agents wrote, each person's share and decline choices, the decisions and who made them, and an audit log of these steps;
- for each Jira, Confluence or Teamwork Graph object an agent read: its id, title, a short excerpt, its link and whether it was restricted, stored only for the seat that could read it, and never shown to the other seat unless its owner shares a claim that cites it;
- daily counts of breakouts started and model tokens used per site.

It stores no email addresses, passwords, API tokens or prompt text.

To write a position, review or answer, the app sends a prompt to `gpt-oss-120b` on Cloudflare Workers AI, or on Groq when Cloudflare is unavailable or out of quota. A prompt holds the work item's text and the titles and excerpts of objects the seat's own person can read, and each person's content is read only after they join the breakout. Cloudflare states it does not train on or keep prompts. Groq states it does not train on them and may keep logs for up to 30 days. An outside MCP client that a person connects to a seat reads that seat's view as that person. The app sends data nowhere else, has no analytics and shows no ads. The decision page stays in your Confluence under your site's permissions.

Uninstalling the app removes its Forge SQL data for the site. Atlassian keeps a soft-deleted copy for 28 days so the install can be recovered, then destroys it. Decision pages and demo items in Jira and Confluence stay until you delete them there. Questions about this policy or the app go to [the repository's issues](https://github.com/RennyMatis2000/Breakout-Bubble-public/issues).

## More

- [Solution design](docs/solution-design.md): the C4 model, tech stack, modules and files.
- [Decision records](docs/decisions/README.md) and the [architecture](docs/decisions/architecture.md): the decisions, data model, flows and guardrails.
- Licence: [MIT](LICENSE).
- Build and test with Node 24, gitleaks and uv on `PATH`: `npm ci`, then `npm run ci`.
