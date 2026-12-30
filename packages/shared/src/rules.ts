// Reviewed design v0.2. All clients use these constants; the server is authoritative.
export const RULES_V1 = Object.freeze({
  id: 'pulse-grid-hint-v1',
  cells: Object.freeze([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const),
  winScore: 40,
  maxMisses: 3,
  minRemaining: 1,
  maxTurns: 16,
  hintsPerPlayer: 1,
} as const);
export const PROTOCOL_VERSION = 1 as const;
export type CellId = (typeof RULES_V1.cells)[number];
export type PlayerId = 'A' | 'B';
export type Role = 'HOST' | PlayerId;
export type Phase =
  'LOBBY' | 'SET_TRAP' | 'CHOOSE' | 'WAIT_REVEAL' | 'RESULT' | 'FINISHED' | 'CLOSED';
export type Outcome = PlayerId | 'DRAW';
export type EndReason = 'TARGET_SCORE' | 'THREE_MISSES' | 'LAST_PANEL' | 'TURN_LIMIT';
export const PLAYERS = ['A', 'B'] as const;
export const ROLES = ['HOST', 'A', 'B'] as const;
export const otherPlayer = (p: PlayerId): PlayerId => (p === 'A' ? 'B' : 'A');
export const roundNumber = (turn: number) => Math.ceil(turn / 2);
export const END_REASON_LABELS: Record<EndReason, string> = {
  TARGET_SCORE: '40点到達',
  THREE_MISSES: '3回被弾',
  LAST_PANEL: '残り1枚・得点比較',
  TURN_LIMIT: '上限到達・得点比較',
};
export const PHASE_LABELS: Record<Phase, string> = {
  LOBBY: '参加受付',
  SET_TRAP: '罠を設定中',
  CHOOSE: '番号を選択中',
  WAIT_REVEAL: '判定待ち',
  RESULT: '結果',
  FINISHED: '試合終了',
  CLOSED: '部屋終了',
};
