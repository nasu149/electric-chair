import { z } from 'zod';
import {
  errorCodeSchema,
  ERROR_MESSAGES,
  createResponseSchema,
  configResponseSchema,
  joinResponseSchema,
  inviteSchema,
  type ErrorCode,
  type PlayerId,
} from '@pulse-grid/shared';
import type { HostSession, JoinDraft } from './session';
export class ApiError extends Error {
  constructor(readonly code: ErrorCode) {
    super(ERROR_MESSAGES[code]);
  }
}
async function call<T>(path: string, schema: z.ZodType<T>, options?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...options,
    cache: 'no-store',
    headers: {
      ...(options?.headers ?? {}),
      ...(options?.body ? { 'Content-Type': 'application/json' } : {}),
    },
    signal: AbortSignal.timeout(8000),
  });
  const raw: unknown = await res.json();
  if (!res.ok) {
    const e = z.object({ error: z.object({ code: errorCodeSchema }) }).safeParse(raw);
    throw new ApiError(e.success ? e.data.error.code : 'ERROR_INTERNAL');
  }
  return schema.parse(raw);
}
export const getConfig = () => call('/api/config', configResponseSchema);
export const createRoom = (s: HostSession) =>
  call('/api/rooms', createResponseSchema, {
    method: 'POST',
    body: JSON.stringify({ hostToken: s.hostToken, lanIp: s.lanIp }),
  });
export const rotateInvite = (s: HostSession, playerId: PlayerId) =>
  call('/api/rooms/current/invites/' + playerId, inviteSchema, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + s.hostToken },
    body: JSON.stringify({ roomId: s.roomId }),
  });
export const joinRoom = (s: JoinDraft) =>
  call('/api/join', joinResponseSchema, { method: 'POST', body: JSON.stringify(s) });
export function explain(error: unknown) {
  return error instanceof ApiError
    ? error.message
    : '通信できませんでした。接続を確認して再試行してください。';
}
