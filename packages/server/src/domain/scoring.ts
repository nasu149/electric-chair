import {
  RULES_V1,
  type CellId,
  type PlayerId,
  type Stats,
  type TurnResult,
} from '@pulse-grid/shared';
import type { Turn, EndDecision, RandomSource } from './types.js';
import { requireThat } from './errors.js';

export function chooseHint(available: readonly CellId[], trap: CellId, rng: RandomSource): CellId {
  requireThat(available.length > 1 && available.includes(trap), 'INVALID_SELECTION');
  const safe = available.filter((n) => n !== trap);
  const chosen = safe[rng.int(safe.length)];
  requireThat(chosen !== undefined, 'ERROR_INTERNAL');
  return chosen;
}
export function scoreTurn(
  stats: Record<PlayerId, Stats>,
  available: readonly CellId[],
  turn: Turn,
) {
  const { collector, setter, trap, lockedPick: pick, hintSafe } = turn;
  requireThat(
    trap !== null && pick !== null && available.includes(trap) && available.includes(pick),
    'INVALID_SELECTION',
  );
  const hit = pick === trap;
  const nextStats = structuredClone(stats);
  const current = nextStats[collector];
  let nextAvailable = [...available];
  if (hit) {
    current.score = 0;
    current.missedTurns += 1;
  } else {
    current.score += pick;
    current.safeTurns += 1;
    nextAvailable = nextAvailable.filter((n) => n !== pick);
  }
  const result: Omit<TurnResult, 'matchId'> = {
    turnNumber: turn.number,
    collector,
    setter,
    availableBefore: [...available],
    availableAfter: [...nextAvailable],
    trap,
    pick,
    hit,
    hintSafe,
    deltas: { A: nextStats.A.score - stats.A.score, B: nextStats.B.score - stats.B.score },
    scoresAfter: { A: nextStats.A.score, B: nextStats.B.score },
    missesAfter: { A: nextStats.A.missedTurns, B: nextStats.B.missedTurns },
  };
  return { nextStats, nextAvailable, result };
}
export function evaluateEnd(
  stats: Record<PlayerId, Stats>,
  available: readonly CellId[],
  turn: Turn,
): EndDecision {
  if (stats[turn.collector].score >= RULES_V1.winScore)
    return { outcome: turn.collector, endReason: 'TARGET_SCORE' };
  if (stats[turn.collector].missedTurns >= RULES_V1.maxMisses)
    return { outcome: turn.setter, endReason: 'THREE_MISSES' };
  const outcome =
    stats.A.score === stats.B.score ? 'DRAW' : stats.A.score > stats.B.score ? 'A' : 'B';
  if (available.length === RULES_V1.minRemaining) return { outcome, endReason: 'LAST_PANEL' };
  if (turn.number >= RULES_V1.maxTurns) return { outcome, endReason: 'TURN_LIMIT' };
  return null;
}
