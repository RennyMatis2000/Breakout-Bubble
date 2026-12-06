import type { RecordedRun } from '../domain';

const settingsSyncRun: RecordedRun = {
  scenarioId: 'settings-sync',
  recordedAt: '2026-12-06T02:30:00.000Z',
  route: 'cloudflare',
  model: '@cf/openai/gpt-oss-120b',
  replies: [
    {
      kind: 'position',
      persona: 'alex',
      index: 0,
      mode: 'normal',
      output: {
        stance:
          'Ship sidebar settings sync behind an opt-in beta flag with a 10% cap this release.',
        claims: [
          {
            text: 'The PRD scopes sync to collapse state, pinned views, and sort order behind a 10% opt-in beta flag.',
            citations: ['seed:sync-prd'],
          },
          {
            text: 'Northstar and Acme enrolled in the Q4 pilot cohort specifically for cross-device sidebar preferences and accepted a beta badge.',
            citations: ['seed:sync-enterprise-commit'],
          },
        ],
      },
    },
    {
      kind: 'position',
      persona: 'sam',
      index: 0,
      mode: 'normal',
      output: {
        stance:
          'Hold sidebar settings sync until conflict rules and debounced load testing are done.',
        claims: [
          {
            text: 'Naive last-write-wins overwrites concurrent edits across two open machines with no undo history or approved merge policy.',
            citations: ['seed:sync-conflict-notes'],
          },
          {
            text: 'Current 30-second polling projects 260 req/s against a 180 req/s ceiling, and the debouncing patch that lowers peak to 45 req/s is still unbuilt.',
            citations: ['seed:sync-load-ticket', 'seed:sync-load-comment'],
          },
        ],
      },
    },
    {
      kind: 'review',
      persona: 'alex',
      index: 0,
      mode: 'normal',
      output: {
        gaps: [
          {
            targetClaim: 'B:0',
            text: 'Holding past this cycle misses the Q4 pilot cohort expectations for Northstar and Acme, who already accepted a 10% opt-in beta cap.',
            citations: ['seed:sync-enterprise-commit', 'seed:sync-1'],
            severity: 'high',
            needsJudgement: true,
            domain: 'product',
          },
        ],
        asks: [
          {
            gapIndex: 0,
            question: 'What would keeping the sync endpoint running cost once enabled?',
          },
        ],
      },
    },
    {
      kind: 'review',
      persona: 'sam',
      index: 0,
      mode: 'normal',
      output: {
        gaps: [
          {
            targetClaim: 'A:0',
            text: 'The PRD leaves multi-device conflict handling TBD, so shipping naive last-write-wins risks overwriting concurrent edits silently.',
            citations: ['seed:sync-conflict-notes'],
            severity: 'high',
            needsJudgement: true,
            domain: 'backend',
          },
          {
            targetClaim: 'A:0',
            text: 'The client debouncing patch is unbuilt, leaving 30-second polling at 260 req/s above the 180 req/s saturation limit.',
            citations: ['seed:sync-load-ticket', 'seed:sync-load-comment'],
            severity: 'medium',
            needsJudgement: false,
            domain: null,
          },
        ],
        asks: [
          {
            gapIndex: 0,
            question: 'Would pilot accounts accept waiting for on-change debouncing first?',
          },
        ],
      },
    },
    {
      kind: 'answer',
      persona: 'sam',
      index: 0,
      mode: 'normal',
      output: {
        answer:
          'Unthrottled snapshot retention adds 14,800 USD per quarter above budget and sustained writes over 200 req/s stall auth-session replication.',
        citations: ['seed:sync-cost'],
      },
    },
    {
      kind: 'answer',
      persona: 'alex',
      index: 0,
      mode: 'normal',
      output: {
        answer:
          'Northstar and Acme accepted an opt-in beta badge and a 10% seat cap provided access begins inside the current cycle.',
        citations: ['seed:sync-enterprise-commit'],
      },
    },
  ],
};

/** Recorded replies the replay route serves; PR-4 ships scenario 1, and PR-18 replaces them with measured runs. */
export const recordedRuns: readonly RecordedRun[] = [settingsSyncRun];
