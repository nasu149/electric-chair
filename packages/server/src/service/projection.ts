import {
  PROTOCOL_VERSION,
  RULES_V1,
  snapshotSchema,
  type Role,
  type Snapshot,
  type Stats,
  type TurnResult,
} from '@pulse-grid/shared';
import type { GameState } from '../domain/types.js';
const stat = (s: Stats): Stats => ({
  score: s.score,
  safeTurns: s.safeTurns,
  missedTurns: s.missedTurns,
  hintUsed: s.hintUsed,
});
const result = (h: TurnResult): TurnResult => ({
  matchId: h.matchId,
  turnNumber: h.turnNumber,
  collector: h.collector,
  setter: h.setter,
  availableBefore: [...h.availableBefore],
  availableAfter: [...h.availableAfter],
  trap: h.trap,
  pick: h.pick,
  hit: h.hit,
  hintSafe: h.hintSafe,
  deltas: { A: h.deltas.A, B: h.deltas.B },
  scoresAfter: { A: h.scoresAfter.A, B: h.scoresAfter.B },
  missesAfter: { A: h.missesAfter.A, B: h.missesAfter.B },
});
export function project(s: GameState, viewer: Role): Snapshot {
  const match = s.match;
  const seat = (p: 'A' | 'B') => ({
    name: s.seats[p].name,
    claimed: s.seats[p].claimed,
    ready: s.seats[p].ready,
  });
  const view: Snapshot = {
    protocolVersion: PROTOCOL_VERSION,
    rulesId: RULES_V1.id,
    roomId: s.roomId,
    viewer,
    version: s.version,
    phase: s.phase,
    players: { A: seat('A'), B: seat('B') },
    connected: { HOST: s.connected.HOST, A: s.connected.A, B: s.connected.B },
    match: match
      ? {
          id: match.id,
          firstCollector: match.firstCollector,
          maxTurns: RULES_V1.maxTurns,
          available: [...match.available],
          stats: { A: stat(match.stats.A), B: stat(match.stats.B) },
          history: match.history.map(result),
          turn: {
            turnNumber: match.turn.number,
            collector: match.turn.collector,
            setter: match.turn.setter,
            draft: match.turn.draft,
            lockedPick: match.turn.lockedPick,
          },
          outcome: match.outcome,
          endReason: match.endReason,
        }
      : null,
  };
  if (match && (s.phase === 'SET_TRAP' || s.phase === 'CHOOSE' || s.phase === 'WAIT_REVEAL')) {
    if (viewer === match.turn.setter) view.privateTurn = { trap: match.turn.trap };
    else if (viewer === match.turn.collector) view.privateTurn = { hintSafe: match.turn.hintSafe };
  }
  return snapshotSchema.parse(view);
}
