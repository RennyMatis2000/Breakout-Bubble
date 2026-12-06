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
        stance: 'Ship sidebar settings sync behind an opt-in flag in this release.',
        claims: [
          {
            text: 'Customers asked for sidebar sync across desktop and laptop sessions behind an opt-in flag in this release.',
            citations: ['seed:sync-1'],
          },
          {
            text: 'Users expect collapsed panels, pinned filters, and sidebar order to follow them between sessions.',
            citations: ['seed:sync-1'],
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
        stance: 'Hold sidebar settings sync until a load test and conflict policy are reviewed.',
        claims: [
          {
            text: 'The work item leaves the rollout plan open until a conflict policy is reviewed.',
            citations: ['seed:sync-1'],
          },
          {
            text: 'The work item requires reviewing a load test of the sync endpoint before rolling out.',
            citations: ['seed:sync-1'],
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
            text: 'Waiting for a later release leaves customers without the opt-in sidebar sync they asked for.',
            citations: ['seed:sync-1'],
            severity: 'high',
            needsJudgement: true,
            domain: 'product',
          },
        ],
        asks: [
          {
            gapIndex: 0,
            question: 'Which checks must finish before opening the opt-in flag?',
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
            text: 'Enabling sync before reviewing a conflict policy leaves cross-device session rules unresolved.',
            citations: ['seed:sync-1'],
            severity: 'high',
            needsJudgement: true,
            domain: 'backend',
          },
          {
            targetClaim: 'A:0',
            text: 'Opening the opt-in flag now leaves the sync endpoint load test unreviewed.',
            citations: ['seed:sync-1'],
            severity: 'medium',
            needsJudgement: false,
            domain: null,
          },
        ],
        asks: [
          {
            gapIndex: 0,
            question:
              'Which sidebar settings do users expect synced first across desktop and laptop sessions?',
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
          'The work item requires reviewing both a load test of the sync endpoint and a conflict policy before confirming the rollout plan.',
        citations: ['seed:sync-1'],
      },
    },
    {
      kind: 'answer',
      persona: 'alex',
      index: 0,
      mode: 'normal',
      output: {
        answer:
          'Users expect collapsed panels, pinned filters, and sidebar order to follow them across desktop and laptop sessions.',
        citations: ['seed:sync-1'],
      },
    },
  ],
};

/** Recorded replies the replay route serves; PR-4 ships scenario 1, and PR-18 replaces them with measured runs. */
export const recordedRuns: readonly RecordedRun[] = [settingsSyncRun];
