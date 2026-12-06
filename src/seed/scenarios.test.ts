import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  crossing,
  echo,
  evidenceLimits,
  parsePosition,
  recordedSeats,
  replyParsers,
  resolveSeedRefs,
  scenarioLimits,
  scenarioProblems,
  seedObjectsOf,
  seedTags,
} from '../domain';
import type {
  Collab,
  EvidenceObject,
  PersonaId,
  PersonaLens,
  RecordedReply,
  Scenario,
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

  it('ships a valid recorded run for settings-sync whose shared items cross and private answer holds', () => {
    const sync = scenarios.find((scenario) => scenario.id === 'settings-sync');
    const run = recordedRuns.find((entry) => entry.scenarioId === 'settings-sync');
    expect(sync).toBeDefined();
    expect(run).toBeDefined();
    if (sync === undefined || run === undefined) return;

    const evidence = buildEvidence(sync);
    const seedObjects = seedObjectsOf(evidence);
    const costId = seedObjects['sync-cost'];
    const state: SharingState = { collab: demoCollab, evidence };

    const checkSeatCites = (seat: SeatId, citations: readonly string[]): void => {
      const visible = new Set(
        evidence
          .filter((row) => row.seat === seat || (row.readers.A && row.readers.B))
          .map((row) => row.objectId),
      );
      for (const id of citations) expect(visible.has(id as EvidenceObject['objectId'])).toBe(true);
    };

    const [alexPos, samPos] = (['alex', 'sam'] as const).map((persona) => {
      const entry = run.replies.find(
        (item) => item.kind === 'position' && item.persona === persona,
      );
      if (entry === undefined) throw new Error(`missing ${persona} position reply`);
      const parsed = parsePosition(resolveSeedRefs(entry.output, seedObjects));
      if (!parsed.ok) throw new Error(parsed.reason);
      return parsed.value;
    });
    expect(
      echo(alexPos as NonNullable<typeof alexPos>, samPos as NonNullable<typeof samPos>).echo,
    ).toBe(false);

    for (const reply of run.replies) {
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
          checkSeatCites(seat, claim.citations);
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
          checkSeatCites(seat, gap.citations);
          expect(
            crossing(state, { author: seat, text: gap.text, citations: gap.citations }),
          ).toEqual({ outcome: 'share' });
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
        checkSeatCites(seat, value.citations);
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
