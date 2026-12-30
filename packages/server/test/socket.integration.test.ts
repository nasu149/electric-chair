import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { io, type Socket } from 'socket.io-client';
import { randomBytes } from 'node:crypto';
import {
  type Snapshot,
  type CommandBody,
  type CommandEnvelope,
  type Ack,
  type Role,
  type SnapshotEvent,
  PROTOCOL_VERSION,
  snapshotEventSchema,
} from '@pulse-grid/shared';
import { createGameServer } from '../src/app.js';
import { createLogger } from '../src/service/logger.js';
import type { Config } from '../src/config.js';
const token = () => randomBytes(32).toString('hex'),
  requestId = () => randomBytes(16).toString('hex');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor<T>(f: () => T | undefined | null | false, ms = 4000): Promise<T> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const x = f();
    if (x) return x;
    await sleep(15);
  }
  throw new Error('timed out waiting for state');
}
const config: Config = {
  port: 0,
  bindHost: '127.0.0.1',
  lanCandidates: ['127.0.0.1'],
  testMode: true,
  logLevel: 'error',
  staticDir: 'packages/web/dist',
};
type Peer = {
  socket: Socket;
  latest: () => Snapshot;
  events: SnapshotEvent[];
  context: { roomId: string; token: string };
  role: Role;
};
describe('real REST and Socket.IO protocol', () => {
  let server: ReturnType<typeof createGameServer>,
    origin: string,
    peers: Peer[],
    logs: string[],
    now: number;
  beforeEach(async () => {
    peers = [];
    logs = [];
    now = 1000;
    server = createGameServer({
      config,
      clock: () => now,
      logger: createLogger('debug', (line) => logs.push(line)),
      rng: { int: () => 0, id: requestId },
    });
    origin = 'http://127.0.0.1:' + (await server.listen());
  });
  afterEach(async () => {
    for (const p of peers) p.socket.disconnect();
    await server.close();
  });
  async function post(path: string, body: unknown, headers: Record<string, string> = {}) {
    return fetch(origin + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, ...headers },
      body: JSON.stringify(body),
    });
  }
  async function room() {
    const host = token(),
      a = token(),
      b = token();
    const res = await post('/api/rooms', { hostToken: host, lanIp: '127.0.0.1' });
    expect(res.status).toBe(201);
    const created = (await res.json()) as {
      roomId: string;
      invites: { playerId: string; joinUrl: string }[];
    };
    const roomId = created.roomId;
    const invite = (p: string) =>
      new URLSearchParams(
        new URL(created.invites.find((x) => x.playerId === p)!.joinUrl).hash.slice(1),
      ).get('invite')!;
    return { roomId, host, a, b, inviteA: invite('A'), inviteB: invite('B') };
  }
  async function connect(roomId: string, secret: string, role: Role) {
    const events: SnapshotEvent[] = [];
    const socket = io(origin, {
      autoConnect: false,
      forceNew: true,
      reconnection: false,
      transports: ['websocket'],
      extraHeaders: { Origin: origin },
      auth: { protocolVersion: 1, roomId, token: secret },
    });
    const peer: Peer = {
      socket,
      latest: () => events.at(-1)!.view,
      events,
      context: { roomId, token: secret },
      role,
    };
    peers.push(peer);
    socket.on('snapshot', (raw: unknown) => {
      const p = snapshotEventSchema.parse(raw);
      events.push(p);
    });
    socket.connect();
    await waitFor(() => events.at(-1));
    expect(peer.latest().viewer).toBe(role);
    return peer;
  }
  async function synced(p: Peer) {
    await waitFor(() => p.events.at(-1)?.view.version === server.rooms.current()?.state.version);
  }
  async function raw(p: Peer, env: CommandEnvelope): Promise<Ack> {
    return new Promise((resolve, reject) =>
      p.socket
        .timeout(3000)
        .emit('command', env, (err: unknown, ack: Ack) => (err ? reject(err) : resolve(ack))),
    );
  }
  async function envelope(p: Peer, body: CommandBody): Promise<CommandEnvelope> {
    await synced(p);
    const v = p.latest();
    return {
      protocolVersion: PROTOCOL_VERSION,
      roomId: v.roomId,
      matchId: v.match?.id ?? null,
      requestId: requestId(),
      expectedVersion: v.version,
      body,
    };
  }
  async function cmd(p: Peer, body: CommandBody) {
    const e = await envelope(p, body),
      ack = await raw(p, e);
    expect(ack.ok).toBe(true);
    await synced(p);
    return ack;
  }
  async function active() {
    const r = await room();
    expect(
      (await post('/api/join', { roomId: r.roomId, inviteToken: r.inviteA, playerToken: r.a }))
        .status,
    ).toBe(200);
    expect(
      (await post('/api/join', { roomId: r.roomId, inviteToken: r.inviteB, playerToken: r.b }))
        .status,
    ).toBe(200);
    const h = await connect(r.roomId, r.host, 'HOST'),
      a = await connect(r.roomId, r.a, 'A'),
      b = await connect(r.roomId, r.b, 'B');
    await cmd(a, { type: 'player.update', payload: { name: 'private-A' } });
    await cmd(b, { type: 'player.update', payload: { name: 'private-B' } });
    await cmd(a, { type: 'player.ready', payload: { ready: true } });
    await cmd(b, { type: 'player.ready', payload: { ready: true } });
    await cmd(h, { type: 'match.start', payload: {} });
    await Promise.all([synced(a), synced(b)]);
    return { r, h, a, b };
  }
  it('claims, rotates and expires invites; rejects cross-origin and bad requests', async () => {
    expect(
      (
        await post(
          '/api/rooms',
          { hostToken: token(), lanIp: '127.0.0.1' },
          { Origin: 'http://evil.example' },
        )
      ).status,
    ).toBe(403);
    const r = await room();
    const first = { roomId: r.roomId, inviteToken: r.inviteA, playerToken: r.a };
    expect((await post('/api/join', first)).status).toBe(200);
    expect((await post('/api/join', first)).status).toBe(200);
    expect((await post('/api/join', { ...first, playerToken: r.b })).status).toBe(409);
    now += 15 * 60 * 1000;
    expect(
      (await post('/api/join', { roomId: r.roomId, inviteToken: r.inviteB, playerToken: r.b }))
        .status,
    ).toBe(410);
    const rotation = await post(
      '/api/rooms/current/invites/B',
      { roomId: r.roomId },
      { Authorization: 'Bearer ' + r.host },
    );
    expect(rotation.status).toBe(200);
    const link = ((await rotation.json()) as { joinUrl: string }).joinUrl;
    const inv = new URLSearchParams(new URL(link).hash.slice(1)).get('invite')!;
    expect(
      (await post('/api/join', { roomId: r.roomId, inviteToken: inv, playerToken: r.b })).status,
    ).toBe(200);
    expect(
      (
        await post(
          '/api/rooms/current/invites/A',
          { roomId: r.roomId },
          { Authorization: 'Bearer ' + r.host },
        )
      ).status,
    ).toBe(409);
    expect(logs.join('')).not.toContain(r.host);
    expect(logs.join('')).not.toContain(inv);
  });
  it('secrets isolated, hint and reveal are idempotent, stale and removed selections rejected', async () => {
    const { r, h, a, b } = await active();
    expect(a.latest().match?.turn.collector).toBe('A');
    const illegal = await raw(a, await envelope(a, { type: 'trap.lock', payload: { cellId: 9 } }));
    expect(illegal).toMatchObject({ ok: false, code: 'WRONG_ROLE' });
    await cmd(b, { type: 'trap.lock', payload: { cellId: 9 } });
    await synced(h);
    await synced(a);
    expect(h.latest()).not.toHaveProperty('privateTurn');
    expect(a.latest().privateTurn).toEqual({ hintSafe: null });
    expect(b.latest().privateTurn).toEqual({ trap: 9 });
    const hint = await envelope(a, { type: 'hint.use', payload: {} });
    const first = await raw(a, hint);
    expect(first.ok).toBe(true);
    const retry = await raw(a, hint);
    expect(retry).toEqual(first);
    await synced(a);
    await synced(b);
    await synced(h);
    expect(a.latest().privateTurn).toEqual({ hintSafe: 1 });
    expect(b.latest().privateTurn).toEqual({ trap: 9 });
    expect(h.latest()).not.toHaveProperty('privateTurn');
    expect(await raw(a, await envelope(a, { type: 'hint.use', payload: {} }))).toMatchObject({
      ok: false,
      code: 'HINT_ALREADY_USED',
    });
    await cmd(a, { type: 'draft.set', payload: { cellId: 12 } });
    await cmd(a, { type: 'collect.lock', payload: {} });
    const reveal = await envelope(b, { type: 'turn.reveal', payload: {} }),
      one = await raw(b, reveal);
    expect(one.ok).toBe(true);
    expect(await raw(b, reveal)).toEqual(one);
    const altered = {
      ...reveal,
      body: { type: 'draft.set', payload: { cellId: 2 } },
    } as CommandEnvelope;
    expect(await raw(b, altered)).toMatchObject({ ok: false, code: 'ID_REUSE' });
    await synced(h);
    expect(h.latest().match?.history).toHaveLength(1);
    expect(h.latest().match?.stats.A.score).toBe(12);
    expect(h.latest().match?.available).not.toContain(12);
    expect(h.latest().match?.history[0]?.hintSafe).toBe(1);
    await cmd(h, { type: 'match.next', payload: {} });
    await synced(a);
    expect(
      await raw(a, await envelope(a, { type: 'trap.lock', payload: { cellId: 12 } })),
    ).toMatchObject({ ok: false, code: 'INVALID_SELECTION' });
    expect(await raw(b, { ...reveal, requestId: requestId() })).toMatchObject({
      ok: false,
      code: 'STALE_VERSION',
    });
    expect(logs.join('')).not.toContain('private-A');
    expect(logs.join('')).not.toContain(r.a);
    expect(logs.join('')).not.toContain('hintSafe');
  });
  it('disconnect pauses, reconnect restores a private hint and replacement cannot drop new presence', async () => {
    const { r, h, a, b } = await active();
    await cmd(b, { type: 'trap.lock', payload: { cellId: 9 } });
    await cmd(a, { type: 'hint.use', payload: {} });
    await cmd(a, { type: 'draft.set', payload: { cellId: 1 } });
    a.socket.disconnect();
    await waitFor(() => h.events.at(-1)?.view.connected.A === false);
    const rejoined = await connect(r.roomId, r.a, 'A');
    expect(rejoined.latest().privateTurn).toEqual({ hintSafe: 1 });
    expect(rejoined.latest().match?.turn.draft).toBe(1);
    const replaced = await connect(r.roomId, r.a, 'A');
    await waitFor(() => !rejoined.socket.connected);
    expect(replaced.latest().connected.A).toBe(true);
    await cmd(replaced, { type: 'collect.lock', payload: {} });
    b.socket.disconnect();
    await waitFor(() => h.events.at(-1)?.view.connected.B === false);
    expect(await raw(h, await envelope(h, { type: 'match.next', payload: {} }))).toMatchObject({
      ok: false,
      code: 'BAD_PHASE',
    });
    const b2 = await connect(r.roomId, r.b, 'B');
    await cmd(b2, { type: 'turn.reveal', payload: {} });
    await synced(h);
    expect(h.latest().match?.stats.A.score).toBe(1);
    expect((await raw(h, await envelope(h, { type: 'room.close', payload: {} }))).ok).toBe(true);
    await waitFor(() => !server.rooms.current());
  });
  it('websocket rejects untrusted Origin and invalid credentials', async () => {
    const r = await room();
    for (const [secret, header] of [
      [token(), origin],
      [r.host, 'http://evil.example'],
    ]) {
      const s = io(origin, {
        autoConnect: false,
        forceNew: true,
        reconnection: false,
        transports: ['websocket'],
        auth: { protocolVersion: 1, roomId: r.roomId, token: secret },
        extraHeaders: { Origin: header },
      });
      const result = await new Promise<string>((resolve) => {
        s.on('connect', () => resolve('connected'));
        s.on('connect_error', () => resolve('refused'));
        s.connect();
      });
      s.disconnect();
      expect(result).toBe('refused');
    }
  });
});
