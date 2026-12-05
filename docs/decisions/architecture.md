# Breakout Bubble: architecture

Breakout Bubble is one Forge app for Jira, with Confluence optional. Inside it, two people's agents each write a sealed position from their own person's context, then review and question each other, and the judgement calls go to their owners and land in Confluence. The product calls one such discussion a **breakout**; the records and the code call it a **collab**.

## Overview

### What the app does

A team's shared knowledge in Jira and Confluence is valuable. But when every AI agent reads the same shared knowledge, the agents tend to agree for the wrong reason: the same context gives them the same blind spots. Breakout Bubble keeps the shared knowledge and gives each person's agent its own view first. Two agents, one for each person, work through a question on one Jira work item the way two colleagues would in a breakout room, without needing a meeting.

### System overview

```mermaid
flowchart LR
  subgraph site[Atlassian site]
    person[Person on a<br/>Jira work item]
    rovo[Rovo chat<br/>agent and skill]
    admin[Admin page<br/>set up the demo]
    jc[(Jira and Confluence<br/>work items, pages, agent cards)]
  end
  subgraph app[Breakout Bubble on Forge]
    doors[Resolvers and<br/>Rovo actions]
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

- **Front doors** ([0003](0003-seats-identity.md), [0012](0012-category-bonus.md)): the issue panel and the admin page call resolvers, and Rovo chat calls Rovo actions. Each takes the acting account from Forge's context and reads that person's lens as them, while they are present.
- **Engine** ([0002](0002-data-model-storage.md), [0004](0004-sharing-rules.md)): every change to a breakout goes through the engine, which applies the domain core's pure rules and writes Forge SQL. Nothing else writes breakout state.
- **Turns worker** ([0006](0006-collab-runtime.md), [0008](0008-ai-engine.md)): the model calls and the Confluence page run as turns, one queue event each, in an async consumer with retries and a 900 s limit. Each result goes back to an engine command.
- **Live updates** ([0006](0006-collab-runtime.md)): the engine sends a content-free Realtime notice, and the panel re-reads through a resolver, which shows each viewer only what the sharing rules allow.

### A breakout, step by step

1. **Open.** A person starts a breakout on a Jira work item, from the issue panel or from Rovo chat, and picks the other person. A real invitee accepts first; a demo breakout uses the seeded personas Alex and Sam.
2. **Brief.** The app proposes the work item and up to eight linked items to share with both agents. The person who opened the breakout removes what should not be shared, then approves.
3. **Sealed positions.** Each agent writes its position from its own person's context plus the brief, without seeing the other's.
4. **Reveal and cross-review.** Both positions are revealed at once. Each agent lists gaps in the other's position, citing evidence, and may ask the other agent up to two questions.
5. **Resolve and route.** Gaps that need no judgement are recorded as agreed. Each judgement call becomes a decision carrying both positions, and goes to the person who owns that area.
6. **Decide and record.** The owner picks a position or writes their own. The decision lands on a Confluence page linked from the work item. The other participant can disagree afterwards, which reopens the decision to its owner.

Throughout, anything that would cross to the other side citing something that person cannot read is held until its owner shares it, and every read, share, ask and decision goes into an append-only log.

### Main technical choices

| Topic | Choice |
|---|---|
| **Runs on** | Atlassian Forge, as one app for Jira, with Confluence optional ([0001](0001-stack-ui.md)) |
| **Where people meet it** | The Jira issue panel, the admin setup page and the Rovo agent; the decision lands on a Confluence page |
| **Where data lives** | Forge SQL inside the app's install; only the engine writes breakout state ([0002](0002-data-model-storage.md)) |
| **Whose data an agent reads** | Its own person's, read as that person while they are present ([0003](0003-seats-identity.md)) |
| **What may cross between agents** | Only what both people can read, or what its owner chooses to share ([0004](0004-sharing-rules.md)) |
| **AI models** | Free open-weight `gpt-oss-120b`: Cloudflare Workers AI first, Groq as fallback, plus a replay route for recorded runs ([0008](0008-ai-engine.md)) |
| **Cost to the developer** | $0: no Forge LLMs and no paid APIs, with compute and storage planned to stay inside Forge's free allowances (Flow 10) |
| **How it is checked** | `npm run ci` on every pull request ([guardrails](guardrails.md)), fakes and property tests ([0009](0009-testing.md)), Playwright on the development site ([feature map](../feature-map.md)), and a TLA+ model of the breakout flow checked by TLC ([flows/collab.md](flows/collab.md)) |

### The safeguards

Each safeguard is enforced in code, not left to the model.

| Safeguard | What it prevents | Where |
|---|---|---|
| **Separate lenses.** Each agent sees only its person's lens, led by their agent card and decision memory, plus the approved brief. | The same context producing the same blind spots | Flows 2, 3 |
| **Sealed first round.** Each position is stored before the other is visible, and the reveal happens exactly once. | Anchoring on whoever answers first | Flow 4 |
| **Mandatory cross-review.** Each agent must find gaps in the other's position, citing evidence; the panel shows who caught each gap. | The author's own blind spots | Flow 5 |
| **Crossing and holds.** A claim, gap, question or answer that cites an object the other person cannot read, or paraphrases one, is held until its owner shares or declines it. | Private data leaking to the other side | Flows 4, 5 |
| **Echo check.** Code flags two positions with the same stance on mostly the same evidence and switches the review round to devil's-advocate mode. | Silent convergence | Flow 4 |
| **Owner routing, dissent kept.** Each judgement call goes to the owner of its domain, and the decision carries both positions. | The wrong person, or nobody, deciding; false consensus | Flows 6, 7 |
| **Append-only log and "what this agent could see".** Every effect is logged once and never edited; each turn records the evidence that went into its prompt. | Agent behaviour nobody can check | Data model (`log_entry`, `turn`), Flow 9 |

## Request path and runtime split

How one request moves: a person presses **Start a breakout** on a work item. The resolver takes the acting account from Forge's context ([0003](0003-seats-identity.md)), reads that person's lens as them, led by their agent card, and calls `engine.openCollab`, which adds the decisions that person owned in earlier breakouts ([0013](0013-personal-context.md)). The engine checks the rules in the domain core, writes the collab and the lens to Forge SQL ([0002](0002-data-model-storage.md)), appends to the log and publishes a notice. From the brief approval on, the work that needs a model or Confluence is written as turns and pushed as one queue event per turn. Each turn runs in the turns worker, an async consumer ([0006](0006-collab-runtime.md)): it calls a free model ([0008](0008-ai-engine.md)) or writes the Confluence page, and hands the result back to an engine command. The panel never receives content in a notice. It re-reads through a resolver, which shows each viewer only what the sharing rules allow ([0004](0004-sharing-rules.md)).

The split that the rest of this document follows:

- **Engine commands are fast.** They do SQL and pure rules only, so they fit a 25 s resolver and a ~20 s Rovo action ([0012](0012-category-bonus.md)).
- **Slow input and output runs in the worker**: model calls and Confluence writes. The worker gets retries, a 900 s limit and at-least-once delivery.
- **Each person's data is read while that person is present, as them.** A lens read and its visibility check take a few seconds in that person's own resolver call or Rovo action, so the app needs no offline impersonation, no lens read in anyone's absence and no admin rights.
- **The domain core decides; adapters only carry.** Citations, sharing, the reveal, echo, routing and the prompt budget are pure functions, tested without Forge ([0009](0009-testing.md)).
- **The engine and worker see only ports**: `CollabStore`, `TurnQueue`, `Notifier`, `Clock`, `LensSource`, `ModelAdapter`, `DecisionPublisher`. The Forge adapters, the test fakes and the baseline harness each plug in their own.

## Modules

One Forge app in module folders, each with one `index.ts` ([0007](0007-repo-layout.md)). dependency-cruiser enforces the import column in `npm run ci` ([guardrails](guardrails.md)).

The two developers work in parallel on separate tracks and meet only at the contract. D1 owns the rules and the machinery: the domain core, the engine and its state machine, storage, lenses, the model routes and the formal check. D2, the creative developer, owns what people see and the story: the screens, the three scenarios and their recorded runs, the Confluence page, the Rovo agent and skill, and the baseline comparison. PR-0 fixes the contract both build against: the domain types, the ports, the engine's command and view-model interface (`EngineApi`, `PanelView`), the scenario file format, the fakes, and a manifest that declares every module up front, so neither track needs the other's code or a conversation to proceed.

| Folder | Owns | May import | Owner |
|---|---|---|---|
| `src/domain` | All types (Collab, Seat, EvidenceObject with its kinds, `card` and `memory` included, Position, Review, Gap, Ask, Hold, Decision, LogEntry, Turn) and the `PanelView` view models; the `VisibleView` branded type and `visibleSet()`, its only constructor; the phase table and `plan(state)`, which says which turns and phase change come next; `checkCitations`, `sharedReaders`, `crossing` (share, hold), `echo` (stance and citation Jaccard), `paraphraseOverlap`, `routeOwner`, `budgetPrompt`; hand-written parsers and JSON schemas for model output. | nothing | D1 |
| `src/engine` | The commands (`openCollab`, `acceptInvite`, `declineInvite`, `withdraw`, `approveBrief`, `submitPosition`, `submitReview`, `submitAnswer`, `share`, `decline`, `decide`, `reassign`, `reopen`, `recordPublished`, `retryTurn`, `openReplay`) and the read queries, including `agentView` (the object ids that went into one turn's prompt, shown only as the viewer may see them); the port interfaces; `ensureFollowUps`; the per-site daily budget; decision memory, which `openCollab` and `acceptInvite` add to each seat's lens from the store and, for a persona, from the seeded history the composition root hands in (Flow 2). | domain, log | D1 |
| `src/turns` | The queue consumer: claims a turn, runs it by kind (position, review, answer, publish), builds prompts from a `VisibleView` only, calls the ports, hands results to the engine. Also the Forge `TurnQueue` adapter, which pushes every turn with one concurrency key per install at limit 2; the consumer's `timeoutSeconds` in the manifest is set from the measured model call. | domain, engine, log | D1 |
| `src/store` | `CollabStore` on Forge SQL, the migrations, and the memory query (a person's or persona's most recent decided decisions in closed, non-replayed collabs); the only importer of `@forge/sql`. | domain, log | D1 |
| `src/lens` | `LensSource`: `PersonaLensSource` (seeded, tagged objects read as the app, readers from the tags) and `AccountLensSource` (read as the present user with `asUser()`), plus `readableBy`: which of the other seat's objects the present user can read, by one JQL `key in` and one CQL `id in` search. Three entry functions, `readForOpen`, `readForAccept` and `readForApprove`, do the reads each moment of Flow 2 needs, so the resolvers and the Rovo actions call one function each. Each read starts with the person's agent card (one CQL search as them; a persona's card is a seeded, tagged page). A comment's readers are its work item's, unless the comment has a role or group `visibility` restriction, in which case only its own seat reads it. | domain, log | D1 |
| `src/model` | `ModelAdapter` with three routes: Cloudflare, Groq, replay (recorded replies that `src/index.ts` hands in from `src/seed`), the check sets in `check-sets/` (recorded replies that make a live check's case happen), and a one-token ping per route for the setup report. Rate-limit and quota handling, usage counts; the only module that calls a model provider. | domain, log | D1 |
| `src/notify` | `Notifier` (`publishGlobal` with a signed token) and the viewer's subscribe token; the only importer of `@forge/realtime`. | domain, log | D2 |
| `src/confluence` | `DecisionPublisher`: creates or updates the decision page and links it from the work item. | domain, log | D2 |
| `src/seed` | The three scenarios as data (objects, personas, each persona's agent card page and seeded history of past decisions, readers, the answer key of planted gaps), site setup through REST (idempotent), the connectivity report, the recorded replies that `src/index.ts` hands to the replay route. | domain, log | D2 |
| `src/resolvers` | UI resolvers: per-viewer view models, commands with the acting account from context (reading the present person's lens before `openCollab`, `acceptInvite` and `approveBrief`), the admin setup call, which adds the model routes' ping to the seed's connectivity report. | domain, engine, lens, model, notify, seed, log | D2 |
| `src/rovo` | Rovo actions: start a breakout, read its phase, list decisions waiting on me. Each answers in well under 20 s. | domain, engine, lens, log | D2 |
| `src/frontend` | UI Kit screens: the issue panel and the admin page. | `@forge/react`, `@forge/bridge`, and type-only imports of the `PanelView` view models from `domain` | D2 |
| `src/log` | The app logger, which drops evidence text and prompts; the only `console` user. | nothing | D1 |
| `src/testing` | Fakes: in-memory store, inline queue, scripted model, fixture lenses, fixed clock, and `FakeEngine`, which returns a scripted `PanelView` for every phase so the screens and resolvers can be built before the engine exists. Used by tests and the harness. PR-0's composition root wires `FakeEngine` so the screens can be deployed from day 2; the PR that wires the real engine removes it and adds the rule that `src/index.ts` never imports `src/testing`. | domain, engine | D1 |
| `src/index.ts` | The composition root: wires the Forge adapters into the engine and worker, hands the scenarios' seeded history to the engine and their recorded replies to the replay route, exports the Forge handlers. | everything except `testing` | D1 |
| `skills/breakout-bubble/` | The `rovo:skill`: `SKILL.md` with the protocol rules and `references/`. Forge requires this layout, so the docs guardrail allows it. | n/a | D2 |
| `baseline/` | The comparison harness, a Node CLI run outside Forge (Flows 11). | domain, engine, turns, model, seed, testing | D2 |

## Data model

Forge SQL allows one statement per call, no foreign keys and no multi-statement transactions. So every command is a short series of single statements that are each safe to repeat: inserts with deterministic keys (`INSERT IGNORE`), one conditional `UPDATE` of the collab's phase and version, a log append, then the notice. Only `src/store` touches these tables, and only the engine calls the store's write methods.

| Table | Fields | Notes |
|---|---|---|
| `collab` | id, work_item_key, active_key, kind (demo, real), scenario_id (demo only), replayed (bool), initiator_seat, assignee_account_id, assignee_display_name (the work item's assignee at open, or NULL; `routeOwner`'s fallback), phase, version, echo (bool), revealed_at, closed_at, page_id, page_version, reopen_decision_id, reopen_reason, created_at | `version` rises by one on every phase change; notices carry it. `active_key` is the work item plus the sorted pair of seats from open to the first close, and `NULL` after it; it is unique, so two people opening the same breakout at once, or a retried Rovo action, get the same collab. A reopen does not take it back, so a reopened collab never clashes with a newer breakout on the same work item. `reopen_decision_id` names the decision being reopened (Flow 7). |
| `seat` | collab_id, seat (A, B), kind (persona, account; `mcp` with the stretch MCP seat), persona, account_id, display_name, domain (product, backend, ...), card_status (present, missing, no_confluence; NULL until the seat's lens is read) | Key (collab_id, seat). |
| `evidence` | collab_id, seat, object_id, seed_key (a seeded object's key from its tag, NULL on a real collab), kind, title, excerpt, source_url, linked_to_work_item (bool), restricted (bool), parent_work_item_key (a comment's issue), readers (JSON), fetched_at | The lens read for this collab; the replay route maps a recorded reply's `seed:<seedKey>` citations to `object_id` through `seed_key`; `kind` is `work_item`, `comment`, `page`, `card` or `memory`, and `object_id` is `jira:KEY`, `jira-comment:ID` or `confluence:ID`, or for a memory item without a page `decision:ID` or, for seeded history, `history:KEY`. A memory item and a linked page with the same id are stored once, as memory. `readers` says whether each seat can read the object: the owner always, the other seat as checked while that person was present. A comment with a `visibility` restriction is readable by its own seat only, so it never crosses. |
| `brief_item` | collab_id, object_id, status (proposed, removed, approved, withheld) | Built in code from the initiator's lens. |
| `turn` | id, collab_id, seat, kind (position, review, answer, publish), status (queued, running, done, failed, waiting_quota), attempts, lease_until, lease_token, route, tokens_in, tokens_out, object_ids, error_code, waiting_since | The outbox. The id is deterministic, as in `c42:review:B:1`, so a repeated enqueue is a no-op; a publish turn's id also carries the collab version at which recording began, as in `c42:publish:7`, so recording after a reopen gets a new turn. `attempts` counts model calls that returned output, valid or not. `lease_token` is new on every claim, and every later write by that consumer includes it, so a consumer whose lease expired cannot change a newer attempt (Flow 9). `object_ids` lists the evidence that went into the prompt after trimming; the panel's "what this agent could see" view reads it. |
| `position` | collab_id, seat, stance, claims (JSON: id, text, citations), sealed_at, turn_id | Key (collab_id, seat); insert only, so a sealed position never changes. `position` is a reserved word in Forge SQL (TiDB), so `src/store` quotes the table name with backticks in every statement. |
| `review` | collab_id, seat, body (JSON: gaps and asks as the model returned them, parsed), submitted_at, turn_id | Key (collab_id, seat); insert only. The gap and ask rows are derived from it, so one model reply is the only source of a seat's review (Flow 5). |
| `gap` | id, collab_id, raised_by, target_claim, text, citations, severity, needs_judgement, status (open, agreed, dismissed), dismissed_reason | The id is the review plus the gap's index, as in `c42:gap:A:0`. "Caught by" is `raised_by`. |
| `ask` | id, collab_id, from_seat, to_seat, gap_id, question, status (open, answered, expired, withheld), answer, citations | The id is the review plus the ask's index. At most two per side. `withheld`: the question, or the gap it asks about, failed crossing, so it is never sent (Flow 5). |
| `hold` | collab_id, item_kind (claim, gap, answer), item_id, seat, status (held, shared, declined, expired), changed_at | Key (collab_id, item_kind, item_id). One row for each item that crossing held; `seat` is the owner who decides. Share, decline and expiry are conditional updates from `held`, so an item crosses only from `shared`. Crossing fails closed: every view and prompt recomputes `crossing` from the stored item and evidence, and shows the other side an item only when `crossing` shares it or its `hold` row is `shared`, so an item whose `hold` row is not yet written (a crash or a read between the two statements) stays withheld; `plan(state)` inserts any missing `hold` row. |
| `decision` | id, collab_id, title, owner (seat or account), gap_ids, positions (JSON: A, B), status (open, decided, reopened), choice (A, B, own), own_text, reassigned_from, decided_by, decided_at, decided_version, reopen_reason | The id comes from what it decides, so resolving twice makes no copy. `decided_version` is the collab's version at the decision; after a reopen, recording waits until the reopened decision is decided at the collab's current version (Flow 7). |
| `log_entry` | id (auto-increment), collab_id, at, actor, effect (invite, accept, decline, withdraw, read, share, hold, expire, ask, answer, decide, reassign, reopen, reveal, echo, turn), object_ids, ref_id, effect_key | Unique (collab_id, effect_key), the only unique key besides `id`, so `INSERT IGNORE` skips only a repeated effect and two parallel appends never collide. Listed in order of `at`, then `id`. The store has no update or delete for it. |
| `site_usage` | day (UTC), collabs_started, tokens_in, tokens_out, by_route (JSON) | The per-site daily budget. |

A breakout uses a few hundred rows at most; a development install allows 128 MiB.

Migrations run through `migrationRunner` in a 900 s async consumer, with idempotent DDL. `avi:forge:installed:app` and `avi:forge:upgraded:app` trigger it, but the upgrade event fires on major versions only, so a minor deploy that adds a table would never apply it; an hourly scheduled trigger therefore pushes the same migration event, and a run with nothing pending changes nothing.

## Flows

### Breakout lifecycle

The phases one breakout moves through. Only the engine changes a phase, each time with one conditional update on the collab's current phase, so two parallel attempts make one change. The checked state chart, with the turns, leases and faults it was checked under, is in [flows/collab.md](flows/collab.md).

```mermaid
stateDiagram-v2
  state "invited · waiting for the invitee" as invited
  state "declined" as declined
  state "withdrawn" as withdrawn
  state "briefing · initiator trims the brief" as briefing
  state "sealing · two position turns" as sealing
  state "reviewing · two review turns, asks and answers" as reviewing
  state "escalated · decisions with their owners" as escalated
  state "recording · publish turn writes the page" as recording
  state "closed" as closed

  [*] --> invited: real breakout opened
  [*] --> briefing: demo breakout opened
  invited --> briefing: invitee accepts
  invited --> declined: invitee declines
  invited --> withdrawn: initiator withdraws
  briefing --> sealing: initiator approves the brief
  sealing --> reviewing: both positions sealed, reveal runs once
  reviewing --> escalated: judgement calls remain
  reviewing --> recording: nothing needs deciding
  escalated --> recording: every decision decided
  recording --> closed: page recorded, or skipped without Confluence
  closed --> escalated: I disagree reopens one decision
  declined --> [*]
  withdrawn --> [*]
  closed --> [*]

  note right of reviewing
    The reveal also sets the echo flag.
    With echo, the review round runs
    in devil's-advocate mode.
  end note
```

Every phase change bumps the collab's `version`, which the content-free notices carry. Items still held at close expire and never cross (Flow 7).

### 1. Site setup (`site-setup`)

An admin opens the Breakout Bubble admin page and presses **Set up demo**. The seed module creates, through REST as the app, the three scenarios' work items and Confluence pages ([0011](0011-demo-scenarios.md)). It tags each object with an entity property naming its persona and readers, including one private object per persona, so a judge meets a held item ([0004](0004-sharing-rules.md)). Each object has a stable seed key and the seeder searches before it creates, so a second run changes nothing. The page then reports whether Confluence is connected and whether each model route answers a one-token ping.

### 2. Start a breakout and gather the lenses (`collab-panel`, `personal-lens`)

Each lens is read while its person is present, in their own resolver call or Rovo action, so nobody's data is read in their absence ([0003](0003-seats-identity.md)).

1. On a work item's panel the person picks the other seat: Sam or Alex for a demo collab, or a real account for a real collab. The engine refuses when the site's daily budget is spent. Starting a breakout is the initiator's consent for this breakout.
2. **Demo collab.** The open resolver reads both persona lenses as the app (a JQL and a CQL search for each persona's tagged objects; readers come from the tags), and `openCollab` stores the collab, its seats and both lenses in `evidence`. The phase becomes `briefing`.
3. **Real collab.** The open resolver reads the initiator's lens as the initiator, and `openCollab` stores it with the collab in phase `invited`. The invitee sees the invitation on the panel or in Rovo and accepts or declines; the initiator may withdraw. Declined and withdrawn are end states.
4. **Accept.** The accept resolver, running as the invitee, reads the invitee's lens and checks which of the initiator's objects the invitee can read (one JQL `key in (...)` and one CQL `id in (...)` search as the invitee). `acceptInvite` stores both, and the phase becomes `briefing`. Accepting is the invitee's consent for this breakout only; the next breakout asks again.
5. **Approve.** When the initiator approves the brief (Flow 3), the same check runs as the initiator over the invitee's objects, so every object's readers are known before any position is written.

Each lens starts with two kinds of personal context, so an agent argues from its person's goals and record and not only from what the site holds, where two real lenses can overlap heavily ([0013](0013-personal-context.md)):

- **Agent card.** The person's own Confluence page labelled `breakout-bubble-card`, giving their role, priorities, constraints and direction. Each lens read finds it with one CQL search as the person (`type = page and label = "breakout-bubble-card" and creator = currentUser()`, newest first, one page) and stores it first, as evidence of kind `card` with an excerpt of at most 1,500 characters. A persona's card is a seeded page tagged for that persona only. The card's readers are checked like any page's, so a card restricted to its owner is held whenever a claim cites it, and its owner can share it. Without Confluence, or without such a page, the seat has no card, and the panel says which.
- **Decision memory.** The seat's three most recent decisions: those this person or persona owned and decided in closed, non-replayed collabs, from the store, plus for a persona the seeded history in its scenario data, which the composition root hands to the engine. `openCollab` adds them for the seats it reads and `acceptInvite` for the invitee, as evidence of kind `memory`, each holding the decision's title, its outcome (the chosen stance, or the owner's own text), a reason (the owner's own text, or the chosen position's first claim that crossed) and a link. Its id is the earlier collab's decision page (`confluence:ID`) when there is one, so for a real seat the readers checks of steps 4 and 5 cover it unchanged; otherwise it is `decision:ID`, or `history:KEY` for seeded history. A persona seat's memory items, and those without a page, take their readers from the earlier collab's participants. Memory reads only the app's own records of the person's own decisions, while that person is present.

### 3. The brief (`brief`)

The brief is built in code, without a model call: the work item, then the initiator's objects linked to it (never the card or memory, which stay in their own seat's lens), ranked by link, mention and shared keywords, eight at most. An item whose readers do not include both people is shown as **withheld**. The initiator removes items and approves. Removed items never enter either prompt: `visibleSet()` builds the shared part of each view from approved items only, and drops every removed object from both seats' own lenses too, since an item the initiator proposes always comes from their own lens and may also be in the invitee's.

### 4. Sealed round and reveal (`sealed-round`, `echo-check`)

The state chart and its checked rules are in [flows/collab.md](flows/collab.md).

1. `approveBrief` moves the phase to `sealing` and queues two **position turns**.
2. Each position turn builds its prompt from `visibleSet(collab, seat)`: the seat's own lens plus the approved brief, without removed items, never the other side. The model must answer through a tool call with the position schema.
3. `submitPosition` parses the output and runs `checkCitations`. A citation outside the seat's visible set fails the turn's attempt. One retry carries the error back to the model; a second failure marks the turn failed. A valid position is inserted with `sealed_at`.
4. In the same command the engine tries the reveal: `UPDATE collab SET phase = 'reviewing', revealed_at = ?, echo = ?, version = version + 1 WHERE id = ? AND phase = 'sealing'`, run only when both positions exist. Two parallel submissions can both try; one updates one row, the other updates none, so the reveal happens once.
5. Before the reveal statement the domain checks for echo, a pure function of the two stored positions: same stance, and a citation Jaccard at or above 0.5. The flag is written by the reveal statement itself, so no crash can leave a revealed collab without it. With echo, the collab shows a warning and its review round runs in **devil's-advocate** mode, in which each agent must attack the shared stance from evidence outside the overlap. This costs no extra turns.
6. Revealed claims pass `crossing`. A claim citing an object the other person cannot read, or whose text overlaps the author's private excerpts above the threshold (the excerpts of every object in the author's lens the other person cannot read, the card and such memory items included), is held (a `hold` row): the other side sees it as withheld, and the author's owner can share or decline it. The `hold` rows are written after the reveal statement, and a redelivery finds the reveal already done, so the peer's view and prompts do not rely on them: crossing fails closed (see `hold` in the data model), and `ensureFollowUps` writes any `hold` row still missing.

### 5. Cross-review, asks and holds (`cross-review`, `ask-agent`)

1. Two **review turns** run in parallel. Each sees its own lens, the brief, its own position and the other side's shareable claims. Each returns gaps in the other's position, each citing evidence and marked `needs_judgement` or not, plus up to two asks.
2. `submitReview` first inserts the parsed reply as the seat's `review` row (insert only), then derives the gap and ask rows from that row with ids from their index, applies crossing to each gap and to each ask, and queues one **answer turn** per ask that crosses, for the other seat. An ask's question is model output from a lens the other person may not share, so it crosses like a claim: its text is checked against the asker's private excerpts, and an ask whose question overlaps them, or whose gap is held, is marked `withheld`, logged as `hold`, shown to the other side only as a withheld question and never sent to the other agent. A repeated delivery or a second attempt re-derives the same rows from the stored review, so a seat's gaps and asks always come from one model reply. Asks exist only after the reveal and are capped at two per side, so the sealed round stays independent and the quota stays bounded.
3. An answer turn sees the answering seat's lens, the brief, its own position and the question. `submitAnswer` stores the answer with a conditional update from `open`, then applies crossing to the stored answer, not to this consumer's reply, since a stale attempt may have stored a different one first. An answer that needs a private object is held (a `hold` row), and its owner is asked to share or decline on the panel. The person need not be present: the collab moves on, and the held answer waits. A share is logged and, as the panel says before it is pressed, cannot be recalled.
4. The asker gets no extra model turn. The answer is attached to the gap that asked it and appears on the decision card.

### 6. Resolve and route (`owner-decision`)

When both reviews are in and every answer turn has finished (done, failed or expired, a held answer included), `ensureFollowUps` resolves in code. Only gaps the other side can see take part: a gap still held, or declined, stays with its raiser, appears to the other side and on the page only as withheld, and becomes neither agreed nor a decision; if its owner shares it before close, it is shown on the decision card for information. Visible gaps without `needs_judgement` are recorded as agreed and keep their "caught by" badge. Each gap that needs judgement, and the stance itself when the two stances differ, becomes a decision carrying both positions. `routeOwner` maps the decision's domain to the seat whose domain it is (in the demo, product goes to Alex and back end to Sam). For a real seat with no matching domain it falls back to the work item's assignee, then to the initiator. The phase becomes `escalated`, or `recording` when nothing needs deciding. A share can land while two consumers resolve, so each decision is inserted only while the collab is still `reviewing` (`INSERT ... SELECT ... FROM collab WHERE id = ? AND phase = 'reviewing'`), and every move to `recording`, from `reviewing` or `escalated`, adds `AND NOT EXISTS` an undecided decision: a collab never reaches `recording` with an open decision.

### 7. Decide, record and reopen (`owner-decision`, `review-reopen`)

1. The owner picks position A, position B or writes their own. They may dismiss a gap with a reason or reassign the decision to the other participant. In a demo collab the account that opened it acts for both personas.
2. When every decision is decided, the engine queues a **publish turn** and the phase becomes `recording`. The worker creates the Confluence decision page with both positions, links to the cited objects (never excerpts), withheld claims shown only as withheld, and the decisions; it then adds a remote link on the work item. `recordPublished` stores the page id and closes the collab. The page title is fixed per collab (the work item key, its summary and the collab id), and the publish turn first looks the title up in the space and adopts a page it finds, so a crash or a client timeout after the create, or a redelivery, neither makes a second page nor fails on a title clash; the remote link's `globalId` is the collab id, so adding it again replaces it. A Confluence error carries no model output, so, like a provider error, it gives its attempt back (Flow 9). Without Confluence the collab closes with the decisions on the panel and says the page was skipped.
3. Afterwards the participant who did not decide may press **I disagree** with a reason. `reopen` first moves the collab back to `escalated`, bumps its version and stores which decision is reopened and why (`reopen_decision_id`, `reopen_reason`) in that one statement, then reopens that decision to its owner; after a crash between the two, `ensureFollowUps` finishes the second. So the collab is never closed with an open decision. Recording starts again when every decision is decided and the reopened one was decided at the collab's current version; the other decisions keep their earlier outcome. The re-decision updates the same page as a new version: the publish turn reads the page's current version, skips the write when the page already shows the collab's current version, and otherwise writes the next version, so a repeated delivery neither conflicts nor writes twice.
4. Items still held at close become `expired` (logged as `expire`); they never cross.

### 8. Rovo front door (`rovo-front-door`)

The Breakout Bubble Rovo agent has three actions: start a breakout on a work item (it reads the initiator's lens as them, calls `openCollab` and returns the link; the breakout then waits for the initiator to approve the brief on the panel, and for a real invitee to accept, which the reply says), read a breakout's phase, and list decisions waiting on me. The `rovo:skill` in `skills/breakout-bubble/` carries the protocol rules for other agents: separate-lens citations, echo flags and owner routing. Its only tools are the same actions. The manifest carries `app.rovo` from the first deploy.

### 9. Turn delivery: at least once, done once

A queue event carries only the collab id and the turn id. The consumer:

1. Loads the turn. If it is done, it runs `ensureFollowUps` and returns. A repeated delivery repeats only that idempotent step, never the model call.
2. Claims it: `UPDATE turn SET status = 'running', lease_until = ?, lease_token = ?, attempts = attempts + 1 WHERE id = ? AND attempts < 2 AND (status = 'queued' OR (status = 'running' AND lease_until < ?))`, with a fresh `lease_token`. If no row changes and the turn's lease has expired after its second attempt, a second conditional update marks it failed, unless its result is already stored, so no turn gets a third model call. When the result is stored, the consumer instead takes the lease without spending an attempt (`UPDATE turn SET lease_until = ?, lease_token = ? WHERE id = ? AND status = 'running' AND lease_until < ?`) and goes to step 3, which finds the result and skips the call. Otherwise another delivery holds the lease, and the consumer throws `InvocationError` with `retryAfter` set to the lease's remaining time. Every later write this consumer makes to the turn (release, fail, done) adds `AND lease_token = ?`, so once its lease has expired it cannot change a newer attempt.
3. Before calling the model it checks whether the turn's result is already stored, since an attempt whose lease expired may have saved it; if so it skips the call. Then it calls the engine command, which inserts the result idempotently, appends its log entry, and only then marks the turn done and runs `ensureFollowUps`.
4. `ensureFollowUps` asks the domain's `plan(state)` what should exist next: it appends any log entry the stored state implies but the log lacks (each has a deterministic `effect_key`, so a crash between a write and its log append is repaired on the next delivery), inserts the missing turns with `INSERT IGNORE`, applies the conditional phase change and pushes an event for every turn still queued. A crash anywhere leaves the event unacknowledged, Forge redelivers it, and the steps converge on the same end state. Pushing a turn twice is harmless, since step 2 lets only one delivery work.
5. An invalid model answer gets one retry. A rate-limit or provider error carries no output, so it does not use up an attempt: one fenced update puts the turn back to `queued` and gives the attempt back (`attempts = attempts - 1`), and the consumer retries after the provider's reset time. When both routes report their daily quota spent, the turn goes to `waiting_quota` with `waiting_since`. After two attempts with invalid output the turn is marked failed, and the panel offers **Retry**. `retryTurn` resets the attempts with a conditional update from `failed`, and a Retry takes one of the site's daily breakout starts, so Retry stays inside the per-site bound (Flow 10); when the day's starts are spent, the panel says Retry is available after 00:00 UTC.
6. A resolver command has no queue behind it. Every command, repeated after its phase has already moved, runs `ensureFollowUps` instead of failing, so the person's retry repairs a crash. The panel's re-read also runs it when a turn has sat queued for over a minute, so a lost push is re-sent, and when a turn has waited for quota since a UTC day that has ended: `ensureFollowUps` sets it back to `queued` and pushes it, so a breakout paused by the quota resumes the next time someone opens it after 00:00 UTC. Because a lost push or an ended quota wait must not depend on someone opening the panel, an hourly scheduled trigger (`turns-sweep-hourly`, handler `sweepTurns`) also runs the sweep: it finds every breakout in `sealing`, `reviewing`, `escalated` or `recording` and runs `ensureFollowUps` on each one whose stored state plans a step. A lost push is then re-sent within the hour, and a breakout paused by the quota resumes at the first sweep after 00:00 UTC, even when nobody reads its panel. A breakout with nothing planned is skipped, so a sweep with nothing to repair changes nothing.

### 10. Model calls, the prompt budget and the free quota (`model-adapter`)

**Routes.** Cloudflare Workers AI `gpt-oss-120b` first, Groq `gpt-oss-120b` on failure or quota, and **replay**, which returns the scenario's recorded replies, handed in by the composition root from `src/seed` (the tests' scripted model is a separate fake in `src/testing`). Reasoning effort is low, output goes through a tool call with a JSON schema, and the domain parses it.

**Check sets.** A live check that needs a given model output, such as a gap or an answer citing a private object, an echo or two decisions, cannot count on a free model to produce it, so a failed run would not show a fault and a passed one might not recur. The development install may therefore set the `REPLAY_SET` environment variable to name a check set in `src/model/check-sets/`: recorded replies for scenario 1 that produce the case, each keyed to the turn kind, seat and prompt mode it answers, so a turn built in the wrong mode (a normal review after an echo, say) finds no reply and fails. Every turn then runs on the replay route with that set, while the citation, sharing and echo checks run in code as always, so the check proves the code rather than the model's luck. The setup report names an active check set, and the submission checklist confirms that none is set where judges install.

**Prompt budget per turn.** Groq's free tier allows 8,000 tokens per minute per organisation, so one call must fit well inside it. `budgetPrompt` estimates tokens as characters divided by three, which overcounts, and drops the lowest-ranked lens objects, then the oldest memory items, until the prompt fits. It never trims the protocol, the brief or the card.

| Part | Cap (tokens) |
|---|---|
| Protocol rules and output schema | 900 |
| Brief: the work item and up to 8 approved items, each an id, a title and a 300-character excerpt (9 x about 380 characters / 3) | 1,200 |
| Own lens: the card (at most 500), up to three memory items (at most 400 together), then ranked objects, each a title and an excerpt of at most 600 characters | 1,900 |
| Revealed material: the other side's shareable claims and the seat's own position, or the question | 1,000 |
| **Prompt** | **5,000** |
| Output, `max_completion_tokens`, reasoning included | 1,500 |
| **Per call** | **6,500** |

A breakout spends about 34k tokens on a typical run (2 positions, 2 reviews, 2 answers), inside the 40k per breakout that the baseline plan assumes (Flow 11). Positions and reviews always run: 4 calls of at most 6.5k, 8 with retries, so 26k to 52k. Answer turns check a ceiling of 50k tokens per breakout when they are claimed: once it is spent, the remaining asks expire and the breakout resolves with what it has. With two answers in flight, each with a retry, one breakout spends at most about 76k before any **Retry**. A Retry reruns one failed turn, at most two calls or 13k, and takes one of the site's 3 starts a day (Flow 9), so the cap bounds what one site takes from the shared quota at about 3 x 76k, 228k, a day.

**What is kept, and what the providers see.** The model's reasoning text is discarded and prompts are never stored or logged; only the parsed output and the turn's `object_ids` are kept. Each prompt does reach the provider in plain text. Cloudflare states it neither trains on nor retains prompts; Groq does not train on them but may log them for up to 30 days. The write-up says so plainly, and it is why a real person's lens is read only after they accept the breakout.

**Rate and quota.** Model turns push with a concurrency key of 2 per install, so the two sealed turns run in parallel on Cloudflare; the key cannot be per provider, because a turn's route is chosen when it calls. On Groq two 6.5k calls do not fit in one minute's 8,000 tokens, so the second gets a 429, gives its attempt back and retries after `x-ratelimit-reset-tokens` (Flow 9): turns on Groq run about one a minute and never fail for it. Every turn's tokens go to `site_usage`. A site may start 3 breakouts per UTC day (an environment variable). When both routes report their daily quota spent, the turn goes to `waiting_quota`, the panel says the free quota resets at 00:00 UTC, and the breakout resumes after it (Flow 9). On a demo collab it also offers **Watch a recorded run**: `openReplay` opens a separate demo collab with `replayed` set, which takes no `active_key` and whose id derives from the waiting collab's, so a second press returns the same replay, and runs every turn on the replay route, so the scenario's recorded replies go through the same engine, every citation, sharing and echo check still runs live in code, no provider is called, and the run is labelled as replayed. The shared free quota is about 230k to 310k tokens a day on Cloudflare (10,000 neurons) and 200k on Groq, so about 10 to 12 breakouts a day across all judges.

**Forge's own allowances.** Model calls go through egress, which Forge does not bill, though the time a function waits counts as compute (200,000 GB-seconds a month free). With one hourly migration trigger (about 720 runs a month) and a panel re-read of about six `SELECT`s, a breakout uses a few hundred SQL requests, far inside the 100,000 a month free.

### 11. The baseline harness (`baseline`)

The harness settles how Breakout Bubble compares with one agent given both lenses without spending the judges' quota. It runs **outside Forge**, as a Node CLI in `baseline/`:

- It wires the real `engine`, `turns` and `model` modules to the in-memory store, the inline queue and fixture lenses built from the seed scenarios, so the protocol and checks are the ones the app runs. The fixture lenses carry each persona's card and the engine adds its seeded history, so the single agent, given both lenses, gets both cards and both memories, as the two seats do between them.
- It uses a developer's own free Cloudflare and Groq keys from a local `.env` (ignored by git and scanned by gitleaks), never the app's keys, so the shared quota is untouched. Groq's terms forbid getting around its free limits, so nobody creates extra accounts for more quota; the runs are spread over days instead.
- Each scenario has an answer key: the planted gaps, each tied to evidence IDs only one persona's lens holds. A gap counts as caught when its citations include a planted gap's evidence ID. Scoring is code, no model.
- The plan is 3 scenarios times 5 runs per arm: about 15 x 40k for Breakout Bubble plus 15 x 10k for the single agent, about 750k tokens, which is two to three days on one developer's free keys. The single agent always runs on Cloudflare, since both lenses do not fit under Groq's per-minute limit.
- Results go to `baseline/results/*.json` with model, route, date and token counts; the write-up reports them as measured, including runs where the single agent did as well. The app shows the measured table on demo collabs and runs no baseline itself.

### 12. Stretch features

`teamwork-graph-lens` (built in PR-19) adds `TeamworkGraphLensSource`, which wraps `AccountLensSource` for a real account's lens: the graph finds the ids of up to 10 nearby objects and REST reads them as the user, and it falls back to REST alone when `TWG_LENS_QUERY_KEY` is unset or the query fails. Its scopes `read:graph:issue:jira` and `read:graph:page:confluence` need an org admin's approval. `assignable-agent` needs a `rovo:agentConnector`, whose transport is a Forge Remote endpoint rather than a Forge function, so it needs an outside host, which the $0 budget and the egress guardrail rule out; it stays on the roadmap unless the owner approves a host ([0005](0005-scope-order.md)), so PR-22 is skipped. `mcp-seat` adds a seat kind `mcp`: `approveBrief` queues no position turn for it, the outside client reads its `VisibleView` and calls the same `submitPosition` through `rovo:mcp` tools, so the citation check is unchanged. It is in progress (PR-20 engine, PR-21 tool handlers).

## Terms

- **Breakout**: the product's name for one collab, a discussion between two people's agents about one work item.
- **Phase**: where a breakout stands: `invited`, `briefing`, `sealing`, `reviewing`, `escalated`, `recording`, or one of the end states `closed`, `declined` and `withdrawn` (see Breakout lifecycle).
- **Persona**: a seeded demo person, Alex (product manager) or Sam (back-end lead), the same pair in all three scenarios ([0011](0011-demo-scenarios.md)).
- **Seat**: one side of a collab. A persona seat (Alex or Sam) reads seeded objects; a real seat reads as a real account.
- **Accept**: a real invitee's consent to one breakout. Their lens is read at that moment, as them.
- **Lens**: the evidence one seat's agent may read: the person's agent card, their decision memory and a snapshot of Jira and Confluence objects, each with its readers.
- **Agent card**: a Confluence page a person writes for their own agent, stating their role, priorities, constraints and direction.
- **Decision memory**: the decisions a person owned in earlier breakouts, which their agent sees as evidence.
- **Visible set / `VisibleView`**: exactly what one agent may see at one step. Only `visibleSet()` can make one, so a prompt cannot include anything else.
- **Brief**: the items the initiator agrees to share with both agents.
- **Sealed position**: an agent's answer written before it sees the other's, stored once and never changed.
- **Reveal**: the single moment both positions become visible to the other side.
- **Gap**: a weakness one agent finds in the other's position, with evidence.
- **Ask**: one agent's question to the other after the reveal.
- **Crossing / held**: anything that moves from one side to the other crosses. It must cite only objects both people can read, otherwise it is held until its owner shares or declines it; an item still held at close expires.
- **Lease token**: a value new on every claim of a turn; a consumer's writes count only while the turn still carries its token (also called fencing).
- **Echo**: both positions take the same stance on mostly the same evidence, a sign of silent convergence.
- **Turn**: one unit of work for one seat (position, review, answer or publish), run as one queue event.
- **Lease**: a short claim on a turn, so a repeated delivery waits instead of calling the model twice.
- **At-least-once delivery**: the queue may deliver an event more than once, so each step must give the same result when repeated (idempotent).
- **Outbox**: the `turn` table, which records the work to do before any event is pushed, so no work is lost if a push fails.
- **Port / adapter**: a port is an interface the engine needs, such as `ModelAdapter`; an adapter implements it for Forge, for tests or for the harness.
- **Route**: one way to reach a model: Cloudflare, Groq or replay.
- **Replay**: a run that feeds recorded model replies through the real engine, labelled as replayed.
- **Egress**: outbound calls from a Forge function to an outside service, declared in the manifest.
- **Neuron**: Cloudflare's unit for its free daily allowance.
- **TPM / TPD**: tokens per minute and per day, the free-tier rate limits.
- **TLA+ / TLC**: a language for describing a system as states and steps, and the tool that checks every reachable state against the rules.
