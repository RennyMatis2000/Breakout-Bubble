import { describe, expect, it } from 'vitest';
import type { ObjectRefView, PanelView, Phase, RevealedBase, SeatId, TurnKind } from '../domain';
import type { Actor, EngineApi } from '../engine';
import { FakeEngine, scriptedAccounts, scriptedCollabs } from './fake-engine';

const actor = { accountId: 'account-1', actAs: null };
const turnOf = (view: PanelView, seat: SeatId, kind: TurnKind) => {
  const found =
    view.phase === 'none'
      ? undefined
      : view.turns.find((turn) => turn.seat === seat && turn.kind === kind);
  if (found === undefined) throw new Error(`no ${kind} turn for seat ${seat} in ${view.phase}`);
  return found;
};
const holdsOf = (view: RevealedBase) =>
  [
    ...view.positions.A.claims,
    ...view.positions.B.claims,
    ...view.gaps,
    ...view.gaps.flatMap((gap) => gap.answers),
  ].flatMap((item) => (item.hold === null ? [] : [{ item, hold: item.hold }]));
const phases: readonly Phase[] = [
  'invited',
  'declined',
  'withdrawn',
  'briefing',
  'sealing',
  'reviewing',
  'escalated',
  'recording',
  'closed',
];

describe('FakeEngine', () => {
  it('lists every scripted breakout when no breakout is selected', async () => {
    const view = await new FakeEngine().panel({ workItemKey: 'KAN-1', collabId: null, actor });
    expect(view.phase).toBe('none');
    expect(view.breakouts.map((breakout) => breakout.collabId)).toEqual(
      Object.values(scriptedCollabs),
    );
  });

  it.each(phases)('returns a %s view for its scripted breakout', async (phase) => {
    const view = await new FakeEngine().panel({
      workItemKey: 'KAN-1',
      collabId: scriptedCollabs[phase],
      actor,
    });
    expect(view.phase).toBe(phase);
    expect(view.workItemKey).toBe('KAN-1');
  });

  it('scripts a replayed run and what each agent could see', async () => {
    const engine: EngineApi = new FakeEngine();
    const replay = await engine.openReplay({
      collabId: scriptedCollabs.sealing,
      actor: { accountId: 'account-1', actAs: 'A' },
    });
    expect(replay).toMatchObject({ ok: true, collabId: scriptedCollabs.replay });
    const asA = { accountId: 'account-1', actAs: 'A' } as const;
    const view = await engine.panel({
      workItemKey: 'KAN-1',
      collabId: scriptedCollabs.replay,
      actor: asA,
    });
    expect(view).toMatchObject({ phase: 'reviewing', replayed: true });
    const seen = await engine.agentView({
      collabId: scriptedCollabs.replay,
      turnId: turnOf(view, 'A', 'position').turnId,
      actor: asA,
    });
    expect(seen).toMatchObject({ ok: true, value: { route: 'replay' } });
  });

  it.each(['A', 'B'] as const)(
    'scripts one card and two memory items first in seat %s, and its card as present',
    async (seat) => {
      const engine = new FakeEngine();
      const asSeat = { accountId: 'account-1', actAs: seat };
      const view = await engine.panel({
        workItemKey: 'KAN-1',
        collabId: scriptedCollabs.escalated,
        actor: asSeat,
      });
      expect(view.phase === 'none' ? null : view.seats[seat].cardStatus).toBe('present');
      const seen = await engine.agentView({
        collabId: scriptedCollabs.escalated,
        turnId: turnOf(view, seat, 'position').turnId,
        actor: asSeat,
      });
      if (!seen.ok) throw new Error(seen.error.message);
      expect(seen.value.objects.slice(0, 3).map((item) => item.kind)).toEqual([
        'card',
        'memory',
        'memory',
      ]);
      expect(seen.value.objects.filter((item) => item.kind === 'card')).toHaveLength(1);
      expect(seen.value.objects.filter((item) => item.kind === 'memory')).toHaveLength(2);
    },
  );

  it('scripts a setup view that names its active check set beside each route ping', async () => {
    const view = await new FakeEngine().setup();
    expect(view.connectivity).toMatchObject({
      activeCheckSet: 'held-answer',
      routes: [
        { route: 'cloudflare', ok: true },
        { route: 'groq', ok: true },
      ],
    });
  });
});

describe('FakeEngine permissions, as seat A (the initiator) and as seat B', () => {
  const panelAs = (phase: 'briefing' | 'reviewing', actAs: SeatId) =>
    new FakeEngine().panel({
      workItemKey: 'KAN-1',
      collabId: scriptedCollabs[phase],
      actor: { accountId: 'account-1', actAs },
    });

  it("takes a real breakout's seat from the account, whichever seat the viewer asks to act as", async () => {
    const invitedAs = (accountId: string, actAs: SeatId | null) =>
      new FakeEngine().panel({
        workItemKey: 'KAN-1',
        collabId: scriptedCollabs.invited,
        actor: { accountId, actAs },
      });
    const initiator = await invitedAs(scriptedAccounts.A, 'B');
    expect(initiator).toMatchObject({
      viewer: { actingAs: 'A' },
      canWithdraw: true,
      canAccept: false,
      canDecline: false,
      seats: { A: { actable: true }, B: { actable: false } },
    });
    const invitee = await invitedAs(scriptedAccounts.B, 'A');
    expect(invitee).toMatchObject({
      viewer: { actingAs: 'B' },
      canWithdraw: false,
      canAccept: true,
      canDecline: true,
      seats: { A: { actable: false }, B: { actable: true } },
    });
    expect(await invitedAs('account-outsider', 'B')).toMatchObject({
      viewer: { actingAs: null },
      canWithdraw: false,
      canAccept: false,
      canDecline: false,
      canSeeLog: false,
      seats: { A: { actable: false }, B: { actable: false } },
    });
  });

  it("refuses a command that the viewer's view does not offer, and runs it for the seat that may", async () => {
    const engine: EngineApi = new FakeEngine();
    const invited = scriptedCollabs.invited;
    const as = (accountId: string, actAs: SeatId | null) => ({ accountId, actAs });
    const refused = { ok: false, error: { code: 'not-allowed' } };
    const readLenses = () => Promise.reject(new Error('the fake reads no lens'));

    expect(
      await engine.acceptInvite({
        collabId: invited,
        actor: as(scriptedAccounts.A, 'B'),
        readLenses,
      }),
    ).toMatchObject(refused);
    expect(
      await engine.acceptInvite({
        collabId: invited,
        actor: as(scriptedAccounts.B, null),
        readLenses,
      }),
    ).toMatchObject({ ok: true, phase: 'briefing' });
    expect(
      await engine.withdraw({ collabId: invited, actor: as(scriptedAccounts.B, 'A') }),
    ).toMatchObject(refused);
    expect(
      await engine.withdraw({ collabId: invited, actor: as(scriptedAccounts.A, null) }),
    ).toMatchObject({ ok: true, phase: 'withdrawn' });

    const stance = `${scriptedCollabs.escalated}:decision:stance`;
    const decide = (actAs: SeatId | null) =>
      engine.decide({
        collabId: scriptedCollabs.escalated,
        actor: as('account-1', actAs),
        decisionId: stance,
        choice: 'A',
        ownText: null,
      });
    expect(await decide('B')).toMatchObject(refused);
    expect(await decide(null)).toMatchObject(refused);
    expect(await decide('A')).toMatchObject({ ok: true, phase: 'recording' });
    expect(
      await engine.openReplay({ collabId: scriptedCollabs.sealing, actor: as('account-1', null) }),
    ).toMatchObject(refused);
  });

  it('lets only the initiator withdraw, edit the brief and approve it', async () => {
    const flags = { canWithdraw: true, canEditBrief: true, canApprove: true };
    expect(await panelAs('briefing', 'A')).toMatchObject(flags);
    expect(await panelAs('briefing', 'B')).toMatchObject({
      canWithdraw: false,
      canEditBrief: false,
      canApprove: false,
    });
  });

  it("shows A's held items to A with share and decline, and to B withheld without them", async () => {
    const held = async (actAs: SeatId) => {
      const view = await panelAs('reviewing', actAs);
      if (view.phase !== 'reviewing') throw new Error(`expected reviewing, got ${view.phase}`);
      expect(view.canWithdraw).toBe(false);
      return {
        claim: view.positions.A.claims.find((claim) => claim.id === 'A:1'),
        gap: view.gaps.find((gap) => gap.raisedBy === 'A'),
        ask: view.asks.find((ask) => ask.fromSeat === 'A')?.question,
      };
    };
    const owner = { status: 'held', canShare: true, canDecline: true };
    const other = { status: 'held', canShare: false, canDecline: false };

    const a = await held('A');
    expect(a.claim).toMatchObject({ visibility: 'visible', hold: owner });
    expect(a.gap).toMatchObject({ visibility: 'visible', hold: owner });
    expect(a.ask).toMatchObject({ visibility: 'visible' });

    const b = await held('B');
    expect(b.claim).toEqual({ id: 'A:1', visibility: 'withheld', hold: other });
    expect(b.gap).toMatchObject({ visibility: 'withheld', hold: other });
    expect(b.gap).not.toHaveProperty('text');
    expect(b.ask).toEqual({ visibility: 'withheld' });
  });
});

describe('FakeEngine revealed scripts', () => {
  const revealedKeys = ['reviewing', 'escalated', 'recording', 'closed', 'replay'] as const;
  const revealedAs = async (key: (typeof revealedKeys)[number], actAs: SeatId) => {
    const view = await new FakeEngine().panel({
      workItemKey: 'KAN-1',
      collabId: scriptedCollabs[key],
      actor: { accountId: 'account-1', actAs },
    });
    if (!('gaps' in view)) throw new Error(`expected a revealed view, got ${view.phase}`);
    return view;
  };
  it('expires every hold still held at close, withheld from the other seat, with no share or decline', async () => {
    const expired = { status: 'expired', canShare: false, canDecline: false };
    const owner = holdsOf(await revealedAs('closed', 'A'));
    expect(owner.length).toBeGreaterThan(0);
    for (const { item, hold } of owner) {
      expect(hold).toEqual(expired);
      expect(item.visibility).toBe('visible');
    }
    for (const { item, hold } of holdsOf(await revealedAs('closed', 'B'))) {
      expect(hold).toEqual(expired);
      expect(item).not.toHaveProperty('text');
    }
    const share = await new FakeEngine().share({
      collabId: scriptedCollabs.closed,
      actor: { accountId: 'account-1', actAs: 'A' },
      itemKind: 'claim',
      itemId: 'A:1',
    });
    expect(share).toMatchObject({ ok: false, error: { code: 'not-allowed' } });
  });

  it.each(revealedKeys)(
    'flags echo on the %s script exactly when both stances match and their citations overlap by half',
    async (key) => {
      const view = await revealedAs(key, 'A');
      const cited = (seat: SeatId) =>
        new Set(
          view.positions[seat].claims
            .flatMap((claim) => (claim.visibility === 'visible' ? claim.citations : []))
            .flatMap((object) => (object.kind === 'object' ? [object.objectId] : [])),
        );
      const [a, b] = [cited('A'), cited('B')];
      const jaccard = [...a].filter((id) => b.has(id)).length / new Set([...a, ...b]).size;
      const stanceOf = (seat: SeatId) => {
        const { stance } = view.positions[seat];
        return stance.visibility === 'visible' ? stance.text : null;
      };
      const echo = stanceOf('A') !== null && stanceOf('A') === stanceOf('B') && jaccard >= 0.5;
      expect(view.echo).toEqual({ detected: echo, mode: echo ? 'devils-advocate' : 'normal' });
      expect(echo).toBe(key === 'replay');
    },
  );

  it.each(revealedKeys)(
    'derives gaps and asks on the %s script only from a review that is done',
    async (key) => {
      const view = await revealedAs(key, 'A');
      for (const seat of ['A', 'B'] as const) {
        const review = view.turns.find((turn) => turn.seat === seat && turn.kind === 'review');
        if (review?.status === 'done') continue;
        expect(view.gaps.filter((gap) => gap.raisedBy === seat)).toEqual([]);
        expect(view.asks.filter((ask) => ask.fromSeat === seat)).toEqual([]);
      }
    },
  );

  it('scripts a held answer that its owner may share or decline and the other seat sees withheld', async () => {
    const heldAnswer = async (actAs: SeatId) =>
      (await revealedAs('escalated', actAs)).gaps
        .flatMap((gap) => gap.answers)
        .find((answer) => answer.hold !== null);
    const owner = await heldAnswer('A');
    expect(owner).toMatchObject({
      visibility: 'visible',
      hold: { status: 'held', canShare: true, canDecline: true },
    });
    const other = await heldAnswer('B');
    expect(other).toMatchObject({
      visibility: 'withheld',
      hold: { status: 'held', canShare: false, canDecline: false },
    });
    expect(other).not.toHaveProperty('text');
    const shareAs = (actAs: SeatId) =>
      new FakeEngine().share({
        collabId: scriptedCollabs.escalated,
        actor: { accountId: 'account-1', actAs },
        itemKind: 'answer',
        itemId: owner?.askId ?? '',
      });
    expect(await shareAs('A')).toMatchObject({ ok: true, phase: 'escalated' });
    expect(await shareAs('B')).toMatchObject({ ok: false, error: { code: 'not-allowed' } });
  });
});

describe('FakeEngine audit views', () => {
  const as = (actAs: SeatId | null) => ({ accountId: 'account-1', actAs });
  const objectIds = (objects: readonly { readonly object: ObjectRefView }[]) =>
    objects.flatMap(({ object }) => (object.kind === 'object' ? [object.objectId] : []));
  const notAllowed = { ok: false, error: { code: 'not-allowed' } };

  it("shows the other seat's card, private memory and private page as private objects of their kind", async () => {
    const engine = new FakeEngine();
    const inputsOf = async (actAs: SeatId) => {
      const view = await engine.panel({
        workItemKey: 'KAN-1',
        collabId: scriptedCollabs.escalated,
        actor: as(actAs),
      });
      const seen = await engine.agentView({
        collabId: scriptedCollabs.escalated,
        turnId: turnOf(view, 'A', 'position').turnId,
        actor: as(actAs),
      });
      if (!seen.ok) throw new Error(seen.error.message);
      return seen.value.objects.map((item) =>
        item.object.kind === 'object' ? item.object.objectId : `${item.kind}: private`,
      );
    };
    expect(await inputsOf('A')).toEqual([
      'confluence:2001',
      'history:alex-offline-mode',
      'history:alex-pricing',
      'jira:KAN-1',
      'confluence:1001',
      'confluence:1002',
      'confluence:1003',
    ]);
    expect(await inputsOf('B')).toEqual([
      'card: private',
      'history:alex-offline-mode',
      'memory: private',
      'jira:KAN-1',
      'confluence:1001',
      'confluence:1002',
      'page: private',
    ]);
  });

  it('refuses the inputs and the log that the view does not offer', async () => {
    const engine = new FakeEngine();
    const escalated = await engine.panel({
      workItemKey: 'KAN-1',
      collabId: scriptedCollabs.escalated,
      actor: as(null),
    });
    const position = turnOf(escalated, 'A', 'position');
    expect(position.canSeeInputs).toBe(false);
    expect(
      await engine.agentView({
        collabId: scriptedCollabs.escalated,
        turnId: position.turnId,
        actor: as(null),
      }),
    ).toMatchObject(notAllowed);
    expect(
      await engine.log({ collabId: scriptedCollabs.escalated, actor: as(null) }),
    ).toMatchObject(notAllowed);

    const sealing = await engine.panel({
      workItemKey: 'KAN-1',
      collabId: scriptedCollabs.sealing,
      actor: as('A'),
    });
    const waiting = turnOf(sealing, 'B', 'position');
    expect(waiting.canSeeInputs).toBe(false);
    expect(
      await engine.agentView({
        collabId: scriptedCollabs.sealing,
        turnId: waiting.turnId,
        actor: as('A'),
      }),
    ).toMatchObject(notAllowed);
    expect(
      await engine.log({
        collabId: scriptedCollabs.declined,
        actor: { accountId: scriptedAccounts.A, actAs: null },
      }),
    ).toMatchObject(notAllowed);
  });

  it.each(['sealing', 'reviewing', 'escalated', 'recording', 'closed', 'replay'] as const)(
    'reports each done turn of the %s script with its own kind, on its work item, without the removed brief item',
    async (key) => {
      const engine = new FakeEngine();
      const view = await engine.panel({
        workItemKey: 'SYNC-12',
        collabId: scriptedCollabs[key],
        actor: as('B'),
      });
      if (!('brief' in view)) throw new Error(`expected a briefed view, got ${view.phase}`);
      const removed = objectIds(view.brief.filter((item) => item.status === 'removed'));
      expect(removed).not.toEqual([]);
      const done = view.turns.filter((turn) => turn.status === 'done');
      expect(done).not.toEqual([]);
      for (const turn of done) {
        const seen = await engine.agentView({
          collabId: scriptedCollabs[key],
          turnId: turn.turnId,
          actor: as('B'),
        });
        if (!seen.ok) throw new Error(seen.error.message);
        expect(seen.value).toMatchObject({ seat: turn.seat, kind: turn.kind, route: turn.route });
        const ids = objectIds(seen.value.objects);
        expect(ids).toContain('jira:SYNC-12');
        expect(ids.filter((id) => id.startsWith('jira:') && id !== 'jira:SYNC-12')).toEqual([]);
        expect(ids.filter((id) => removed.includes(id))).toEqual([]);
      }
    },
  );

  it('retries a failed turn by the id its view gives on any work item', async () => {
    const engine = new FakeEngine();
    const view = await engine.panel({
      workItemKey: 'SYNC-12',
      collabId: scriptedCollabs.reviewing,
      actor: as('A'),
    });
    const failed = turnOf(view, 'B', 'review');
    expect(failed.status).toBe('failed');
    const retryAs = (actAs: SeatId | null) =>
      engine.retryTurn({
        collabId: scriptedCollabs.reviewing,
        turnId: failed.turnId,
        actor: as(actAs),
      });
    expect(await retryAs('A')).toMatchObject({ ok: true, phase: 'reviewing' });
    expect(await retryAs(null)).toMatchObject(notAllowed);
  });

  it('logs each script by its phase: no reveal before the reveal, and decisions and expiries at close', async () => {
    const engine = new FakeEngine();
    const effectsOf = async (key: keyof typeof scriptedCollabs, actor: Actor) => {
      const log = await engine.log({ collabId: scriptedCollabs[key], actor });
      if (!log.ok) throw new Error(log.error.message);
      const times = log.value.entries.map((entry) => entry.at);
      expect(times).toEqual([...times].sort());
      return log.value.entries.map((entry) => entry.effect);
    };
    expect(await effectsOf('invited', { accountId: scriptedAccounts.A, actAs: null })).toEqual([
      'read',
      'invite',
    ]);
    expect(await effectsOf('briefing', as('A'))).not.toContain('reveal');
    const reviewing = await effectsOf('reviewing', as('A'));
    expect(reviewing).toContain('reveal');
    expect(reviewing.filter((effect) => effect === 'decide' || effect === 'expire')).toEqual([]);

    const closedView = await engine.panel({
      workItemKey: 'KAN-1',
      collabId: scriptedCollabs.closed,
      actor: as('A'),
    });
    if (closedView.phase !== 'closed') throw new Error(`expected closed, got ${closedView.phase}`);
    const closed = await effectsOf('closed', as('A'));
    expect(closed.filter((effect) => effect === 'decide')).toHaveLength(
      closedView.decisions.filter((decision) => decision.status === 'decided').length,
    );
    expect(closed.filter((effect) => effect === 'expire')).toHaveLength(holdsOf(closedView).length);
    expect(closed.at(-1)).toBe('expire');
  });
});
