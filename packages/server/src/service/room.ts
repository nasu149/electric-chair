import {
  PLAYERS,
  ROLES,
  ERROR_MESSAGES,
  type Ack,
  type CommandEnvelope,
  type CreateResponse,
  type Invite,
  type PlayerId,
  type Role,
  type ErrorCode,
} from '@pulse-grid/shared';
import { initialState, applyCommand } from '../domain/engine.js';
import { assertInvariants } from '../domain/invariants.js';
import { DomainError, requireThat } from '../domain/errors.js';
import { secureRandom, secureToken } from '../domain/random.js';
import type { GameState, RandomSource } from '../domain/types.js';
import { canonical, digest, matches } from './auth.js';
import { createLogger, type Logger } from './logger.js';

type InviteState = {
  hash: string;
  raw: string | null;
  expiresAt: number;
  claimedTokenHash: string | null;
};
type CacheItem = { fingerprint: string; ack: Extract<Ack, { ok: true }> };
type Room = {
  state: GameState;
  lanIp: string;
  baseUrl: string;
  credentials: Record<Role, string | null>;
  invites: Record<PlayerId, InviteState>;
  activeSocketId: Record<Role, string | null>;
  accepted: Record<Role, Map<string, CacheItem>>;
};
type Options = {
  rng?: RandomSource;
  clock?: () => number;
  tokenFactory?: () => string;
  logger?: Logger;
};
export type AuthIdentity = { roomId: string; role: Role };
export const INVITE_TTL_MS = 15 * 60 * 1000;
const acceptedLimit = 512;

export class RoomService {
  private room: Room | null = null;
  private readonly rng: RandomSource;
  private readonly clock: () => number;
  private readonly tokenFactory: () => string;
  private readonly log: Logger;
  constructor(options: Options = {}) {
    this.rng = options.rng ?? secureRandom;
    this.clock = options.clock ?? Date.now;
    this.tokenFactory = options.tokenFactory ?? secureToken;
    this.log = options.logger ?? createLogger('warn');
  }
  // Internal server operations only. Never serialize this object to any client.
  current() {
    return this.room;
  }
  private get(roomId: string): Room {
    const r = this.room;
    requireThat(r && r.state.roomId === roomId && r.state.phase !== 'CLOSED', 'ROOM_NOT_FOUND');
    return r;
  }
  private freshInvite(): InviteState {
    const raw = this.tokenFactory();
    return {
      raw,
      hash: digest(raw),
      expiresAt: this.clock() + INVITE_TTL_MS,
      claimedTokenHash: null,
    };
  }
  private invitation(r: Room, p: PlayerId): Invite | null {
    const v = r.invites[p];
    if (v.raw === null) return null;
    const url = new URL('/join', r.baseUrl);
    url.hash = new URLSearchParams({ room: r.state.roomId, invite: v.raw }).toString();
    return { playerId: p, joinUrl: url.toString(), expiresAt: new Date(v.expiresAt).toISOString() };
  }
  private response(r: Room): CreateResponse {
    return {
      roomId: r.state.roomId,
      joinBaseUrl: r.baseUrl,
      invites: PLAYERS.flatMap((p) => {
        const i = this.invitation(r, p);
        return i ? [i] : [];
      }),
    };
  }
  private commit(r: Room, next: GameState): number {
    next.version = r.state.version + 1;
    assertInvariants(next);
    r.state = next;
    return next.version;
  }
  create(
    hostToken: string,
    lanIp: string,
    port: number,
  ): { response: CreateResponse; created: boolean } {
    if (this.room) {
      requireThat(
        matches(hostToken, this.room.credentials.HOST) && lanIp === this.room.lanIp,
        'ROOM_EXISTS',
      );
      return { response: this.response(this.room), created: false };
    }
    const state = initialState(this.rng.id());
    assertInvariants(state);
    const r: Room = {
      state,
      lanIp,
      baseUrl: `http://${lanIp}:${port}`,
      credentials: { HOST: digest(hostToken), A: null, B: null },
      invites: { A: this.freshInvite(), B: this.freshInvite() },
      activeSocketId: { HOST: null, A: null, B: null },
      accepted: { HOST: new Map(), A: new Map(), B: new Map() },
    };
    this.room = r;
    this.log('info', 'room.created', { roomId: state.roomId, version: 0 });
    return { response: this.response(r), created: true };
  }
  rotate(roomId: string, hostToken: string, p: PlayerId): Invite {
    const r = this.get(roomId);
    requireThat(matches(hostToken, r.credentials.HOST), 'UNAUTHORIZED');
    requireThat(r.state.phase === 'LOBBY', 'BAD_PHASE');
    requireThat(!r.state.seats[p].claimed, 'INVITE_USED');
    const invite = this.freshInvite();
    this.commit(r, structuredClone(r.state));
    r.invites[p] = invite;
    const response = this.invitation(r, p);
    requireThat(response, 'ERROR_INTERNAL');
    return response;
  }
  join(
    roomId: string,
    inviteToken: string,
    playerToken: string,
  ): { roomId: string; playerId: PlayerId; changed: boolean } {
    const r = this.get(roomId);
    const p = PLAYERS.find((id) => matches(inviteToken, r.invites[id].hash));
    requireThat(p, 'INVALID_INVITE');
    const inv = r.invites[p];
    if (inv.claimedTokenHash !== null) {
      requireThat(matches(playerToken, inv.claimedTokenHash), 'INVITE_USED');
      return { roomId, playerId: p, changed: false };
    }
    requireThat(this.clock() < inv.expiresAt, 'INVITE_EXPIRED');
    requireThat(r.state.phase === 'LOBBY', 'BAD_PHASE');
    requireThat(!r.state.seats[p].claimed, 'INVITE_USED');
    requireThat(!ROLES.some((role) => matches(playerToken, r.credentials[role])), 'FORBIDDEN');
    const next = structuredClone(r.state);
    next.seats[p].claimed = true;
    this.commit(r, next);
    const hash = digest(playerToken);
    r.credentials[p] = hash;
    inv.claimedTokenHash = hash;
    inv.raw = null;
    this.log('info', 'seat.claimed', { roomId, role: p, version: r.state.version });
    return { roomId, playerId: p, changed: true };
  }
  identify(roomId: string, token: string, isLoopback: boolean): AuthIdentity {
    const r = this.get(roomId);
    const role = ROLES.find((role) => matches(token, r.credentials[role]));
    requireThat(role, 'UNAUTHORIZED');
    requireThat(role !== 'HOST' || isLoopback, 'FORBIDDEN');
    return { roomId, role };
  }
  attach(roomId: string, token: string, isLoopback: boolean, socketId: string) {
    const { role } = this.identify(roomId, token, isLoopback),
      r = this.get(roomId);
    const old = r.activeSocketId[role];
    const changed = !r.state.connected[role];
    if (changed) {
      const next = structuredClone(r.state);
      next.connected[role] = true;
      this.commit(r, next);
    }
    r.activeSocketId[role] = socketId;
    return { roomId, role, replaced: old && old !== socketId ? old : null, changed };
  }
  detach(roomId: string, role: Role, socketId: string): boolean {
    const r = this.room;
    if (
      !r ||
      r.state.roomId !== roomId ||
      r.state.phase === 'CLOSED' ||
      r.activeSocketId[role] !== socketId
    )
      return false;
    const next = structuredClone(r.state);
    next.connected[role] = false;
    this.commit(r, next);
    r.activeSocketId[role] = null;
    return true;
  }
  isActive(roomId: string, role: Role, socketId: string): boolean {
    const r = this.room;
    return (
      !!r &&
      r.state.roomId === roomId &&
      r.state.phase !== 'CLOSED' &&
      r.activeSocketId[role] === socketId
    );
  }
  command(
    identity: AuthIdentity,
    socketId: string,
    envelope: CommandEnvelope,
  ): { ack: Ack; changed: boolean; closed: boolean } {
    const start = Date.now();
    const { roomId, role } = identity;
    try {
      const r = this.get(roomId);
      requireThat(this.isActive(roomId, role, socketId), 'SESSION_REPLACED');
      requireThat(envelope.roomId === roomId, 'ROOM_NOT_FOUND');
      const fingerprint = digest(canonical(envelope)),
        cache = r.accepted[role];
      const previous = cache.get(envelope.requestId);
      if (previous) {
        requireThat(previous.fingerprint === fingerprint, 'ID_REUSE');
        return { ack: previous.ack, changed: false, closed: false };
      }
      requireThat(
        envelope.expectedVersion === r.state.version &&
          envelope.matchId === (r.state.match?.id ?? null),
        'STALE_VERSION',
      );
      const next = applyCommand(r.state, role, envelope.body, this.rng);
      const version = this.commit(r, next);
      const ack: Extract<Ack, { ok: true }> = { ok: true, requestId: envelope.requestId, version };
      cache.set(envelope.requestId, { fingerprint, ack });
      if (cache.size > acceptedLimit) {
        const key = cache.keys().next().value;
        if (key !== undefined) cache.delete(key);
      }
      this.log('info', 'command.accepted', {
        roomId,
        role,
        version,
        elapsedMs: Date.now() - start,
      });
      return { ack, changed: true, closed: next.phase === 'CLOSED' };
    } catch (error) {
      const code = error instanceof DomainError ? error.code : 'ERROR_INTERNAL';
      this.log(code === 'ERROR_INTERNAL' ? 'error' : 'warn', 'command.rejected', {
        roomId,
        role,
        code,
        elapsedMs: Date.now() - start,
      });
      const version =
        this.isActive(roomId, role, socketId) && envelope.roomId === roomId
          ? this.room?.state.version
          : undefined;
      return { ack: errorAck(envelope.requestId, code, version), changed: false, closed: false };
    }
  }
  releaseClosed(roomId: string): string[] {
    const r = this.room;
    if (!r || r.state.roomId !== roomId || r.state.phase !== 'CLOSED') return [];
    const sockets = ROLES.flatMap((role) =>
      r.activeSocketId[role] ? [r.activeSocketId[role]!] : [],
    );
    this.room = null;
    return sockets;
  }
}
export function errorAck(requestId: string | null, code: ErrorCode, currentVersion?: number): Ack {
  return {
    ok: false,
    requestId,
    code,
    message: ERROR_MESSAGES[code],
    ...(currentVersion === undefined ? {} : { currentVersion }),
  };
}
