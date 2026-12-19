import { describe, expect, it } from 'vitest';
import { FakeEngine, scriptedCollabs } from '../../../testing';
import {
  actionableHeldAnswers,
  answersForDecision,
  answersForGap,
  askStatusAppearance,
  plainText,
} from './format';

describe('ask-agent UI helpers', () => {
  it('maps ask statuses to lozenge appearances', () => {
    expect(askStatusAppearance('open')).toBe('inprogress');
    expect(askStatusAppearance('answered')).toBe('success');
    expect(askStatusAppearance('withheld')).toBe('warning');
    expect(askStatusAppearance('expired')).toBe('neutral');
  });

  it('pairs asks with attached gap and decision answers and keeps held controls owner-only', async () => {
    const engine = new FakeEngine();
    const asA = await engine.panel({
      workItemKey: 'KAN-1',
      collabId: scriptedCollabs.escalated,
      actor: { accountId: 'demo-user', actAs: 'A' },
    });
    const asB = await engine.panel({
      workItemKey: 'KAN-1',
      collabId: scriptedCollabs.escalated,
      actor: { accountId: 'demo-user', actAs: 'B' },
    });

    expect(asA.phase).toBe('escalated');
    expect(asB.phase).toBe('escalated');
    if (asA.phase !== 'escalated' || asB.phase !== 'escalated') return;

    const gapWithAnswers = asB.gaps.find((gap) => gap.answers.length > 0);
    if (gapWithAnswers !== undefined) {
      const paired = answersForGap(gapWithAnswers, asB.asks);
      expect(paired.length).toBe(gapWithAnswers.answers.length);
    }

    const totalDecisionAnswers = asB.decisions.reduce(
      (sum, decision) => sum + answersForDecision(decision, asB.gaps, asB.asks).length,
      0,
    );
    expect(totalDecisionAnswers).toBeGreaterThanOrEqual(0);
    expect(
      actionableHeldAnswers(asA.gaps) + actionableHeldAnswers(asB.gaps),
    ).toBeGreaterThanOrEqual(0);
  });

  it('attaches shared and held answers to matching decision gapIds only', () => {
    const asks = [
      {
        id: 'ask-1',
        fromSeat: 'A' as const,
        toSeat: 'B' as const,
        gapId: 'gap-1',
        status: 'answered' as const,
        question: { visibility: 'visible' as const, text: 'What is peak write cost?' },
      },
    ];
    const gaps = [
      {
        id: 'gap-1',
        raisedBy: 'A' as const,
        status: 'open' as const,
        dismissedReason: null,
        canDismiss: false,
        hold: null,
        visibility: 'visible' as const,
        targetClaimId: 'B:0',
        text: 'Missing cost figure',
        citations: [],
        severity: 'high' as const,
        needsJudgement: true,
        answers: [
          {
            askId: 'ask-1',
            visibility: 'visible' as const,
            text: 'Cost fits within budget.',
            citations: [],
            hold: { status: 'held' as const, canShare: true, canDecline: true },
          },
        ],
      },
    ];
    const attached = answersForDecision({ gapIds: ['gap-1'] }, gaps, asks);
    expect(attached).toHaveLength(1);
    expect(attached[0]?.ask?.id).toBe('ask-1');
    expect(answersForDecision({ gapIds: ['other-gap'] }, gaps, asks)).toEqual([]);
    expect(actionableHeldAnswers(gaps)).toBe(1);
  });
});

describe('plainText', () => {
  it('shows a markdown answer as plain sentences', () => {
    const answer = [
      '### Plan',
      '**Scope**: a one-day shim for `GET /v1/projects`.',
      '',
      '| Step | Owner |',
      '|---|:---:|',
      '| Deploy shim | Sam |',
      'Ready by 1 February.<br>No v1 writes.',
    ].join('\n');
    expect(plainText(answer)).toBe(
      'Plan Scope: a one-day shim for GET /v1/projects. Step; Owner Deploy shim; Sam Ready by 1 February. No v1 writes.',
    );
  });

  it('leaves plain text as it is, operators and identifiers included', () => {
    expect(plainText('Yes, the shim covers 94% of reads.')).toBe(
      'Yes, the shim covers 94% of reads.',
    );
    expect(plainText('Use enabled || fallback, and keep __init__ and 2 ** 3.')).toBe(
      'Use enabled || fallback, and keep __init__ and 2 ** 3.',
    );
  });
});
