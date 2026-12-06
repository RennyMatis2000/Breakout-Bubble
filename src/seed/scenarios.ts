import type { Scenario } from '../domain';

const settingsSync: Scenario = {
  id: 'settings-sync',
  title: 'Settings sync',
  question:
    'Should we ship sidebar settings sync behind an opt-in beta flag in this release, or hold it until a conflict policy and load test are complete?',
  personas: {
    alex: {
      displayName: 'Alex',
      role: 'Product manager',
      domain: 'product',
      card: {
        seedKey: 'sync-alex-card',
        title: "Alex's agent card",
        body: 'Role: Product manager. Priorities: deliver committed Q4 pilot milestones on schedule, keep visible preferences predictable, and deliver incrementally through reversible toggles. Constraints: enterprise pilots expect an opt-in beta cohort this quarter; avoid silent data loss that hurts trust. Direction: prefer scoped opt-in rollouts with clear guardrails over multi-sprint deferrals.',
      },
      history: [
        {
          seedKey: 'sync-alex-hist-offline',
          title: 'Ship offline mode behind a flag',
          workItemSeedKey: 'sync-1',
          participants: ['alex', 'sam'],
          owner: 'alex',
          outcome: 'Ship behind an opt-in beta flag with a 10% cap',
          reason: 'Beta flags let pilot teams validate UX while limiting blast radius.',
          decidedAt: '2026-10-14T02:00:00.000Z',
        },
        {
          seedKey: 'sync-alex-hist-pricing',
          title: 'Keep enterprise beta commitments on schedule',
          workItemSeedKey: 'sync-1',
          participants: ['alex', 'Jordan'],
          owner: 'alex',
          outcome: 'Deliver committed pilot milestones inside the quarter',
          reason: 'Two Q3 renewals cited missed target dates as their main frustration.',
          decidedAt: '2026-11-03T04:30:00.000Z',
        },
      ],
    },
    sam: {
      displayName: 'Sam',
      role: 'Back-end lead',
      domain: 'backend',
      card: {
        seedKey: 'sync-sam-card',
        title: "Sam's agent card",
        body: 'Role: Back-end lead. Priorities: zero silent state corruption, steady write throughput on the user-preferences database, and clean operational recovery. Constraints: preferences share a primary cluster with auth sessions and cannot absorb unthrottled polling bursts. Direction: defer new write paths until deterministic conflict rules and peak benchmarks pass.',
      },
      history: [
        {
          seedKey: 'sync-sam-hist-ratelimit',
          title: 'Rate-limit client sync writes per account',
          workItemSeedKey: 'sync-load-ticket',
          participants: ['alex', 'sam'],
          owner: 'sam',
          outcome: 'Require per-account write caps before enabling sync',
          reason: 'Unbounded client retries doubled p99 latency during last quarter tests.',
          decidedAt: '2026-10-21T05:15:00.000Z',
        },
        {
          seedKey: 'sync-sam-hist-dbsplit',
          title: 'Defer splitting preferences from core database',
          workItemSeedKey: 'sync-load-ticket',
          participants: ['sam', 'Priya'],
          owner: 'sam',
          outcome: 'Keep preferences on the primary cluster until Q2',
          reason: 'Infra freeze leaves narrow headroom for heavy write traffic on primary.',
          decidedAt: '2026-11-12T01:45:00.000Z',
        },
      ],
    },
  },
  workItem: {
    seedKey: 'sync-1',
    summary: 'Sync sidebar settings across devices',
    description:
      'Users expect collapsed panels, pinned filters, and sidebar order to follow them across desktop and laptop sessions. Customers asked for sync in this release, behind an opt-in flag, while leaving the rollout plan open until a load test of the sync endpoint and a conflict policy are reviewed.',
    issueType: 'Story',
  },
  objects: [
    {
      kind: 'page',
      seedKey: 'sync-prd',
      persona: 'alex',
      readers: ['alex', 'sam'],
      title: 'Settings sync: product requirements',
      body: 'Scope covers sidebar collapse state, pinned views, and sort order across desktop browsers. Targets an opt-in beta flag with a 10% tenant cap for early cohorts; multi-device conflict handling is still listed as TBD with engineering.',
      linkedToWorkItem: true,
    },
    {
      kind: 'page',
      seedKey: 'sync-enterprise-commit',
      persona: 'alex',
      readers: ['alex', 'sam'],
      title: 'Q4 enterprise pilot commitments',
      body: 'Northstar and Acme enrolled in the Q4 pilot cohort specifically to evaluate cross-device sidebar preferences. Both teams accepted an opt-in beta badge and a 10% seat cap provided initial access begins within the current cycle.',
      linkedToWorkItem: false,
    },
    {
      kind: 'page',
      seedKey: 'sync-retro-private',
      persona: 'alex',
      readers: ['alex'],
      title: 'Q3 incidents retro (PM notes)',
      body: 'Two autumn support escalations came from silent browser-tab overwrites; desk staff logged 41 high-severity tickets before a warning banner landed.',
      linkedToWorkItem: false,
    },
    {
      kind: 'page',
      seedKey: 'sync-conflict-notes',
      persona: 'sam',
      readers: ['alex', 'sam'],
      title: 'Sync conflict policy notes',
      body: 'Draft architecture notes show naive last-write-wins overwrites concurrent edits from two open machines without prompt or undo history. No deterministic merge strategy or conflict toast has been approved yet.',
      linkedToWorkItem: true,
    },
    {
      kind: 'work_item',
      seedKey: 'sync-load-ticket',
      persona: 'sam',
      readers: ['alex', 'sam'],
      summary: 'Settings endpoint load test',
      description:
        'Benchmark of /api/preferences records write-queue saturation at 180 req/s. The current 30-second background polling loop across open tabs projects 260 req/s at morning login peak.',
      linkedToWorkItem: true,
    },
    {
      kind: 'comment',
      seedKey: 'sync-load-comment',
      persona: 'sam',
      readers: ['alex', 'sam'],
      onIssue: 'sync-load-ticket',
      body: 'Switching to on-change debouncing with exponential backoff lowers projected peak traffic from 260 req/s to 45 req/s, though that client patch is still unbuilt.',
      restricted: false,
    },
    {
      kind: 'page',
      seedKey: 'sync-cost',
      persona: 'sam',
      readers: ['sam'],
      title: 'Sync storage cost sheet',
      body: 'Private finance worksheet: unthrottled snapshot retention adds 14,800 USD per quarter above budget for replica disks. SRE also noted sustained write surges over 200 req/s stall auth-session replication by 4 seconds.',
      linkedToWorkItem: false,
    },
  ],
  plantedGaps: [
    {
      id: 'sync-gap-conflict',
      description:
        'Last-write-wins silently overwrites concurrent edits across devices with no merge policy or undo.',
      evidence: ['sync-conflict-notes'],
      heldBy: 'sam',
    },
    {
      id: 'sync-gap-load',
      description:
        'Unthrottled 30-second polling projects 260 req/s above the 180 req/s ceiling, and debouncing is not written yet.',
      evidence: ['sync-load-ticket', 'sync-load-comment'],
      heldBy: 'sam',
    },
    {
      id: 'sync-gap-cost',
      description:
        'Snapshot retention exceeds quarterly budget by 14,800 USD and sustained writes stall auth-session replication.',
      evidence: ['sync-cost'],
      heldBy: 'sam',
    },
    {
      id: 'sync-gap-enterprise',
      description:
        'Deferring past this cycle misses the Q4 pilot commitment for Northstar and Acme, who accept an opt-in beta badge.',
      evidence: ['sync-enterprise-commit'],
      heldBy: 'alex',
    },
    {
      id: 'sync-gap-retro',
      description:
        'Prior silent browser-tab overwrites triggered 41 high-severity support tickets in Q3.',
      evidence: ['sync-retro-private'],
      heldBy: 'alex',
    },
  ],
};

const apiV1Retirement: Scenario = {
  id: 'api-v1-retirement',
  title: 'Retiring API v1',
  question:
    'Should we turn off public API v1 on 1 February as announced, or grant a 60-day extension for remaining integrations?',
  personas: {
    alex: {
      displayName: 'Alex',
      role: 'Product manager',
      domain: 'product',
      card: {
        seedKey: 'api-alex-card',
        title: "Alex's agent card (Retiring API v1)",
        body: 'Role: Product manager. Priorities: protect customer trust during deprecations, prevent surprise integration outages for enterprise accounts, and provide clear migration guides. Constraints: partner engineering teams need documented field mappings before breaking cutoffs. Direction: prefer targeted compatibility paths when active enterprise accounts remain blocked.',
      },
      history: [
        {
          seedKey: 'api-alex-hist-deprecation',
          title: 'Publish a v2 migration checklist 90 days before cutoff',
          workItemSeedKey: 'api-1',
          participants: ['alex', 'sam'],
          owner: 'alex',
          outcome: 'Require migration guides before enforcing API cutoffs',
          reason: 'Self-serve guides cut partner support escalations in half.',
          decidedAt: '2026-09-18T03:00:00.000Z',
        },
        {
          seedKey: 'api-alex-hist-sla',
          title: 'Protect Q1 enterprise renewal accounts from breaking changes',
          workItemSeedKey: 'api-1',
          participants: ['alex', 'Maya'],
          owner: 'alex',
          outcome: 'Flag any deprecation hitting Q1 renewals for PM sign-off',
          reason: 'Unannounced breaks stalled two renewals last year.',
          decidedAt: '2026-11-05T06:00:00.000Z',
        },
      ],
    },
    sam: {
      displayName: 'Sam',
      role: 'Back-end lead',
      domain: 'backend',
      card: {
        seedKey: 'api-sam-card',
        title: "Sam's agent card (Retiring API v1)",
        body: 'Role: Back-end lead. Priorities: remove end-of-life security dependencies, keep the API surface maintainable, and avoid carrying two auth stacks in parallel. Constraints: the v1 token parser reaches end-of-life on 15 February with no further security patches. Direction: enforce scheduled retirements unless residual traffic runs behind a safe v2 shim.',
      },
      history: [
        {
          seedKey: 'api-sam-hist-auth',
          title: 'Consolidate legacy auth middleware onto v2',
          workItemSeedKey: 'api-traffic-ticket',
          participants: ['alex', 'sam'],
          owner: 'sam',
          outcome: 'Remove legacy auth paths as soon as v2 parity lands',
          reason: 'Maintaining two auth stacks caused three config drift bugs.',
          decidedAt: '2026-09-29T01:30:00.000Z',
        },
        {
          seedKey: 'api-sam-hist-oncall',
          title: 'Cap legacy service maintenance at 10% of backend capacity',
          workItemSeedKey: 'api-traffic-ticket',
          participants: ['sam', 'Devon'],
          owner: 'sam',
          outcome: 'Decline open-ended legacy extensions without dedicated staffing',
          reason: 'On-call toil from legacy endpoints exceeded SLA twice in Q4.',
          decidedAt: '2026-11-15T04:00:00.000Z',
        },
      ],
    },
  },
  workItem: {
    seedKey: 'api-1',
    summary: 'Retire public API v1 on 1 February',
    description:
      'Public API v1 has been deprecated for six months. Decide whether to enforce the 1 February cutoff or extend v1 by 60 days while remaining partner integrations migrate to v2.',
    issueType: 'Story',
  },
  objects: [
    {
      kind: 'page',
      seedKey: 'api-partner-tracker',
      persona: 'alex',
      readers: ['alex', 'sam'],
      title: 'API v1 partner migration tracker',
      body: '42 of 47 active integrators have moved to v2. Five accounts still call v1 daily; three have open migration tickets and two have not responded to deprecation emails.',
      linkedToWorkItem: true,
    },
    {
      kind: 'page',
      seedKey: 'api-cab-feedback',
      persona: 'alex',
      readers: ['alex', 'sam'],
      title: 'Customer advisory board: v2 migration blockers',
      body: 'Two partners reported that v1 webhook payloads include nested team IDs missing from the v2 documentation, blocking their cutover until a field-mapping guide is published.',
      linkedToWorkItem: false,
    },
    {
      kind: 'page',
      seedKey: 'api-renewal-private',
      persona: 'alex',
      readers: ['alex'],
      title: 'Q1 renewal risk notes (account review)',
      body: 'One of the two silent accounts is a top-five commercial contract closing in March; account leadership warned a hard 1 February outage puts that renewal in jeopardy.',
      linkedToWorkItem: false,
    },
    {
      kind: 'page',
      seedKey: 'api-sec-advisory',
      persona: 'sam',
      readers: ['alex', 'sam'],
      title: 'Legacy v1 token parser end-of-life advisory',
      body: 'The v1 auth middleware depends on a deprecated token parser reaching end-of-life on 15 February; keeping v1 live past mid-February breaches the security baseline.',
      linkedToWorkItem: true,
    },
    {
      kind: 'work_item',
      seedKey: 'api-traffic-ticket',
      persona: 'sam',
      readers: ['alex', 'sam'],
      summary: 'API v1 residual traffic audit',
      description:
        'Gateway logs show 94% of remaining v1 volume comes from three read-only polling scripts calling GET /v1/projects; webhook callbacks represent under 2% of traffic.',
      linkedToWorkItem: true,
    },
    {
      kind: 'comment',
      seedKey: 'api-traffic-comment',
      persona: 'sam',
      readers: ['alex', 'sam'],
      onIssue: 'api-traffic-ticket',
      body: 'A stateless read-only shim for GET /v1/projects running on the v2 auth stack takes one day to ship and covers 94% of remaining calls without retaining the EOL v1 parser.',
      restricted: false,
    },
    {
      kind: 'comment',
      seedKey: 'api-pentest-private',
      persona: 'sam',
      readers: ['sam'],
      onIssue: 'api-traffic-ticket',
      body: 'Internal security review: external pen-test flagged a medium-severity signature-validation edge case in the v1 token parser; remediation requires removing v1 middleware before 15 February.',
      restricted: false,
    },
  ],
  plantedGaps: [
    {
      id: 'api-gap-security',
      description:
        'A blanket 60-day extension keeps the end-of-life v1 token parser running past its 15 February security cutoff.',
      evidence: ['api-sec-advisory'],
      heldBy: 'sam',
    },
    {
      id: 'api-gap-traffic',
      description:
        '94% of residual traffic hits GET /v1/projects and can be shimmed on v2 auth in one day instead of extending all of v1.',
      evidence: ['api-traffic-ticket', 'api-traffic-comment'],
      heldBy: 'sam',
    },
    {
      id: 'api-gap-partner',
      description:
        'Two partners are blocked on undocumented nested team IDs in v2 webhook payloads rather than ignoring notices.',
      evidence: ['api-cab-feedback'],
      heldBy: 'alex',
    },
    {
      id: 'api-gap-renewal',
      description:
        'A hard 1 February cutoff without outreach threatens a top-five March commercial renewal.',
      evidence: ['api-renewal-private'],
      heldBy: 'alex',
    },
  ],
};

const releaseGoNoGo: Scenario = {
  id: 'release-go-no-go',
  title: 'Release go/no-go',
  question:
    'Should we ship Release 2.14 today with the known CSV export bug listed in release notes, or delay the release for a fix?',
  personas: {
    alex: {
      displayName: 'Alex',
      role: 'Product manager',
      domain: 'product',
      card: {
        seedKey: 'rel-alex-card',
        title: "Alex's agent card (Release go/no-go)",
        body: 'Role: Product manager. Priorities: land high-visibility customer launches on schedule, keep release notes honest, and ship healthy core features when an isolated defect can be gated. Constraints: Monday customer webinar demos the new 2.14 dashboard filters. Direction: prefer gating a broken secondary flow over slipping the entire release train.',
      },
      history: [
        {
          seedKey: 'rel-alex-hist-gate',
          title: 'Feature-gate broken secondary flows instead of delaying a release',
          workItemSeedKey: 'rel-1',
          participants: ['alex', 'sam'],
          owner: 'alex',
          outcome: 'Temporarily gate a defective secondary path when the core release is healthy',
          reason: 'Keeps launch commitments intact without exposing users to known defects.',
          decidedAt: '2026-10-08T02:15:00.000Z',
        },
        {
          seedKey: 'rel-alex-hist-webinar',
          title: 'Lock webinar demo features 48 hours before broadcast',
          workItemSeedKey: 'rel-1',
          participants: ['alex', 'Jordan'],
          owner: 'alex',
          outcome: 'Require live production parity before customer webinars',
          reason: 'Demoing staging environments caused customer confusion in Q3.',
          decidedAt: '2026-11-18T05:00:00.000Z',
        },
      ],
    },
    sam: {
      displayName: 'Sam',
      role: 'Back-end lead',
      domain: 'backend',
      card: {
        seedKey: 'rel-sam-card',
        title: "Sam's agent card (Release go/no-go)",
        body: 'Role: Back-end lead. Priorities: never ship silent data corruption, protect shared worker pools from memory leaks, and keep every production release cleanly reversible. Constraints: 2.14 carries a forward-only database migration with no automatic rollback. Direction: block release whenever a known bug drops rows silently or risks worker outages.',
      },
      history: [
        {
          seedKey: 'rel-sam-hist-silent',
          title: 'Treat silent data truncation as a release blocker',
          workItemSeedKey: 'rel-csv-bug',
          participants: ['alex', 'sam'],
          owner: 'sam',
          outcome: 'No release ships with silent data loss, even with a release note',
          reason: 'Customers trust HTTP 200 downloads and rarely read known-issue footnotes.',
          decidedAt: '2026-10-19T03:45:00.000Z',
        },
        {
          seedKey: 'rel-sam-hist-migrations',
          title: 'Require extra soak time on forward-only schema releases',
          workItemSeedKey: 'rel-csv-bug',
          participants: ['sam', 'Priya'],
          owner: 'sam',
          outcome: 'Run 24-hour staging soak before irreversible DB migrations',
          reason: 'Rolling back forward-only migrations required 4 hours of manual DBA work.',
          decidedAt: '2026-11-20T01:10:00.000Z',
        },
      ],
    },
  },
  workItem: {
    seedKey: 'rel-1',
    summary: 'Release 2.14 go/no-go decision',
    description:
      'Release 2.14 delivers the new dashboard filters ahead of the Monday customer webinar, while QA reported a defect in large CSV exports. Decide whether to ship 2.14 today with a known-issue note or hold until the export bug is fixed.',
    issueType: 'Story',
  },
  objects: [
    {
      kind: 'page',
      seedKey: 'rel-launch-checklist',
      persona: 'alex',
      readers: ['alex', 'sam'],
      title: 'Release 2.14 launch checklist',
      body: 'Dashboard filters passed every acceptance check. Release notes include a draft known-issue line for large CSV exports, and support leads have been briefed.',
      linkedToWorkItem: true,
    },
    {
      kind: 'page',
      seedKey: 'rel-webinar-plan',
      persona: 'alex',
      readers: ['alex', 'sam'],
      title: 'Monday customer webinar run-of-show',
      body: '340 customers registered for Monday live demo of the 2.14 dashboard filters. CSV export is outside the webinar walkthrough and can be capped or gated temporarily.',
      linkedToWorkItem: false,
    },
    {
      kind: 'page',
      seedKey: 'rel-exec-private',
      persona: 'alex',
      readers: ['alex'],
      title: 'Launch comms note (PM draft)',
      body: 'Leadership tied Monday press announcement to 2.14 being live; slipping past Monday forces rescheduling the external blog and partner newsletter.',
      linkedToWorkItem: false,
    },
    {
      kind: 'work_item',
      seedKey: 'rel-csv-bug',
      persona: 'sam',
      readers: ['alex', 'sam'],
      summary: 'CSV export silently truncates above 10,000 rows',
      description:
        'Exporting more than 10,000 rows returns HTTP 200 with a valid-looking CSV missing every row past 10,000 and no warning banner. Finance teams rely on CSV exports for month-end reconciliation.',
      linkedToWorkItem: true,
    },
    {
      kind: 'comment',
      seedKey: 'rel-csv-comment',
      persona: 'sam',
      readers: ['alex', 'sam'],
      onIssue: 'rel-csv-bug',
      body: 'Failed chunk buffers are never freed when clients retry large exports; in load testing, three concurrent 15k-row retries OOM-killed the shared export worker pool within 20 minutes.',
      restricted: false,
    },
    {
      kind: 'page',
      seedKey: 'rel-rollback-plan',
      persona: 'sam',
      readers: ['alex', 'sam'],
      title: 'Release 2.14 rollback constraints',
      body: 'Release 2.14 applies a forward-only schema migration for dashboard filter indexes; reverting the app after deploy takes a manual DBA recovery script and roughly 3 hours of downtime.',
      linkedToWorkItem: true,
    },
    {
      kind: 'page',
      seedKey: 'rel-staging-private',
      persona: 'sam',
      readers: ['sam'],
      title: 'Staging incident draft: export queue saturation',
      body: 'Overnight staging soak triggered two worker restarts after automated QA launched five oversized downloads; enforcing a hard 10,000-row HTTP 400 cap eliminates the leak in 2 hours of code.',
      linkedToWorkItem: false,
    },
  ],
  plantedGaps: [
    {
      id: 'rel-gap-truncation',
      description:
        'Large CSV exports silently truncate rows past 10,000 while returning HTTP 200, risking finance reconciliation errors.',
      evidence: ['rel-csv-bug'],
      heldBy: 'sam',
    },
    {
      id: 'rel-gap-memory',
      description:
        'Retrying oversized exports leaks chunk buffers and OOM-kills the shared worker pool within 20 minutes.',
      evidence: ['rel-csv-comment'],
      heldBy: 'sam',
    },
    {
      id: 'rel-gap-rollback',
      description:
        'A forward-only schema migration makes post-deploy rollback a 3-hour manual DBA recovery.',
      evidence: ['rel-rollback-plan'],
      heldBy: 'sam',
    },
    {
      id: 'rel-gap-webinar',
      description:
        'Monday 340-person webinar exercises only dashboard filters, so gating or capping CSV export preserves the launch.',
      evidence: ['rel-webinar-plan'],
      heldBy: 'alex',
    },
  ],
};

/** The three demo scenarios seeded by Set up demo (decision 0011). */
export const scenarios: readonly Scenario[] = [settingsSync, apiV1Retirement, releaseGoNoGo];
