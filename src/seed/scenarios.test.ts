import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildBrief,
  checkCitations,
  checkTargets,
  crosses,
  crossing,
  echo,
  evidenceLimits,
  isShareable,
  parsePosition,
  recordedSeats,
  replyParsers,
  resolveSeedRefs,
  scenarioLimits,
  scenarioProblems,
  seedObjectsOf,
  seedTags,
  visibleSet,
} from '../domain';
import type {
  Ask,
  BriefItem,
  Collab,
  CollabState,
  EvidenceObject,
  Gap,
  PersonaId,
  PersonaLens,
  Position,
  RecordedReply,
  Scenario,
  Seat,
  SeatId,
  SharingState,
} from '../domain';
import { scenarioLenses } from '../testing';
import { recordedRuns } from './replay';
import { scenarios } from './scenarios';

const personas: readonly PersonaId[] = ['alex', 'sam'];

const demoCollab: Collab = {
  id: 'c1',
  workItemKey: 'KAN-100',
  activeKey: 'KAN-100:alex:sam',
  kind: 'demo',
  replayed: false,
  scenarioId: 'settings-sync',
  assignee: null,
  initiatorSeat: 'A',
  phase: 'reviewing',
  version: 3,
  echo: false,
  revealedAt: '2026-12-06T03:01:00.000Z',
  closedAt: null,
  pageId: null,
  pageVersion: null,
  reopenDecisionId: null,
  reopenReason: null,
  createdAt: '2026-12-06T03:00:00.000Z',
};

const buildEvidence = (scenario: Scenario): readonly EvidenceObject[] => {
  const opened = scenarioLenses(scenario, 'KAN-100', 'sam');
  if (opened.kind !== 'demo') throw new Error('expected demo lenses');
  const seatEvidence = (
    seat: SeatId,
    other: SeatId,
    persona: PersonaId,
    lens: PersonaLens,
  ): EvidenceObject[] => {
    const readable = new Set(lens.readableByOther);
    const otherPersona: PersonaId = persona === 'alex' ? 'sam' : 'alex';
    const historyRows: EvidenceObject[] = scenario.personas[persona].history.map((item) => ({
      collabId: 'c1',
      seat,
      objectId: `history:${item.seedKey}`,
      seedKey: item.seedKey,
      kind: 'memory',
      title: item.title,
      excerpt: `${item.title}: Outcome: ${item.outcome} | Reason: ${item.reason}`,
      sourceUrl: `/browse/${item.workItemSeedKey}`,
      linkedToWorkItem: false,
      restricted: false,
      parentWorkItemKey: null,
      readers: {
        A: seat === 'A' || item.participants.includes(otherPersona),
        B: seat === 'B' || item.participants.includes(otherPersona),
      },
      fetchedAt: '2026-12-06T03:00:00.000Z',
    }));
    return [
      ...lens.lens.objects.map((object) => ({
        collabId: 'c1',
        seat,
        objectId: object.objectId,
        seedKey: object.seedKey,
        kind: object.kind,
        title: object.title,
        excerpt: object.excerpt,
        sourceUrl: object.sourceUrl,
        linkedToWorkItem: object.linkedToWorkItem,
        restricted: object.restricted,
        parentWorkItemKey: object.parentWorkItemKey,
        readers: {
          A: seat === 'A' ? true : other === 'A' && readable.has(object.objectId),
          B: seat === 'B' ? true : other === 'B' && readable.has(object.objectId),
        },
        fetchedAt: '2026-12-06T03:00:00.000Z',
      })),
      ...historyRows,
    ];
  };
  const workItemRow: EvidenceObject = {
    collabId: 'c1',
    seat: 'A',
    objectId: opened.workItem.objectId,
    seedKey: opened.workItem.seedKey,
    kind: 'work_item',
    title: opened.workItem.title,
    excerpt: opened.workItem.excerpt,
    sourceUrl: opened.workItem.sourceUrl,
    linkedToWorkItem: false,
    restricted: false,
    parentWorkItemKey: null,
    readers: { A: true, B: true },
    fetchedAt: '2026-12-06T03:00:00.000Z',
  };
  return [
    workItemRow,
    ...seatEvidence('A', 'B', 'alex', opened.initiator),
    ...seatEvidence('B', 'A', 'sam', opened.other),
  ];
};

describe('seeded demo scenarios', () => {
  it('defines all three planned scenarios and satisfies scenarioProblems()', () => {
    expect(scenarios.map((scenario) => scenario.id)).toEqual([
      'settings-sync',
      'api-v1-retirement',
      'release-go-no-go',
    ]);
    for (const scenario of scenarios) {
      expect(scenarioProblems(scenario)).toEqual([]);
      expect(seedTags(scenario)).toHaveLength(1 + scenario.objects.length + personas.length);
    }
  });

  it('uses globally unique seed keys and globally unique Confluence page titles across scenarios', () => {
    const allSeedKeys: string[] = [];
    const allPageTitles: string[] = [];
    for (const scenario of scenarios) {
      allSeedKeys.push(scenario.workItem.seedKey);
      for (const object of scenario.objects) {
        allSeedKeys.push(object.seedKey);
        if (object.kind === 'page') allPageTitles.push(object.title);
      }
      for (const persona of personas) {
        const cast = scenario.personas[persona];
        allSeedKeys.push(cast.card.seedKey);
        allPageTitles.push(cast.card.title);
        for (const item of cast.history) allSeedKeys.push(item.seedKey);
      }
    }
    expect(new Set(allSeedKeys).size).toBe(allSeedKeys.length);
    expect(new Set(allPageTitles).size).toBe(allPageTitles.length);
  });

  it('gives each persona a card within limits, one shared and one solo history item, and a private object', () => {
    for (const scenario of scenarios) {
      const issueKeys = new Set([
        scenario.workItem.seedKey,
        ...scenario.objects
          .filter((object) => object.kind === 'work_item')
          .map((object) => object.seedKey),
      ]);
      for (const persona of personas) {
        const other: PersonaId = persona === 'alex' ? 'sam' : 'alex';
        const cast = scenario.personas[persona];
        expect(cast.card.body.length).toBeGreaterThan(40);
        expect(cast.card.body.length).toBeLessThanOrEqual(scenarioLimits.cardBodyChars);
        expect(cast.history).toHaveLength(2);
        expect(cast.history.some((item) => item.participants.includes(other))).toBe(true);
        expect(cast.history.some((item) => !item.participants.includes(other))).toBe(true);
        for (const item of cast.history) {
          expect(issueKeys.has(item.workItemSeedKey)).toBe(true);
        }
        const privateObjects = scenario.objects.filter(
          (object) =>
            object.persona === persona &&
            object.readers.includes(persona) &&
            !object.readers.includes(other),
        );
        expect(privateObjects.length).toBeGreaterThanOrEqual(1);
      }
      for (const object of scenario.objects) {
        const body = object.kind === 'work_item' ? object.description : object.body;
        expect(body.length).toBeLessThanOrEqual(evidenceLimits.lensExcerptChars);
        if (object.kind === 'comment') expect(issueKeys.has(object.onIssue)).toBe(true);
      }
      for (const gap of scenario.plantedGaps) {
        expect(gap.evidence.length).toBeGreaterThan(0);
        for (const key of gap.evidence) {
          const matched = scenario.objects.find((object) => object.seedKey === key);
          expect(matched?.persona).toBe(gap.heldBy);
        }
      }
    }
  });

  it('keeps Scenario 1 aligned with Track A check-set keys sync-1 and sync-cost', () => {
    const sync = scenarios.find((scenario) => scenario.id === 'settings-sync');
    expect(sync).toBeDefined();
    if (sync === undefined) return;
    expect(sync.workItem.seedKey).toBe('sync-1');
    const cost = sync.objects.find((object) => object.seedKey === 'sync-cost');
    expect(cost).toMatchObject({ kind: 'page', persona: 'sam', readers: ['sam'] });
  });

  it('proposes unlinked sync-retro-private as withheld in the settings-sync brief', () => {
    const sync = scenarios.find((scenario) => scenario.id === 'settings-sync');
    expect(sync).toBeDefined();
    if (sync === undefined) return;
    const retro = sync.objects.find((object) => object.seedKey === 'sync-retro-private');
    expect(retro).toMatchObject({
      kind: 'page',
      persona: 'alex',
      readers: ['alex'],
      linkedToWorkItem: false,
    });
    const evidence = buildEvidence(sync);
    const seedObjects = seedObjectsOf(evidence);
    const retroId = seedObjects['sync-retro-private'];
    expect(retroId).toBeDefined();
    const proposed = buildBrief({
      collab: { ...demoCollab, scenarioId: 'settings-sync', initiatorSeat: 'A' },
      evidence,
    });
    expect(proposed).toContainEqual({
      collabId: 'c1',
      objectId: retroId,
      status: 'withheld',
    });
  });

  it('declares api-pentest-private as an owner-shareable private comment (restricted: false, readers: sam)', () => {
    const api = scenarios.find((scenario) => scenario.id === 'api-v1-retirement');
    expect(api).toBeDefined();
    if (api === undefined) return;
    const pentest = api.objects.find((object) => object.seedKey === 'api-pentest-private');
    expect(pentest).toMatchObject({
      kind: 'comment',
      persona: 'sam',
      readers: ['sam'],
      restricted: false,
    });

    const evidence = buildEvidence(api);
    const seedObjects = seedObjectsOf(evidence);
    const pentestId = seedObjects['api-pentest-private'];
    expect(pentestId).toBeDefined();
    if (pentestId === undefined) return;
    const state: SharingState = {
      collab: { ...demoCollab, scenarioId: 'api-v1-retirement' },
      evidence,
    };
    const decision = crossing(state, {
      author: 'B',
      text: 'Security flagged a signature edge case requiring removal before mid-February.',
      citations: [pentestId],
    });
    expect(decision).toEqual({
      outcome: 'hold',
      reason: 'private-citation',
      objectIds: [pentestId],
    });
    expect(isShareable(decision)).toBe(true);
    const key = { collabId: 'c1', itemKind: 'claim' as const, itemId: 'B:0', owner: 'B' as const };
    expect(crosses(decision, [], key)).toBe(false);
    expect(
      crosses(
        decision,
        [
          {
            collabId: 'c1',
            itemKind: 'claim',
            itemId: 'B:0',
            seat: 'B',
            status: 'shared',
            changedAt: '2026-12-06T03:02:00.000Z',
          },
        ],
        key,
      ),
    ).toBe(true);
  });

  it.each(
    scenarios.flatMap((scenario) => [
      { scenarioId: scenario.id, initiator: 'A' as const, label: `${scenario.id} (Alex opens)` },
      { scenarioId: scenario.id, initiator: 'B' as const, label: `${scenario.id} (Sam opens)` },
    ]),
  )(
    'validates recorded replay against actual visibleSet(), checkCitations() and checkTargets(): $label',
    ({ scenarioId, initiator }) => {
      const scenario = scenarios.find((entry) => entry.id === scenarioId);
      const run = recordedRuns.find((entry) => entry.scenarioId === scenarioId);
      expect(scenario).toBeDefined();
      expect(run).toBeDefined();
      if (scenario === undefined || run === undefined) return;

      const evidence = buildEvidence(scenario);
      const seedObjects = seedObjectsOf(evidence);
      const seats: readonly Seat[] = [
        {
          collabId: 'c1',
          seat: 'A',
          kind: 'persona',
          accountId: 'acc-1',
          persona: 'alex',
          displayName: 'Alex',
          domain: 'product',
          cardStatus: 'present',
        },
        {
          collabId: 'c1',
          seat: 'B',
          kind: 'persona',
          accountId: 'acc-1',
          persona: 'sam',
          displayName: 'Sam',
          domain: 'backend',
          cardStatus: 'present',
        },
      ];
      const collab: Collab = { ...demoCollab, scenarioId, initiatorSeat: initiator };
      const proposed = buildBrief({ collab, evidence });
      if (scenarioId === 'settings-sync' && initiator === 'A') {
        expect(proposed.some((item) => item.objectId === seedObjects['sync-prd'])).toBe(true);
      }
      const briefItems: readonly BriefItem[] = proposed.map((item) => ({
        ...item,
        status: item.status === 'withheld' ? 'withheld' : 'approved',
      }));

      const positions: Position[] = [];
      const gaps: Gap[] = [];
      const asks: Ask[] = [];
      const stateOf = (revealed: boolean): CollabState => ({
        collab: { ...collab, revealedAt: revealed ? '2026-12-06T03:01:00.000Z' : null },
        seats,
        evidence,
        briefItems,
        positions,
        reviews: [],
        gaps,
        asks,
        holds: [],
        decisions: [],
        turns: [],
        log: [],
      });

      const posReplies = run.replies.filter((item) => item.kind === 'position');
      expect(posReplies).toHaveLength(2);
      for (const reply of posReplies) {
        const seat = recordedSeats[reply.persona];
        const viewResult = visibleSet(stateOf(false), { kind: 'position', seat });
        expect(viewResult.ok).toBe(true);
        if (!viewResult.ok) return;
        const parsed = parsePosition(resolveSeedRefs(reply.output, seedObjects));
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        const cited = checkCitations(
          viewResult.view,
          parsed.value.claims.map((claim, index) => ({
            path: `claims[${String(index)}].citations`,
            citations: claim.citations,
          })),
        );
        expect(cited).toEqual({ ok: true });
        expect(
          isShareable(
            crossing(
              { collab, evidence },
              { author: seat, text: parsed.value.stance, citations: [] },
            ),
          ),
        ).toBe(true);
        let sharedCount = 0;
        for (const claim of parsed.value.claims) {
          const decision = crossing(
            { collab, evidence },
            { author: seat, text: claim.text, citations: claim.citations },
          );
          expect(isShareable(decision)).toBe(true);
          if (decision.outcome === 'share') sharedCount += 1;
        }
        expect(sharedCount).toBeGreaterThanOrEqual(1);
        positions.push({
          collabId: 'c1',
          seat,
          stance: parsed.value.stance,
          claims: parsed.value.claims.map((claim, index) => ({
            id: `${seat}:${String(index)}`,
            text: claim.text,
            citations: claim.citations,
          })),
          sealedAt: '2026-12-06T03:00:30.000Z',
          turnId: `c1:pos:${seat}`,
        });
      }

      const alexPos = positions.find((entry) => entry.seat === 'A');
      const samPos = positions.find((entry) => entry.seat === 'B');
      expect(alexPos).toBeDefined();
      expect(samPos).toBeDefined();
      const echoDetected =
        alexPos !== undefined && samPos !== undefined ? echo(alexPos, samPos).echo : false;
      expect(echoDetected).toBe(false);

      const reviewReplies = run.replies.filter((item) => item.kind === 'review');
      expect(reviewReplies).toHaveLength(2);
      for (const reply of reviewReplies) {
        const seat = recordedSeats[reply.persona];
        const other: SeatId = seat === 'A' ? 'B' : 'A';
        const viewResult = visibleSet(stateOf(true), { kind: 'review', seat });
        expect(viewResult.ok).toBe(true);
        if (!viewResult.ok) return;
        const parsed = replyParsers.review(resolveSeedRefs(reply.output, seedObjects));
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        const cited = checkCitations(
          viewResult.view,
          parsed.value.gaps.map((gap, index) => ({
            path: `gaps[${String(index)}].citations`,
            citations: gap.citations,
          })),
        );
        expect(cited).toEqual({ ok: true });
        expect(
          checkTargets(
            viewResult.view,
            parsed.value.gaps.map((gap) => gap.targetClaim),
          ),
        ).toEqual({ ok: true });
        parsed.value.gaps.forEach((gap, index) => {
          expect(
            isShareable(
              crossing(
                { collab, evidence },
                { author: seat, text: gap.text, citations: gap.citations },
              ),
            ),
          ).toBe(true);
          gaps.push({
            id: `c1:gap:${seat}:${String(index)}`,
            collabId: 'c1',
            raisedBy: seat,
            targetClaim: gap.targetClaim,
            text: gap.text,
            citations: gap.citations,
            severity: gap.severity,
            needsJudgement: gap.needsJudgement,
            status: 'open',
            dismissedReason: null,
          });
        });
        parsed.value.asks.forEach((ask, index) => {
          const decision = crossing(
            { collab, evidence },
            { author: seat, text: ask.question, citations: [] },
          );
          expect(isShareable(decision)).toBe(true);
          asks.push({
            id: `c1:ask:${seat}:${String(index)}`,
            collabId: 'c1',
            fromSeat: seat,
            toSeat: other,
            gapId: `c1:gap:${seat}:${String(ask.gapIndex)}`,
            question: ask.question,
            status: decision.outcome === 'share' ? 'open' : 'withheld',
            answer: null,
            citations: [],
          });
        });
      }

      const answerReplies = run.replies.filter((item) => item.kind === 'answer');
      for (const reply of answerReplies) {
        const seat = recordedSeats[reply.persona];
        const fromSeat: SeatId = seat === 'A' ? 'B' : 'A';
        const askId = `c1:ask:${fromSeat}:${String(reply.index)}`;
        const viewResult = visibleSet(stateOf(true), { kind: 'answer', seat, askId });
        expect(viewResult.ok).toBe(true);
        if (!viewResult.ok) return;
        const parsed = replyParsers.answer(resolveSeedRefs(reply.output, seedObjects));
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        const cited = checkCitations(viewResult.view, [
          { path: 'citations', citations: parsed.value.citations },
        ]);
        expect(cited).toEqual({ ok: true });
        expect(
          isShareable(
            crossing(
              { collab, evidence },
              { author: seat, text: parsed.value.answer, citations: parsed.value.citations },
            ),
          ),
        ).toBe(true);
      }
    },
  );

  it('rejects recorded replay citations when a cited Confluence page is absent on a Jira-only install', () => {
    const sync = scenarios.find((scenario) => scenario.id === 'settings-sync');
    const run = recordedRuns.find((entry) => entry.scenarioId === 'settings-sync');
    expect(sync).toBeDefined();
    expect(run).toBeDefined();
    if (sync === undefined || run === undefined) return;
    const jiraOnlyEvidence = buildEvidence(sync).filter(
      (row) => row.kind !== 'page' && row.kind !== 'card',
    );
    const jiraOnlySeedObjects = seedObjectsOf(jiraOnlyEvidence);
    const results = run.replies
      .filter((item) => item.kind === 'position')
      .map((reply) => parsePosition(resolveSeedRefs(reply.output, jiraOnlySeedObjects)).ok);
    expect(results.some((ok) => !ok)).toBe(true);
  });

  it.each(['held-gap', 'held-answer', 'echo', 'two-decisions'])(
    'does not trigger false-positive overlap holds against Track A check set %s',
    (name) => {
      const sync = scenarios.find((scenario) => scenario.id === 'settings-sync');
      if (sync === undefined) throw new Error('missing settings-sync');
      const raw = JSON.parse(
        readFileSync(new URL(`../model/check-sets/${name}.json`, import.meta.url), 'utf8'),
      ) as { readonly replies: readonly RecordedReply[] };
      const evidence = buildEvidence(sync);
      const seedObjects = seedObjectsOf(evidence);
      const costId = seedObjects['sync-cost'];
      const state: SharingState = { collab: demoCollab, evidence };

      for (const reply of raw.replies) {
        const seat = recordedSeats[reply.persona];
        const resolved = resolveSeedRefs(reply.output, seedObjects);
        const parsed = replyParsers[reply.kind](resolved);
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) continue;

        if (reply.kind === 'position') {
          const value = parsed.value as {
            readonly stance: string;
            readonly claims: readonly {
              readonly text: string;
              readonly citations: readonly EvidenceObject['objectId'][];
            }[];
          };
          expect(crossing(state, { author: seat, text: value.stance, citations: [] })).toEqual({
            outcome: 'share',
          });
          for (const claim of value.claims) {
            expect(
              crossing(state, { author: seat, text: claim.text, citations: claim.citations }),
            ).toEqual({ outcome: 'share' });
          }
        } else if (reply.kind === 'review') {
          const value = parsed.value as {
            readonly gaps: readonly {
              readonly text: string;
              readonly citations: readonly EvidenceObject['objectId'][];
            }[];
            readonly asks: readonly { readonly question: string }[];
          };
          for (const gap of value.gaps) {
            const decision = crossing(state, {
              author: seat,
              text: gap.text,
              citations: gap.citations,
            });
            if (costId !== undefined && gap.citations.includes(costId)) {
              expect(decision).toMatchObject({ outcome: 'hold', reason: 'private-citation' });
            } else {
              expect(decision).toEqual({ outcome: 'share' });
            }
          }
          for (const ask of value.asks) {
            expect(crossing(state, { author: seat, text: ask.question, citations: [] })).toEqual({
              outcome: 'share',
            });
          }
        } else {
          const value = parsed.value as {
            readonly answer: string;
            readonly citations: readonly EvidenceObject['objectId'][];
          };
          const decision = crossing(state, {
            author: seat,
            text: value.answer,
            citations: value.citations,
          });
          if (costId !== undefined && value.citations.includes(costId)) {
            expect(decision).toMatchObject({ outcome: 'hold', reason: 'private-citation' });
          } else {
            expect(decision).toEqual({ outcome: 'share' });
          }
        }
      }
    },
  );
});
