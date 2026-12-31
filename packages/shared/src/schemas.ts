import { z } from 'zod';
import { RULES_V1, PROTOCOL_VERSION } from './rules.js';
export const idSchema = z.string().regex(/^[a-f0-9]{32}$/);
export const tokenSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const versionSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const playerSchema = z.enum(['A', 'B']);
export const roleSchema = z.enum(['HOST', 'A', 'B']);
export const phaseSchema = z.enum([
  'LOBBY',
  'SET_TRAP',
  'CHOOSE',
  'WAIT_REVEAL',
  'RESULT',
  'FINISHED',
  'CLOSED',
]);
export const cellSchema = z.literal(RULES_V1.cells);
export const outcomeSchema = z.enum(['A', 'B', 'DRAW']);
export const endReasonSchema = z.enum(['TARGET_SCORE', 'THREE_MISSES', 'LAST_PANEL', 'TURN_LIMIT']);
export const nameSchema = z
  .string()
  // Validate before trimming so leading and trailing control characters are rejected too.
  .refine(
    // eslint-disable-next-line no-control-regex -- intentionally reject control characters
    (s) => !/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(s),
  )
  .transform((s) => s.trim().normalize('NFC'))
  .refine((s) => [...s].length >= 1 && [...s].length <= 16, '名前は1〜16文字で入力してください');
const empty = z.strictObject({});
const cmd = <T extends string, S extends z.ZodType>(type: T, payload: S) =>
  z.strictObject({ type: z.literal(type), payload });
export const commandBodySchema = z.discriminatedUnion('type', [
  cmd('player.update', z.strictObject({ name: nameSchema })),
  cmd('player.ready', z.strictObject({ ready: z.boolean() })),
  cmd('match.start', empty),
  cmd('trap.lock', z.strictObject({ cellId: cellSchema })),
  cmd('draft.set', z.strictObject({ cellId: cellSchema.nullable() })),
  cmd('hint.use', empty),
  cmd('collect.lock', empty),
  cmd('turn.reveal', empty),
  cmd('match.next', empty),
  cmd('match.rematch', empty),
  cmd('room.close', empty),
]);
export const commandSchema = z.strictObject({
  protocolVersion: z.literal(PROTOCOL_VERSION),
  roomId: idSchema,
  matchId: idSchema.nullable(),
  requestId: idSchema,
  expectedVersion: versionSchema,
  body: commandBodySchema,
});
export type CommandBody = z.infer<typeof commandBodySchema>;
export type CommandEnvelope = z.infer<typeof commandSchema>;
export const ERROR_CODES = [
  'BAD_REQUEST',
  'PROTOCOL_MISMATCH',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'ROOM_EXISTS',
  'ROOM_NOT_FOUND',
  'INVALID_INVITE',
  'INVITE_EXPIRED',
  'INVITE_USED',
  'BAD_PHASE',
  'WRONG_ROLE',
  'NOT_READY',
  'PEER_OFFLINE',
  'INVALID_SELECTION',
  'HINT_ALREADY_USED',
  'STALE_VERSION',
  'ID_REUSE',
  'SESSION_REPLACED',
  'RATE_LIMIT',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA',
  'ERROR_INTERNAL',
] as const;
export const errorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof errorCodeSchema>;
export const ERROR_MESSAGES: Record<ErrorCode, string> = {
  BAD_REQUEST: '入力内容を確認してください。',
  PROTOCOL_MISMATCH: 'アプリのバージョンを確認してください。',
  UNAUTHORIZED: '参加情報が無効です。最新のQRから参加してください。',
  FORBIDDEN: 'この端末からは操作できません。',
  ROOM_EXISTS: 'すでに部屋が作成されています。PCで確認してください。',
  ROOM_NOT_FOUND: '部屋が終了したか、サーバーが再起動しました。',
  INVALID_INVITE: '招待が無効です。最新のQRを読み取ってください。',
  INVITE_EXPIRED: '招待の期限が切れました。PCで再発行してください。',
  INVITE_USED: 'この招待は使用済みです。',
  BAD_PHASE: '現在の進行状態では操作できません。',
  WRONG_ROLE: '今は相手の操作ターンです。',
  NOT_READY: '両者の準備完了を待ってください。',
  PEER_OFFLINE: '接続が復帰するまでお待ちください。',
  INVALID_SELECTION: '残っている番号を選んでください。',
  HINT_ALREADY_USED: 'この試合ではヒントを使用済みです。',
  STALE_VERSION: 'ゲームの状態が更新されました。同期してもう一度操作してください。',
  ID_REUSE: '操作の識別子が重複しました。',
  SESSION_REPLACED: '別のタブで接続されました。',
  RATE_LIMIT: '操作が多すぎます。少し待ってください。',
  PAYLOAD_TOO_LARGE: '送信データが大きすぎます。',
  UNSUPPORTED_MEDIA: 'JSON形式で送信してください。',
  ERROR_INTERNAL: '内部エラーです。PC側で状態を確認してください。',
};
export const ackSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), requestId: idSchema, version: versionSchema }),
  z.strictObject({
    ok: z.literal(false),
    requestId: idSchema.nullable(),
    code: errorCodeSchema,
    message: z.string(),
    currentVersion: versionSchema.optional(),
  }),
]);
export type Ack = z.infer<typeof ackSchema>;
export const seatSchema = z.strictObject({
  name: z.string().nullable(),
  claimed: z.boolean(),
  ready: z.boolean(),
});
export const statsSchema = z.strictObject({
  score: z.number().int().min(0).max(78),
  safeTurns: z.number().int().min(0).max(11),
  missedTurns: z.number().int().min(0).max(3),
  hintUsed: z.boolean(),
});
const playersOf = <T extends z.ZodType>(schema: T) => z.strictObject({ A: schema, B: schema });
const cells = z
  .array(cellSchema)
  .max(12)
  .refine((a) => a.every((n, i) => i === 0 || n > (a[i - 1] ?? 0)), '番号は重複なし・昇順');
const turnNumber = z.number().int().min(1).max(RULES_V1.maxTurns);
export const turnResultSchema = z.strictObject({
  matchId: idSchema,
  turnNumber,
  collector: playerSchema,
  setter: playerSchema,
  availableBefore: cells,
  availableAfter: cells,
  trap: cellSchema,
  pick: cellSchema,
  hit: z.boolean(),
  hintSafe: cellSchema.nullable(),
  deltas: playersOf(z.number().int()),
  scoresAfter: playersOf(z.number().int().min(0).max(78)),
  missesAfter: playersOf(z.number().int().min(0).max(3)),
});
export type TurnResult = z.infer<typeof turnResultSchema>;
export type Stats = z.infer<typeof statsSchema>;
export type Seat = z.infer<typeof seatSchema>;
export const privateTurnSchema = z.union([
  z.strictObject({ trap: cellSchema.nullable() }),
  z.strictObject({ hintSafe: cellSchema.nullable() }),
]);
export const snapshotSchema = z
  .strictObject({
    protocolVersion: z.literal(PROTOCOL_VERSION),
    rulesId: z.literal(RULES_V1.id),
    roomId: idSchema,
    viewer: roleSchema,
    version: versionSchema,
    phase: phaseSchema,
    players: playersOf(seatSchema),
    connected: z.strictObject({ HOST: z.boolean(), A: z.boolean(), B: z.boolean() }),
    match: z
      .strictObject({
        id: idSchema,
        firstCollector: playerSchema,
        maxTurns: z.literal(RULES_V1.maxTurns),
        available: cells,
        stats: playersOf(statsSchema),
        turn: z.strictObject({
          turnNumber,
          collector: playerSchema,
          setter: playerSchema,
          draft: cellSchema.nullable(),
          lockedPick: cellSchema.nullable(),
        }),
        history: z.array(turnResultSchema).max(16),
        outcome: outcomeSchema.nullable(),
        endReason: endReasonSchema.nullable(),
      })
      .nullable(),
    privateTurn: privateTurnSchema.optional(),
  })
  .superRefine((s, ctx) => {
    const active = s.phase === 'SET_TRAP' || s.phase === 'CHOOSE' || s.phase === 'WAIT_REVEAL';
    const priv = s.privateTurn;
    const t = s.match?.turn;
    // A completed result is public only after reveal, including when a room is closed.
    if (s.match && t) {
      const count = s.match.history.length;
      const resolved = s.phase === 'RESULT' || s.phase === 'FINISHED';
      if (
        count > t.turnNumber ||
        (active && count !== t.turnNumber - 1) ||
        (resolved && count !== t.turnNumber) ||
        s.match.history.some((h, i) => h.turnNumber !== i + 1 || h.matchId !== s.match?.id)
      )
        ctx.addIssue({
          code: 'custom',
          path: ['match', 'history'],
          message: 'invalid result history',
        });
    }
    const valid =
      !active || s.viewer === 'HOST'
        ? priv === undefined
        : !!t &&
          (s.viewer === t.setter
            ? !!priv && 'trap' in priv
            : s.viewer === t.collector && !!priv && 'hintSafe' in priv);
    if (!valid)
      ctx.addIssue({
        code: 'custom',
        path: ['privateTurn'],
        message: 'invalid private projection',
      });
  });
export type Snapshot = z.infer<typeof snapshotSchema>;
export const snapshotEventSchema = z.strictObject({
  kind: z.enum(['live', 'sync']),
  view: snapshotSchema,
});
export type SnapshotEvent = z.infer<typeof snapshotEventSchema>;
export const authSchema = z.strictObject({
  protocolVersion: z.literal(PROTOCOL_VERSION),
  roomId: idSchema,
  token: tokenSchema,
});
export const syncSchema = z.strictObject({
  protocolVersion: z.literal(PROTOCOL_VERSION),
  roomId: idSchema,
});
export const createRoomSchema = z.strictObject({
  hostToken: tokenSchema,
  lanIp: z.string().max(15),
});
export const joinSchema = z.strictObject({
  roomId: idSchema,
  inviteToken: tokenSchema,
  playerToken: tokenSchema,
});
export const inviteRequestSchema = z.strictObject({ roomId: idSchema });
export const inviteSchema = z.strictObject({
  playerId: playerSchema,
  joinUrl: z.string().url(),
  expiresAt: z.string().datetime(),
});
export type Invite = z.infer<typeof inviteSchema>;
export const createResponseSchema = z.strictObject({
  roomId: idSchema,
  joinBaseUrl: z.string().url(),
  invites: z.array(inviteSchema).max(2),
});
export type CreateResponse = z.infer<typeof createResponseSchema>;
export const joinResponseSchema = z.strictObject({ roomId: idSchema, playerId: playerSchema });
export const configResponseSchema = z.strictObject({
  protocolVersion: z.literal(PROTOCOL_VERSION),
  port: z.number().int(),
  lanCandidates: z.array(z.string()),
});
