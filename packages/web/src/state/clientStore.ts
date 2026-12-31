import { io, type Socket } from 'socket.io-client';
import {
  PROTOCOL_VERSION,
  ackSchema,
  snapshotEventSchema,
  errorCodeSchema,
  type CommandBody,
  type CommandEnvelope,
  type Snapshot,
  type ErrorCode,
  type TurnResult,
} from '@pulse-grid/shared';
import { randomHex } from '../net/session';
export type Connection = 'CONNECTING' | 'ONLINE' | 'OFFLINE' | 'REPLACED' | 'CLOSED';
type Pending = {
  envelope: CommandEnvelope;
  attempts: number;
  ackVersion: number | null;
  waitingSync: boolean;
};
export type ClientState = {
  connection: Connection;
  snapshot: Snapshot | null;
  pending: Pending | null;
  error: ErrorCode | null;
  feedback: TurnResult | null;
};
const onlineAll = (s: Snapshot) => s.connected.HOST && s.connected.A && s.connected.B;
export function canCommand(s: ClientState, type: CommandBody['type']): boolean {
  const v = s.snapshot;
  if (s.connection !== 'ONLINE' || !v || s.pending || v.phase === 'CLOSED') return false;
  const role = v.viewer,
    p = v.phase,
    match = v.match;
  switch (type) {
    case 'room.close':
      return role === 'HOST';
    case 'player.update':
    case 'player.ready':
      return role !== 'HOST' && p === 'LOBBY';
    case 'match.start':
      return (
        role === 'HOST' && p === 'LOBBY' && onlineAll(v) && v.players.A.ready && v.players.B.ready
      );
    case 'match.next':
      return role === 'HOST' && p === 'RESULT' && onlineAll(v);
    case 'match.rematch':
      return role === 'HOST' && p === 'FINISHED' && onlineAll(v);
    case 'trap.lock':
      return p === 'SET_TRAP' && !!match && role === match.turn.setter && onlineAll(v);
    case 'draft.set':
      return p === 'CHOOSE' && !!match && role === match.turn.collector && onlineAll(v);
    case 'hint.use':
      return (
        p === 'CHOOSE' &&
        !!match &&
        role === match.turn.collector &&
        !match.stats[role].hintUsed &&
        onlineAll(v)
      );
    case 'collect.lock':
      return (
        p === 'CHOOSE' &&
        !!match &&
        role === match.turn.collector &&
        match.turn.draft !== null &&
        onlineAll(v)
      );
    case 'turn.reveal':
      return p === 'WAIT_REVEAL' && !!match && role === match.turn.setter && onlineAll(v);
  }
}
export class GameClient {
  private state: ClientState = {
    connection: 'CONNECTING',
    snapshot: null,
    pending: null,
    error: null,
    feedback: null,
  };
  private socket: Socket | null = null;
  private readonly listeners = new Set<() => void>();
  private syncTimer: ReturnType<typeof setTimeout> | null = null;
  private active = true;
  constructor(
    private readonly roomId: string,
    private readonly token: string,
  ) {}
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private update(patch: Partial<ClientState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }
  private clearTimer() {
    if (this.syncTimer !== null) {
      clearTimeout(this.syncTimer);
      this.syncTimer = null;
    }
  }
  start() {
    this.active = true;
    this.socket?.disconnect();
    this.update({
      connection: 'CONNECTING',
      snapshot: null,
      pending: null,
      error: null,
      feedback: null,
    });
    const socket = io({
      path: '/socket.io',
      auth: { protocolVersion: PROTOCOL_VERSION, roomId: this.roomId, token: this.token },
      reconnection: true,
      reconnectionDelay: 500,
      reconnectionDelayMax: 3000,
      randomizationFactor: 0.5,
      timeout: 5000,
      transports: ['websocket', 'polling'],
      tryAllTransports: true,
    });
    this.socket = socket;
    socket.on('connect', () => {
      if (this.socket === socket) {
        this.update({ connection: 'CONNECTING', pending: null, feedback: null });
        this.armSyncTimeout();
      }
    });
    socket.on('snapshot', (raw: unknown) => {
      if (this.socket !== socket || !this.active) return;
      const parsed = snapshotEventSchema.safeParse(raw);
      if (!parsed.success) {
        this.update({ error: 'PROTOCOL_MISMATCH', connection: 'OFFLINE', pending: null });
        socket.disconnect();
        return;
      }
      const { view, kind } = parsed.data,
        previous = this.state.snapshot;
      if (view.roomId !== this.roomId || (previous && view.version < previous.version)) return;
      if (kind === 'live' && this.state.connection !== 'ONLINE' && view.phase !== 'CLOSED') return;
      const last = view.match?.history.at(-1);
      const newResult =
        kind === 'live' &&
        previous?.match?.id === view.match?.id &&
        last &&
        last.turnNumber > (previous?.match?.history.length ?? 0)
          ? last
          : null;
      const p = this.state.pending;
      const completed =
        !!p &&
        ((kind === 'sync' && p.waitingSync) ||
          (p.ackVersion !== null && view.version >= p.ackVersion));
      // An unrelated sync must not cancel the watchdog for an acknowledged command.
      if ((kind === 'sync' && !p) || completed) this.clearTimer();
      this.update({
        snapshot: view,
        connection: view.phase === 'CLOSED' ? 'CLOSED' : 'ONLINE',
        pending: completed || view.phase === 'CLOSED' ? null : p,
        feedback: newResult ?? null,
        error: kind === 'sync' && !p?.waitingSync ? null : this.state.error,
      });
      if (view.phase === 'CLOSED') {
        this.clearTimer();
        socket.disconnect();
      }
    });
    socket.on('session.replaced', () => {
      if (this.socket === socket) {
        this.clearTimer();
        this.update({
          connection: 'REPLACED',
          snapshot: null,
          pending: null,
          error: 'SESSION_REPLACED',
          feedback: null,
        });
        socket.disconnect();
      }
    });
    socket.on('session.error', (raw: unknown) => {
      this.handleConnectError(raw, socket);
    });
    socket.on('connect_error', (error: unknown) => {
      const d = typeof error === 'object' && error !== null && 'data' in error ? error.data : error;
      this.handleConnectError(d, socket);
    });
    socket.on('disconnect', (reason) => {
      if (
        this.socket !== socket ||
        !this.active ||
        this.state.connection === 'CLOSED' ||
        this.state.connection === 'REPLACED'
      )
        return;
      this.clearTimer();
      // The server explicitly disconnects replaced tabs. If their notice was lost,
      // reconnecting automatically would take the seat back from the new tab.
      const stopped = reason === 'io server disconnect';
      this.update({
        connection: 'OFFLINE',
        snapshot: stopped ? null : this.state.snapshot,
        pending: null,
        feedback: null,
        error: null,
      });
    });
  }
  private handleConnectError(data: unknown, socket: Socket) {
    if (this.socket !== socket) return;
    const parsed = errorCodeSchema.safeParse(
      typeof data === 'object' && data !== null && 'code' in data ? data.code : undefined,
    );
    if (parsed.success) {
      const code = parsed.data;
      this.clearTimer();
      this.update({
        connection: code === 'ROOM_NOT_FOUND' || code === 'UNAUTHORIZED' ? 'CLOSED' : 'OFFLINE',
        snapshot: null,
        error: code,
        pending: null,
        feedback: null,
      });
      socket.disconnect();
    } else this.update({ connection: 'OFFLINE', pending: null, feedback: null });
  }
  private armSyncTimeout() {
    this.clearTimer();
    this.syncTimer = setTimeout(() => {
      if (
        !this.active ||
        this.state.connection === 'CLOSED' ||
        this.state.connection === 'REPLACED'
      )
        return;
      this.update({ connection: 'OFFLINE', pending: null, error: 'STALE_VERSION' });
      this.socket?.disconnect().connect();
    }, 5000);
  }
  stop() {
    this.active = false;
    this.clearTimer();
    const s = this.socket;
    this.socket = null;
    s?.removeAllListeners();
    s?.disconnect();
  }
  retry = () => {
    this.stop();
    this.start();
  };
  clearError = () => this.update({ error: null });
  send = (body: CommandBody) => {
    const v = this.state.snapshot;
    if (!v || !this.socket?.connected || !canCommand(this.state, body.type)) return;
    const envelope: CommandEnvelope = {
      protocolVersion: PROTOCOL_VERSION,
      roomId: v.roomId,
      matchId: v.match?.id ?? null,
      requestId: randomHex(16),
      expectedVersion: v.version,
      body,
    };
    this.update({
      error: null,
      pending: { envelope, attempts: 0, ackVersion: null, waitingSync: false },
    });
    this.sendPending();
  };
  private sendPending() {
    const p = this.state.pending,
      socket = this.socket;
    if (!p || !socket?.connected || this.state.connection !== 'ONLINE') return;
    const requestId = p.envelope.requestId;
    const attempts = p.attempts + 1;
    this.update({ pending: { ...p, attempts } });
    socket.volatile.timeout(2000).emit('command', p.envelope, (error: unknown, raw: unknown) => {
      if (this.socket !== socket || this.state.pending?.envelope.requestId !== requestId) return;
      const active = this.state.pending;
      const result = ackSchema.safeParse(raw);
      if (error || !result.success) {
        if (attempts < 2 && socket.connected) {
          this.sendPending();
          return;
        }
        this.requestSync(active);
        return;
      }
      const ack = result.data;
      if (ack.requestId !== requestId) {
        this.requestSync(active);
        return;
      }
      if (!ack.ok) {
        if (ack.code === 'STALE_VERSION') {
          this.update({ error: ack.code });
          this.requestSync(active);
        } else this.update({ pending: null, error: ack.code });
        return;
      }
      if ((this.state.snapshot?.version ?? -1) >= ack.version) {
        this.update({ pending: null });
        return;
      }
      this.update({ pending: { ...active, ackVersion: ack.version } });
      this.syncTimer = setTimeout(() => {
        const current = this.state.pending;
        if (current?.envelope.requestId === requestId) this.requestSync(current);
      }, 2000);
    });
  }
  private requestSync(p: Pending) {
    this.update({ pending: { ...p, waitingSync: true } });
    this.socket?.volatile.emit('sync.request', {
      protocolVersion: PROTOCOL_VERSION,
      roomId: this.roomId,
    });
    this.armSyncTimeout();
  }
}
