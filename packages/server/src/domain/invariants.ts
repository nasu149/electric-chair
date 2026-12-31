import { isDeepStrictEqual } from 'node:util';
import {
  RULES_V1,
  PLAYERS,
  type PlayerId,
  type Stats,
  type CellId,
  cellSchema,
  statsSchema,
  idSchema,
} from '@pulse-grid/shared';
import type { GameState, Turn } from './types.js';
import { createTurn, initialStats } from './engine.js';
import { evaluateEnd, scoreTurn } from './scoring.js';
import { fail } from './errors.js';

const check = (ok: unknown): void => {
  if (!ok) fail('ERROR_INTERNAL');
};
const equal = isDeepStrictEqual;

export function assertInvariants(s: GameState): void {
  check(idSchema.safeParse(s.roomId).success && Number.isSafeInteger(s.version) && s.version >= 0);
  for (const p of PLAYERS) {
    const seat = s.seats[p];
    check(seat.claimed || (!seat.ready && seat.name === null && !s.connected[p]));
    check(!seat.ready || seat.name !== null);
  }
  const m = s.match;
  if (s.phase === 'LOBBY') check(m === null);
  if (!m) {
    check(s.phase === 'LOBBY' || s.phase === 'CLOSED');
    return;
  }
  check(idSchema.safeParse(m.id).success && s.previousFirstCollector === m.firstCollector);
  check(PLAYERS.every((p) => statsSchema.safeParse(m.stats[p]).success));
  const t = m.turn;
  const baseline = createTurn(t.number, m.firstCollector);
  check(t.collector === baseline.collector && t.setter === baseline.setter);
  let available: CellId[] = [...RULES_V1.cells];
  let stats: Record<PlayerId, Stats> = { A: initialStats(), B: initialStats() };
  let end: ReturnType<typeof evaluateEnd> = null;
  for (let i = 0; i < m.history.length; i++) {
    const h = m.history[i];
    if (!h) fail('ERROR_INTERNAL');
    const tr = createTurn(i + 1, m.firstCollector);
    check(
      !end &&
        h.matchId === m.id &&
        h.turnNumber === i + 1 &&
        h.collector === tr.collector &&
        h.setter === tr.setter,
    );
    check(
      equal(h.availableBefore, available) &&
        available.includes(h.trap) &&
        available.includes(h.pick),
    );
    if (h.hintSafe !== null) {
      check(
        available.includes(h.hintSafe) && h.hintSafe !== h.trap && !stats[tr.collector].hintUsed,
      );
      stats[tr.collector].hintUsed = true;
    }
    const completed: Turn = {
      ...tr,
      trap: h.trap,
      draft: h.pick,
      lockedPick: h.pick,
      hintSafe: h.hintSafe,
    };
    const result = scoreTurn(stats, available, completed);
    check(equal({ ...result.result, matchId: m.id }, h));
    stats = result.nextStats;
    available = result.nextAvailable;
    end = evaluateEnd(stats, available, completed);
  }
  check(equal(available, m.available));
  const resolved = m.history.length === t.number;
  check(resolved || m.history.length === t.number - 1);
  if (resolved) {
    const last = m.history.at(-1);
    check(
      last &&
        last.trap === t.trap &&
        last.pick === t.draft &&
        last.pick === t.lockedPick &&
        last.hintSafe === t.hintSafe,
    );
  } else {
    check(!end);
    for (const n of [t.trap, t.draft, t.lockedPick, t.hintSafe])
      check(n === null || (cellSchema.safeParse(n).success && available.includes(n)));
    if (t.hintSafe !== null) {
      check(t.trap !== null && t.hintSafe !== t.trap && !stats[t.collector].hintUsed);
      stats[t.collector].hintUsed = true;
    }
  }
  check(equal(stats, m.stats));
  if (s.phase === 'SET_TRAP')
    check(
      !resolved &&
        t.trap === null &&
        t.draft === null &&
        t.lockedPick === null &&
        t.hintSafe === null,
    );
  if (s.phase === 'CHOOSE') check(!resolved && t.trap !== null && t.lockedPick === null);
  if (s.phase === 'WAIT_REVEAL')
    check(!resolved && t.trap !== null && t.lockedPick !== null && t.draft === t.lockedPick);
  if (s.phase === 'RESULT') check(resolved && !end);
  if (s.phase === 'FINISHED')
    check(resolved && end && end.outcome === m.outcome && end.endReason === m.endReason);
  if (s.phase !== 'CLOSED' && s.phase !== 'FINISHED')
    check(!end && m.outcome === null && m.endReason === null && available.length >= 2);
  if (s.phase === 'CLOSED')
    check(
      end
        ? m.outcome === end.outcome && m.endReason === end.endReason
        : m.outcome === null && m.endReason === null,
    );
}
