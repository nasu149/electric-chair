import type {
  CellId,
  Phase,
  PlayerId,
  Role,
  Outcome,
  EndReason,
  Seat,
  Stats,
  TurnResult,
} from '@pulse-grid/shared';
export type Turn = {
  number: number;
  collector: PlayerId;
  setter: PlayerId;
  trap: CellId | null;
  draft: CellId | null;
  lockedPick: CellId | null;
  hintSafe: CellId | null;
};
export type Match = {
  id: string;
  firstCollector: PlayerId;
  turn: Turn;
  available: CellId[];
  stats: Record<PlayerId, Stats>;
  history: TurnResult[];
  outcome: Outcome | null;
  endReason: EndReason | null;
};
export type GameState = {
  roomId: string;
  version: number;
  phase: Phase;
  seats: Record<PlayerId, Seat>;
  connected: Record<Role, boolean>;
  previousFirstCollector: PlayerId | null;
  match: Match | null;
};
export type EndDecision = { outcome: Outcome; endReason: EndReason } | null;
export interface RandomSource {
  int(maxExclusive: number): number;
  id(): string;
}
