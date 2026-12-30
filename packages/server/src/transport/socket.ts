import type { Server as HttpServer, IncomingMessage, ServerResponse } from 'node:http';
import { Server as SocketServer, type Socket } from 'socket.io';
import {
  authSchema,
  commandSchema,
  idSchema,
  syncSchema,
  ERROR_MESSAGES,
  PROTOCOL_VERSION,
  ROLES,
  type ErrorCode,
  type Ack,
} from '@pulse-grid/shared';
import { RoomService, errorAck, type AuthIdentity } from '../service/room.js';
import { isLoopback, normalizeAddress } from '../config.js';
import { RateLimiter } from '../service/rate.js';
import { DomainError } from '../domain/errors.js';
import { project } from '../service/projection.js';
import type { Logger } from '../service/logger.js';

export type Guard = (req: IncomingMessage, requireOrigin: boolean) => boolean;
const isWebSocket = (req: IncomingMessage) =>
  req.headers.upgrade?.toLowerCase() === 'websocket' ||
  new URL(req.url ?? '/', 'http://local').searchParams.get('transport') === 'websocket';
function errorCode(e: unknown): ErrorCode {
  return e instanceof DomainError ? e.code : 'ERROR_INTERNAL';
}
function authError(code: ErrorCode) {
  const e = new Error(ERROR_MESSAGES[code]) as Error & { data: { code: ErrorCode } };
  e.data = { code };
  return e;
}
function getRequestId(raw: unknown): string | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const parsed = idSchema.safeParse((raw as Record<string, unknown>).requestId);
  return parsed.success ? parsed.data : null;
}
function protocolMismatch(raw: unknown): boolean {
  return (
    typeof raw === 'object' &&
    raw !== null &&
    'protocolVersion' in raw &&
    raw.protocolVersion !== PROTOCOL_VERSION
  );
}

export function bindSockets(http: HttpServer, rooms: RoomService, guard: Guard, log: Logger) {
  const attempts = new RateLimiter(10 / 60, 10);
  const commands = new RateLimiter(10, 20, 64);
  const syncs = new RateLimiter(2, 4, 64);
  const io = new SocketServer(http, {
    path: '/socket.io',
    maxHttpBufferSize: 16 * 1024,
    pingInterval: 10000,
    pingTimeout: 5000,
    serveClient: false,
    allowRequest: (req, cb) => {
      const ok =
        guard(req, isWebSocket(req)) &&
        attempts.allow(normalizeAddress(req.socket.remoteAddress)) &&
        io.engine.clientsCount < 12;
      cb(ok ? null : 'Forbidden', ok);
    },
  });
  // Guard both the initial handshake and later HTTP polling/upgrade requests.
  io.engine.use((req: IncomingMessage, _res: ServerResponse, next: (err?: Error) => void) =>
    guard(req, isWebSocket(req)) ? next() : next(new Error('Forbidden')),
  );
  function publish(skipId?: string) {
    const r = rooms.current();
    if (!r) return;
    for (const role of ROLES) {
      const id = r.activeSocketId[role];
      if (!id || id === skipId) continue;
      try {
        io.sockets.sockets
          .get(id)
          ?.emit('snapshot', { kind: 'live', view: project(r.state, role) });
      } catch {
        log('error', 'projection.failed', { role, roomId: r.state.roomId, code: 'ERROR_INTERNAL' });
      }
    }
  }
  function sync(socket: Socket, identity: AuthIdentity) {
    const r = rooms.current();
    if (r && rooms.isActive(identity.roomId, identity.role, socket.id)) {
      socket.emit('snapshot', { kind: 'sync', view: project(r.state, identity.role) });
    }
  }
  io.use((socket, next) => {
    try {
      const raw: unknown = socket.handshake.auth;
      if (protocolMismatch(raw)) return next(authError('PROTOCOL_MISMATCH'));
      const parsed = authSchema.safeParse(raw);
      if (!parsed.success) return next(authError('UNAUTHORIZED'));
      rooms.identify(
        parsed.data.roomId,
        parsed.data.token,
        isLoopback(socket.request.socket.remoteAddress),
      );
      next();
    } catch (e) {
      next(authError(errorCode(e)));
    }
  });
  io.on('connection', (socket) => {
    try {
      const auth = authSchema.parse(socket.handshake.auth);
      const info = rooms.attach(
        auth.roomId,
        auth.token,
        isLoopback(socket.request.socket.remoteAddress),
        socket.id,
      );
      const identity: AuthIdentity = { roomId: info.roomId, role: info.role };
      if (info.replaced) {
        const old = io.sockets.sockets.get(info.replaced);
        old?.emit('session.replaced', { code: 'SESSION_REPLACED' });
        old?.disconnect(true);
      }
      sync(socket, identity);
      if (info.changed) publish(socket.id);
      socket.on('command', (raw: unknown, callback: unknown) => {
        if (typeof callback !== 'function') return;
        const ack = callback as (a: Ack) => void;
        const requestId = getRequestId(raw);
        if (!rooms.isActive(identity.roomId, identity.role, socket.id)) {
          ack(errorAck(requestId, 'SESSION_REPLACED'));
          return;
        }
        if (!commands.allow(identity.roomId + ':' + identity.role)) {
          ack(errorAck(requestId, 'RATE_LIMIT'));
          return;
        }
        if (protocolMismatch(raw)) {
          ack(errorAck(requestId, 'PROTOCOL_MISMATCH'));
          return;
        }
        const parsed = commandSchema.safeParse(raw);
        if (!parsed.success) {
          ack(errorAck(requestId, 'BAD_REQUEST'));
          return;
        }
        const result = rooms.command(identity, socket.id, parsed.data);
        ack(result.ack);
        if (result.changed) publish();
        if (result.closed) {
          const ids = rooms.releaseClosed(identity.roomId);
          // Credentials are already revoked; give ordered terminal ACK and snapshot a chance to arrive.
          const timer = setTimeout(
            () => ids.forEach((id) => io.sockets.sockets.get(id)?.disconnect(true)),
            100,
          );
          timer.unref();
        }
      });
      socket.on('sync.request', (raw: unknown) => {
        if (!syncs.allow(identity.roomId + ':' + identity.role)) return;
        const parsed = syncSchema.safeParse(raw);
        if (parsed.success && parsed.data.roomId === identity.roomId) sync(socket, identity);
      });
      socket.on('disconnect', () => {
        if (rooms.detach(identity.roomId, identity.role, socket.id)) publish();
      });
    } catch (e) {
      socket.emit('session.error', { code: errorCode(e) });
      socket.disconnect(true);
    }
  });
  return { io, publish };
}
