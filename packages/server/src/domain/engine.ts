import {
  RULES_V1,
  otherPlayer,
  ROLES,
  type CommandBody,
  type Role,
  type PlayerId,
  type Stats,
  type Phase,
} from '@pulse-grid/shared';
import { fail, requireThat } from './errors.js';
import { chooseHint, scoreTurn, evaluateEnd } from './scoring.js';
import type { GameState, Match, Turn, RandomSource } from './types.js';
export function initialState(roomId: string): GameState {
  return {
    roomId,
    version: 0,
    phase: 'LOBBY',
    seats: {
      A: { name: null, claimed: false, ready: false },
      B: { name: null, claimed: false, ready: false },
    },
    connected: { HOST: false, A: false, B: false },
    previousFirstCollector: null,
    match: null,
  };
}
export const initialStats = (): Stats => ({
  score: 0,
  safeTurns: 0,
  missedTurns: 0,
  hintUsed: false,
});
export function createTurn(n: number, first: PlayerId): Turn {
  requireThat(Number.isInteger(n) && n >= 1 && n <= RULES_V1.maxTurns, 'ERROR_INTERNAL');
  const collector = n % 2 === 1 ? first : otherPlayer(first);
  return {
    number: n,
    collector,
    setter: otherPlayer(collector),
    trap: null,
    draft: null,
    lockedPick: null,
    hintSafe: null,
  };
}
function phase(s: GameState, expected: Phase) {
  requireThat(s.phase === expected, 'BAD_PHASE');
}
function role(actor: Role, expected: Role) {
  requireThat(actor === expected, 'WRONG_ROLE');
}
function m(s: GameState): Match {
  requireThat(s.match, 'BAD_PHASE');
  return s.match;
}
function bothOnline(s: GameState) {
  requireThat(
    ROLES.every((r) => s.connected[r]),
    'PEER_OFFLINE',
  );
}
export function applyCommand(
  state: GameState,
  actor: Role,
  cmd: CommandBody,
  rng: RandomSource,
): GameState {
  requireThat(state.phase !== 'CLOSED', 'BAD_PHASE');
  const s = structuredClone(state);
  switch (cmd.type) {
    case 'player.update': {
      phase(s, 'LOBBY');
      requireThat(actor !== 'HOST', 'WRONG_ROLE');
      requireThat(s.seats[actor].claimed, 'FORBIDDEN');
      s.seats[actor].name = cmd.payload.name;
      s.seats[actor].ready = false;
      break;
    }
    case 'player.ready': {
      phase(s, 'LOBBY');
      requireThat(actor !== 'HOST', 'WRONG_ROLE');
      requireThat(s.seats[actor].claimed, 'FORBIDDEN');
      requireThat(!cmd.payload.ready || s.seats[actor].name !== null, 'NOT_READY');
      s.seats[actor].ready = cmd.payload.ready;
      break;
    }
    case 'match.start': {
      phase(s, 'LOBBY');
      role(actor, 'HOST');
      bothOnline(s);
      requireThat(
        s.seats.A.claimed && s.seats.B.claimed && s.seats.A.ready && s.seats.B.ready,
        'NOT_READY',
      );
      const first = s.previousFirstCollector
        ? otherPlayer(s.previousFirstCollector)
        : rng.int(2) === 0
          ? 'A'
          : 'B';
      s.match = {
        id: rng.id(),
        firstCollector: first,
        turn: createTurn(1, first),
        available: [...RULES_V1.cells],
        stats: { A: initialStats(), B: initialStats() },
        history: [],
        outcome: null,
        endReason: null,
      };
      s.previousFirstCollector = first;
      s.phase = 'SET_TRAP';
      break;
    }
    case 'trap.lock': {
      phase(s, 'SET_TRAP');
      const match = m(s);
      role(actor, match.turn.setter);
      bothOnline(s);
      requireThat(match.available.includes(cmd.payload.cellId), 'INVALID_SELECTION');
      match.turn.trap = cmd.payload.cellId;
      s.phase = 'CHOOSE';
      break;
    }
    case 'draft.set': {
      phase(s, 'CHOOSE');
      const match = m(s);
      role(actor, match.turn.collector);
      bothOnline(s);
      const n = cmd.payload.cellId;
      requireThat(n === null || match.available.includes(n), 'INVALID_SELECTION');
      match.turn.draft = n;
      break;
    }
    case 'hint.use': {
      phase(s, 'CHOOSE');
      const match = m(s);
      const p = match.turn.collector;
      role(actor, p);
      bothOnline(s);
      requireThat(!match.stats[p].hintUsed, 'HINT_ALREADY_USED');
      requireThat(match.turn.trap !== null, 'ERROR_INTERNAL');
      match.turn.hintSafe = chooseHint(match.available, match.turn.trap, rng);
      match.stats[p].hintUsed = true;
      break;
    }
    case 'collect.lock': {
      phase(s, 'CHOOSE');
      const match = m(s);
      role(actor, match.turn.collector);
      bothOnline(s);
      const n = match.turn.draft;
      requireThat(n !== null && match.available.includes(n), 'INVALID_SELECTION');
      match.turn.lockedPick = n;
      s.phase = 'WAIT_REVEAL';
      break;
    }
    case 'turn.reveal': {
      phase(s, 'WAIT_REVEAL');
      const match = m(s);
      role(actor, match.turn.setter);
      bothOnline(s);
      const r = scoreTurn(match.stats, match.available, match.turn);
      match.stats = r.nextStats;
      match.available = r.nextAvailable;
      match.history.push({ ...r.result, matchId: match.id });
      const end = evaluateEnd(match.stats, match.available, match.turn);
      if (end) {
        match.outcome = end.outcome;
        match.endReason = end.endReason;
        s.phase = 'FINISHED';
      } else s.phase = 'RESULT';
      break;
    }
    case 'match.next': {
      phase(s, 'RESULT');
      role(actor, 'HOST');
      bothOnline(s);
      const match = m(s);
      match.turn = createTurn(match.turn.number + 1, match.firstCollector);
      s.phase = 'SET_TRAP';
      break;
    }
    case 'match.rematch':
      phase(s, 'FINISHED');
      role(actor, 'HOST');
      bothOnline(s);
      s.match = null;
      s.seats.A.ready = false;
      s.seats.B.ready = false;
      s.phase = 'LOBBY';
      break;
    case 'room.close':
      role(actor, 'HOST');
      s.phase = 'CLOSED';
      break;
    default: {
      const never: never = cmd;
      void never;
      fail('BAD_REQUEST');
    }
  }
  return s;
}
