import express, { type Request, type Response, type NextFunction } from 'express';
import {
  createRoomSchema,
  joinSchema,
  inviteRequestSchema,
  playerSchema,
  tokenSchema,
  PROTOCOL_VERSION,
  ERROR_MESSAGES,
  type ErrorCode,
} from '@pulse-grid/shared';
import { isLoopback, normalizeAddress, type Config } from '../config.js';
import { DomainError, requireThat } from '../domain/errors.js';
import type { RoomService } from '../service/room.js';
import { RateLimiter } from '../service/rate.js';

const statuses: Partial<Record<ErrorCode, number>> = {
  BAD_REQUEST: 400,
  PROTOCOL_MISMATCH: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  ROOM_EXISTS: 409,
  ROOM_NOT_FOUND: 410,
  INVALID_INVITE: 401,
  INVITE_EXPIRED: 410,
  INVITE_USED: 409,
  BAD_PHASE: 409,
  RATE_LIMIT: 429,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA: 415,
  ERROR_INTERNAL: 500,
};
export function sendError(res: Response, code: ErrorCode) {
  res.status(statuses[code] ?? 400).json({ error: { code, message: ERROR_MESSAGES[code] } });
}
function loopback(req: Request) {
  requireThat(isLoopback(req.socket.remoteAddress), 'FORBIDDEN');
}
function bearer(req: Request): string {
  const value = req.headers.authorization ?? '';
  const parsed = tokenSchema.safeParse(value.startsWith('Bearer ') ? value.slice(7) : '');
  requireThat(parsed.success, 'UNAUTHORIZED');
  return parsed.data;
}
export function apiRouter(
  config: Config,
  port: () => number,
  rooms: RoomService,
  publish: () => void,
) {
  const router = express.Router();
  const limits = new RateLimiter(10 / 60, 10);
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.use((req, _res, next) => {
    if (req.method === 'POST') {
      requireThat(limits.allow(normalizeAddress(req.socket.remoteAddress)), 'RATE_LIMIT');
      requireThat(req.is('application/json'), 'UNSUPPORTED_MEDIA');
    }
    next();
  });
  router.use(express.json({ limit: '8kb', strict: true }));
  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', protocolVersion: PROTOCOL_VERSION });
  });
  router.get('/config', (req, res) => {
    loopback(req);
    res.json({
      protocolVersion: PROTOCOL_VERSION,
      port: port(),
      lanCandidates: config.lanCandidates,
    });
  });
  router.post('/rooms', (req, res) => {
    loopback(req);
    const parsed = createRoomSchema.safeParse(req.body);
    requireThat(parsed.success, 'BAD_REQUEST');
    const { hostToken, lanIp } = parsed.data;
    requireThat(config.lanCandidates.includes(lanIp), 'BAD_REQUEST');
    const r = rooms.create(hostToken, lanIp, port());
    res.status(r.created ? 201 : 200).json(r.response);
  });
  router.post('/rooms/current/invites/:playerId', (req, res) => {
    loopback(req);
    const p = playerSchema.safeParse(req.params.playerId),
      body = inviteRequestSchema.safeParse(req.body);
    requireThat(p.success && body.success, 'BAD_REQUEST');
    const r = rooms.rotate(body.data.roomId, bearer(req), p.data);
    res.json(r);
    publish();
  });
  router.post('/join', (req, res) => {
    const p = joinSchema.safeParse(req.body);
    requireThat(p.success, 'BAD_REQUEST');
    const { roomId, inviteToken, playerToken } = p.data;
    const r = rooms.join(roomId, inviteToken, playerToken);
    res.json({ roomId: r.roomId, playerId: r.playerId });
    if (r.changed) publish();
  });
  router.use((_req, res) => {
    res.status(404).json({ error: { code: 'BAD_REQUEST', message: 'APIが見つかりません。' } });
  });
  return router;
}
export function httpErrorHandler(err: unknown, _req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) {
    next(err);
    return;
  }
  if (err instanceof DomainError) {
    sendError(res, err.code);
    return;
  }
  if (typeof err === 'object' && err !== null && 'type' in err) {
    if (err.type === 'entity.too.large') {
      sendError(res, 'PAYLOAD_TOO_LARGE');
      return;
    }
    if (
      err.type === 'entity.parse.failed' ||
      err.type === 'request.aborted' ||
      err.type === 'encoding.unsupported'
    ) {
      sendError(res, 'BAD_REQUEST');
      return;
    }
  }
  sendError(res, 'ERROR_INTERNAL');
}
