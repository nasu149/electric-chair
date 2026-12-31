import { describe, it, expect } from 'vitest';
import {
  RULES_V1,
  PLAYERS,
  ROLES,
  snapshotSchema,
  type CellId,
  type CommandBody,
  type Role,
} from '@pulse-grid/shared';
import { applyCommand, createTurn, initialState, initialStats } from '../src/domain/engine.js';
import { assertInvariants } from '../src/domain/invariants.js';
import { chooseHint, evaluateEnd, scoreTurn } from '../src/domain/scoring.js';
import { project } from '../src/service/projection.js';
import type { RandomSource } from '../src/domain/types.js';

function fake(n = 0): RandomSource {
  let id = 0;
  return { int: (max) => n % max, id: () => String(++id).padStart(32, '0') };
}
const ready = () => {
  const s = initialState('a'.repeat(32));
  s.connected = { HOST: true, A: true, B: true };
  for (const p of PLAYERS) s.seats[p] = { claimed: true, name: p, ready: true };
  return s;
};
function runner(rng = fake()) {
  let s = ready();
  const cmd = (actor: Role, body: CommandBody) => {
    s = applyCommand(s, actor, body, rng);
    assertInvariants(s);
    return s;
  };
  const turn = (trap: CellId, pick: CellId, hint = false) => {
    const t = s.match!.turn;
    cmd(t.setter, { type: 'trap.lock', payload: { cellId: trap } });
    if (hint) cmd(t.collector, { type: 'hint.use', payload: {} });
    cmd(t.collector, { type: 'draft.set', payload: { cellId: pick } });
    cmd(t.collector, { type: 'collect.lock', payload: {} });
    cmd(t.setter, { type: 'turn.reveal', payload: {} });
    return s;
  };
  const start = () => cmd('HOST', { type: 'match.start', payload: {} });
  const next = () => cmd('HOST', { type: 'match.next', payload: {} });
  return {
    cmd,
    turn,
    start,
    next,
    get state() {
      return s;
    },
  };
}
function runSequence(sequence: [CellId, CellId, boolean?][], rng = fake()) {
  const game = runner(rng);
  game.start();
  sequence.forEach(([trap, pick, hint], i) => {
    game.turn(trap, pick, hint);
    if (i < sequence.length - 1) {
      expect(game.state.phase).toBe('RESULT');
      game.next();
    }
  });
  return game;
}
describe('agreed scoring rules and hint', () => {
  it('U21 requires both claimed, ready seats and all three connections', () => {
    const start = (s: ReturnType<typeof ready>) =>
      applyCommand(s, 'HOST', { type: 'match.start', payload: {} }, fake());
    for (const p of PLAYERS) {
      const missing = ready();
      missing.seats[p] = { claimed: false, name: null, ready: false };
      expect(() => start(missing)).toThrow();
      const unready = ready();
      unready.seats[p].ready = false;
      expect(() => start(unready)).toThrow();
    }
    for (const role of ROLES) {
      const offline = ready();
      offline.connected[role] = false;
      expect(() => start(offline)).toThrow();
    }
  });
  it.each([0, 1, 8, 39])(
    'U06 resets %i points and preserves the other player and the panel',
    (score) => {
      const stats = { A: { ...initialStats(), score }, B: { ...initialStats(), score: 13 } };
      const turn = { ...createTurn(1, 'A'), trap: 11, draft: 11, lockedPick: 11 } as const;
      const result = scoreTurn(stats, [1, 11], turn);
      expect(result.nextAvailable).toEqual([1, 11]);
      expect(result.nextStats).toEqual({ A: { ...initialStats(), missedTurns: 1 }, B: stats.B });
      expect(result.result.deltas).toEqual({ A: 0 - score, B: 0 });
      expect(stats.A.score).toBe(score);
    },
  );
  it('U02 alternates both starting roles through the defensive bound', () => {
    for (const first of PLAYERS) {
      for (let n = 1; n <= 16; n++) {
        const turn = createTurn(n, first);
        expect(turn.collector === first).toBe(n % 2 === 1);
        expect(turn.setter).not.toBe(turn.collector);
      }
    }
  });
  it('U16 checks every command and role against the permitted transitions at each phase', () => {
    const g = runner();
    const commands: CommandBody[] = [
      { type: 'player.update', payload: { name: 'New' } },
      { type: 'player.ready', payload: { ready: false } },
      { type: 'match.start', payload: {} },
      { type: 'trap.lock', payload: { cellId: 9 } },
      { type: 'draft.set', payload: { cellId: 12 } },
      { type: 'hint.use', payload: {} },
      { type: 'collect.lock', payload: {} },
      { type: 'turn.reveal', payload: {} },
      { type: 'match.next', payload: {} },
      { type: 'match.rematch', payload: {} },
      { type: 'room.close', payload: {} },
    ];
    function check(allowed: Record<Role, CommandBody['type'][]>) {
      const before = structuredClone(g.state);
      for (const role of ROLES) {
        for (const cmd of commands) {
          const run = () => applyCommand(g.state, role, cmd, fake());
          if (allowed[role].includes(cmd.type)) assertInvariants(run());
          else expect(run, `${g.state.phase} ${role} ${cmd.type}`).toThrow();
        }
      }
      expect(g.state).toEqual(before);
    }
    const lobby: CommandBody['type'][] = ['player.update', 'player.ready'];
    check({ HOST: ['match.start', 'room.close'], A: lobby, B: lobby });
    g.start();
    check({ HOST: ['room.close'], A: [], B: ['trap.lock'] });
    g.cmd('B', { type: 'trap.lock', payload: { cellId: 9 } });
    g.cmd('A', { type: 'draft.set', payload: { cellId: 12 } });
    check({ HOST: ['room.close'], A: ['draft.set', 'hint.use', 'collect.lock'], B: [] });
    g.cmd('A', { type: 'collect.lock', payload: {} });
    check({ HOST: ['room.close'], A: [], B: ['turn.reveal'] });
    g.cmd('B', { type: 'turn.reveal', payload: {} });
    check({ HOST: ['room.close', 'match.next'], A: [], B: [] });
    g.next();
    check({ HOST: ['room.close'], A: ['trap.lock'], B: [] });
    for (const pick of [1, 11, 2, 10, 3, 7] as const) {
      g.turn(9, pick);
      if (g.state.phase === 'RESULT') g.next();
    }
    check({ HOST: ['room.close', 'match.rematch'], A: [], B: [] });
    g.cmd('HOST', { type: 'room.close', payload: {} });
    check({ HOST: [], A: [], B: [] });
  });
  it('U18/U32 rejects inconsistent roles, hints and an unfinished turn after a win', () => {
    const g = runSequence([
      [9, 12, true],
      [9, 1],
    ]);
    g.next();
    g.cmd('B', { type: 'trap.lock', payload: { cellId: 9 } });
    for (const hint of [9, 12, 2] as const) {
      const bad = structuredClone(g.state);
      bad.match!.turn.hintSafe = hint;
      expect(() => assertInvariants(bad)).toThrow();
    }
    const bad = structuredClone(g.state);
    bad.match!.turn.setter = 'A';
    expect(() => assertInvariants(bad)).toThrow();
    const terminal = runSequence([
      [9, 12],
      [9, 1],
      [9, 11],
      [9, 2],
      [9, 10],
      [9, 3],
      [9, 7],
    ]).state;
    terminal.match!.turn = createTurn(8, 'A');
    terminal.phase = 'CLOSED';
    expect(() => assertInvariants(terminal)).toThrow();
  });
  it('rejects a premature result in a public snapshot even if privateTurn is absent', () => {
    const g = runSequence([[9, 12, true]]);
    const view = project(g.state, 'HOST');
    for (const phase of ['CHOOSE', 'WAIT_REVEAL'] as const)
      expect(snapshotSchema.safeParse({ ...view, phase }).success).toBe(false);
    g.next();
    const next = project(g.state, 'HOST');
    expect(snapshotSchema.safeParse(next).success).toBe(true);
    next.match!.history[0]!.turnNumber = 2;
    expect(snapshotSchema.safeParse(next).success).toBe(false);
  });
  it('starts with the complete shared board and zero scores', () => {
    const g = runner();
    const s = g.start();
    expect(s.match?.available).toEqual([...RULES_V1.cells]);
    expect(s.match?.stats).toEqual({ A: initialStats(), B: initialStats() });
  });
  it('G01 reaches exactly 40 immediately, removing only safe panels', () => {
    const g = runSequence([
      [9, 12, true],
      [11, 1],
      [10, 11],
      [3, 2],
      [7, 10],
      [8, 3],
      [4, 7],
    ]);
    expect(g.state.phase).toBe('FINISHED');
    expect(g.state.match).toMatchObject({
      stats: { A: { score: 40, hintUsed: true }, B: { score: 6, hintUsed: false } },
      outcome: 'A',
      endReason: 'TARGET_SCORE',
      available: [4, 5, 6, 8, 9],
    });
    expect(g.state.match?.history).toHaveLength(7);
    expect(() => g.next()).toThrow();
  });
  it('above 40 wins; 39 alone does not', () => {
    const over = runSequence([
      [9, 12],
      [11, 1],
      [10, 11],
      [3, 2],
      [7, 10],
      [8, 3],
      [4, 8],
    ]).state;
    expect(over.phase).toBe('FINISHED');
    expect(over.match).toMatchObject({
      stats: { A: { score: 41 } },
      outcome: 'A',
      endReason: 'TARGET_SCORE',
    });
    const g = runSequence([
      [9, 12],
      [11, 1],
      [10, 11],
      [3, 2],
      [7, 10],
      [8, 3],
      [4, 6],
    ]);
    expect(g.state.phase).toBe('RESULT');
    expect(g.state.match?.stats.A.score).toBe(39);
  });
  it('G02 loss resets ALL accumulated score, repeated trap remains, third hit wins for setter', () => {
    const g = runSequence([
      [9, 12],
      [11, 1],
      [11, 11],
      [11, 2],
      [11, 11],
      [11, 3],
      [11, 11],
    ]);
    expect(g.state.match).toMatchObject({
      stats: { A: { score: 0, missedTurns: 3 }, B: { score: 6, missedTurns: 0 } },
      outcome: 'B',
      endReason: 'THREE_MISSES',
    });
    expect(g.state.match?.available).toContain(11);
    expect(g.state.match?.history[2]?.deltas.A).toBe(-12);
    expect(g.state.match?.history[4]?.deltas.A).toBe(0);
  });
  it('G03 longest possible legal game ties 38:38 with exactly one panel left', () => {
    const sequence: [CellId, CellId, boolean?][] = [
      [12, 12],
      [12, 12],
      [12, 12],
      [12, 12],
      ...[1, 5, 3, 6, 4, 7, 8, 9, 10, 11, 12].map((n) => [2, n] as [CellId, CellId]),
    ];
    const g = runSequence(sequence);
    expect(g.state.match).toMatchObject({
      outcome: 'DRAW',
      endReason: 'LAST_PANEL',
      available: [2],
      stats: { A: { score: 38, missedTurns: 2 }, B: { score: 38, missedTurns: 2 } },
    });
    expect(g.state.match?.turn.number).toBe(15);
    const final = runSequence(sequence.slice(0, -1));
    final.next();
    final.cmd('B', { type: 'trap.lock', payload: { cellId: 2 } });
    final.cmd('A', { type: 'hint.use', payload: {} });
    expect(final.state.match?.turn).toMatchObject({ hintSafe: 12, draft: null });
    final.cmd('A', { type: 'draft.set', payload: { cellId: 2 } });
    final.cmd('A', { type: 'collect.lock', payload: {} });
    final.cmd('B', { type: 'turn.reveal', payload: {} });
    expect(final.state.match).toMatchObject({
      outcome: 'B',
      endReason: 'THREE_MISSES',
      available: [2, 12],
    });
    expect(() => final.next()).toThrow();
  });
  it('16 is solely a defensive bound, different final scores compare correctly', () => {
    const s = { A: { ...initialStats(), score: 20 }, B: { ...initialStats(), score: 19 } };
    expect(evaluateEnd(s, [1, 2], createTurn(16, 'A'))).toEqual({
      outcome: 'A',
      endReason: 'TURN_LIMIT',
    });
    expect(evaluateEnd(s, [1], createTurn(3, 'A'))).toEqual({
      outcome: 'A',
      endReason: 'LAST_PANEL',
    });
    expect(evaluateEnd({ A: s.B, B: s.A }, [1], createTurn(3, 'A'))?.outcome).toBe('B');
    expect(() => createTurn(17, 'A')).toThrow();
    expect(() => createTurn(0, 'A')).toThrow();
    expect(() => createTurn(1.1, 'A')).toThrow();
  });
  it('hint gives only a safe available number, never changes candidate or score', () => {
    const g = runner(fake(0));
    g.start();
    g.cmd('B', { type: 'trap.lock', payload: { cellId: 9 } });
    g.cmd('A', { type: 'draft.set', payload: { cellId: 9 } });
    g.cmd('A', { type: 'hint.use', payload: {} });
    expect(g.state.match?.turn).toMatchObject({ hintSafe: 1, draft: 9 });
    expect(g.state.match?.stats.A).toEqual({ ...initialStats(), hintUsed: true });
    expect(project(g.state, 'HOST')).not.toHaveProperty('privateTurn');
    expect(project(g.state, 'A').privateTurn).toEqual({ hintSafe: 1 });
    expect(project(g.state, 'B').privateTurn).toEqual({ trap: 9 });
    expect(() => g.cmd('A', { type: 'hint.use', payload: {} })).toThrow();
    g.cmd('A', { type: 'collect.lock', payload: {} });
    g.cmd('B', { type: 'turn.reveal', payload: {} });
    expect(g.state.match?.stats.A).toMatchObject({ missedTurns: 1, hintUsed: true, score: 0 });
    expect(project(g.state, 'HOST').match?.history[0]?.hintSafe).toBe(1);
    g.next();
    g.turn(1, 2, true);
    g.next();
    g.cmd('B', { type: 'trap.lock', payload: { cellId: 9 } });
    expect(() => g.cmd('A', { type: 'hint.use', payload: {} })).toThrow();
  });
  it('hint uses uniform candidate index including when 2 remain', () => {
    for (let i = 0; i < 3; i++) expect(chooseHint([1, 4, 9, 12], 9, fake(i))).toBe([1, 4, 12][i]);
    expect(chooseHint([2, 12], 2, fake())).toBe(12);
    expect(() => chooseHint([2], 2, fake())).toThrow();
  });
  it('successful rematch resets board and hints and flips first player', () => {
    const g = runSequence([
      [9, 12, true],
      [11, 1],
      [10, 11],
      [3, 2],
      [7, 10],
      [8, 3],
      [4, 7],
    ]);
    g.cmd('HOST', { type: 'match.rematch', payload: {} });
    expect(g.state.match).toBeNull();
    expect(g.state.seats.A.ready).toBe(false);
    for (const p of PLAYERS) g.cmd(p, { type: 'player.ready', payload: { ready: true } });
    g.start();
    expect(g.state.match?.firstCollector).toBe('B');
    expect(g.state.match?.stats.A.hintUsed).toBe(false);
    expect(g.state.match?.available).toHaveLength(12);
  });
  it('rejects illegal phase, role, removed cells, offline and empty selection', () => {
    const g = runner();
    g.start();
    expect(() => g.cmd('A', { type: 'trap.lock', payload: { cellId: 5 } })).toThrow();
    expect(() => g.cmd('A', { type: 'hint.use', payload: {} })).toThrow();
    g.cmd('B', { type: 'trap.lock', payload: { cellId: 5 } });
    expect(() => g.cmd('A', { type: 'collect.lock', payload: {} })).toThrow();
    expect(() => g.cmd('B', { type: 'hint.use', payload: {} })).toThrow();
    g.cmd('A', { type: 'draft.set', payload: { cellId: 12 } });
    g.cmd('A', { type: 'draft.set', payload: { cellId: null } });
    expect(g.state.match?.turn.draft).toBeNull();
    g.cmd('A', { type: 'draft.set', payload: { cellId: 12 } });
    g.cmd('A', { type: 'collect.lock', payload: {} });
    expect(() => g.cmd('A', { type: 'draft.set', payload: { cellId: 1 } })).toThrow();
    g.cmd('B', { type: 'turn.reveal', payload: {} });
    g.next();
    expect(() => g.cmd('A', { type: 'trap.lock', payload: { cellId: 12 } })).toThrow();
    const offline = structuredClone(g.state);
    offline.connected.B = false;
    expect(() =>
      applyCommand(offline, 'A', { type: 'trap.lock', payload: { cellId: 2 } }, fake()),
    ).toThrow();
  });
  it('invariant checker rejects tampering and domain never mutates the input', () => {
    const s = ready(),
      before = structuredClone(s);
    applyCommand(s, 'HOST', { type: 'match.start', payload: {} }, fake());
    expect(s).toEqual(before);
    const g = runSequence([[1, 12]]);
    const bad = structuredClone(g.state);
    bad.match!.stats.A.score = 2;
    expect(() => assertInvariants(bad)).toThrow();
    const bad2 = structuredClone(g.state);
    bad2.match!.available.push(12);
    expect(() => assertInvariants(bad2)).toThrow();
    const bad3 = structuredClone(g.state);
    bad3.match!.history[0]!.hintSafe = 1;
    expect(() => assertInvariants(bad3)).toThrow();
  });
  it('scores terminal priority and rejects absent locked pick', () => {
    const t = createTurn(1, 'A');
    expect(() => scoreTurn({ A: initialStats(), B: initialStats() }, [1, 2], t)).toThrow();
    expect(
      evaluateEnd({ A: { ...initialStats(), score: 40 }, B: initialStats() }, [1], t)?.endReason,
    ).toBe('TARGET_SCORE');
    expect(
      evaluateEnd({ A: { ...initialStats(), missedTurns: 3 }, B: initialStats() }, [1], t)
        ?.endReason,
    ).toBe('THREE_MISSES');
  });
  it('bounded property test: 300 deterministic randomized matches terminate legally', () => {
    for (let seed = 1; seed <= 300; seed++) {
      let x = seed;
      const rng: RandomSource = {
        int(max) {
          x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
          return x % max;
        },
        id: () => seed.toString(16).padStart(32, '0'),
      };
      const g = runner(rng);
      g.start();
      while (g.state.phase !== 'FINISHED') {
        const m = g.state.match!,
          t = m.turn,
          available = m.available;
        const trap = available[rng.int(available.length)]!;
        g.cmd(t.setter, { type: 'trap.lock', payload: { cellId: trap } });
        if (!m.stats[t.collector].hintUsed && rng.int(4) === 0)
          g.cmd(t.collector, { type: 'hint.use', payload: {} });
        const pick = available[rng.int(available.length)]!;
        g.cmd(t.collector, { type: 'draft.set', payload: { cellId: pick } });
        g.cmd(t.collector, { type: 'collect.lock', payload: {} });
        g.cmd(t.setter, { type: 'turn.reveal', payload: {} });
        if (g.state.phase === 'RESULT') g.next();
        if (g.state.match!.turn.number > 15) throw new Error('invalid turn limit');
      }
      const m = g.state.match!;
      expect(m.turn.number).toBeLessThanOrEqual(15);
      expect(m.history.length).toBe(m.turn.number);
      for (const p of PLAYERS)
        expect(
          m.history.filter((h) => h.collector === p && h.hintSafe !== null).length,
        ).toBeLessThanOrEqual(1);
    }
  }, 30000);
  it('defensive rejection of an unknown command and invalid injected RNG index', () => {
    expect(() =>
      applyCommand(
        ready(),
        'HOST',
        { type: 'unknown', payload: {} } as unknown as CommandBody,
        fake(),
      ),
    ).toThrow();
    expect(() => chooseHint([1, 2], 2, { int: () => 99, id: () => '' })).toThrow();
  });
  it('room.close does not leak an unrevealed private field', () => {
    const g = runner();
    g.start();
    g.cmd('B', { type: 'trap.lock', payload: { cellId: 9 } });
    g.cmd('A', { type: 'hint.use', payload: {} });
    g.cmd('HOST', { type: 'room.close', payload: {} });
    for (const role of ['HOST', 'A', 'B'] as const)
      expect(project(g.state, role)).not.toHaveProperty('privateTurn');
  });
});
