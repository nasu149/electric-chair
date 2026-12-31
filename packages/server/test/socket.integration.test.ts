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
      expect(p.view.viewer).toBe(role);
      if (p.view.match && ['SET_TRAP', 'CHOOSE', 'WAIT_REVEAL'].includes(p.view.phase)) {
        const { turn, history } = p.view.match;
        expect(history).toHaveLength(turn.turnNumber - 1);
        expect(raw).not.toHaveProperty('view.match.turn.trap');
        expect(raw).not.toHaveProperty('view.match.turn.hintSafe');
        if (role === 'HOST') expect(raw).not.toHaveProperty('view.privateTurn');
        if (role === turn.collector) expect(Object.keys(p.view.privateTurn!)).toEqual(['hintSafe']);
        if (role === turn.setter) expect(Object.keys(p.view.privateTurn!)).toEqual(['trap']);
      }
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
    const ack = await new Promise<Ack>((resolve, reject) =>
      p.socket
        .timeout(3000)
        .emit('command', env, (err: unknown, ack: Ack) => (err ? reject(err) : resolve(ack))),
    );
    expect(Object.keys(ack).sort()).toEqual(
      ack.ok
        ? ['ok', 'requestId', 'version']
        : [
            'code',
            'message',
            'ok',
            'requestId',
            ...('currentVersion' in ack ? ['currentVersion'] : []),
          ].sort(),
    );
    return ack;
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
    for (const line of logs) {
      const fields = Object.keys(JSON.parse(line) as Record<string, unknown>);
      expect(
        fields.every((k) =>
          ['time', 'level', 'event', 'role', 'roomId', 'version', 'code', 'elapsedMs'].includes(k),
        ),
      ).toBe(true);
    }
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
  it('I02/I04/I05/I28 atomically claims a single seat and protects token ownership', async () => {
    const r = await room();
    const create = { hostToken: r.host, lanIp: '127.0.0.1' };
    expect((await post('/api/rooms', create)).status).toBe(200);
    expect((await post('/api/rooms', { ...create, hostToken: token() })).status).toBe(409);
    const body = { roomId: r.roomId, inviteToken: r.inviteA };
    const claims = [r.a, r.b].map((playerToken) => ({ ...body, playerToken }));
    const statuses = await Promise.all(
      claims.map(async (claim) => (await post('/api/join', claim)).status),
    );
    expect([...statuses].sort()).toEqual([200, 409]);
    const winner = claims[statuses.indexOf(200)]!;
    for (const playerToken of [r.host, winner.playerToken])
      expect(
        (await post('/api/join', { roomId: r.roomId, inviteToken: r.inviteB, playerToken })).status,
      ).toBe(403);
    now += 900000;
    expect((await post('/api/join', winner)).status).toBe(200);
    expect(server.rooms.current()?.state.version).toBe(1);
    expect(server.rooms.current()?.state.seats.B.claimed).toBe(false);
  });
  it('I13/I31 races distinct requests at one version, with exactly one hint and one score', async () => {
    const { a, b, h } = await active();
    const race = async (p: Peer, body: CommandBody) => {
      const first = await envelope(p, body);
      const results = await Promise.all([
        raw(p, first),
        raw(p, { ...first, requestId: requestId() }),
      ]);
      expect(results.filter((x) => x.ok)).toHaveLength(1);
      expect(results.find((x) => !x.ok)).toMatchObject({ code: 'STALE_VERSION' });
      await synced(p);
    };
    await cmd(b, { type: 'trap.lock', payload: { cellId: 9 } });
    await race(a, { type: 'hint.use', payload: {} });
    expect(a.latest().privateTurn).toEqual({ hintSafe: 1 });
    await cmd(a, { type: 'draft.set', payload: { cellId: 12 } });
    await cmd(a, { type: 'collect.lock', payload: {} });
    await race(b, { type: 'turn.reveal', payload: {} });
    await Promise.all([synced(h), synced(a)]);
    for (const peer of [h, a, b]) {
      expect(peer.latest().match?.history).toEqual(h.latest().match?.history);
      expect(peer.latest().match?.history).toHaveLength(1);
      expect(peer.latest().match?.stats.A.score).toBe(12);
      expect(peer.latest()).not.toHaveProperty('privateTurn');
    }
    await cmd(h, { type: 'match.next', payload: {} });
    await cmd(a, { type: 'trap.lock', payload: { cellId: 9 } });
    expect(
      await raw(b, await envelope(b, { type: 'draft.set', payload: { cellId: 12 } })),
    ).toMatchObject({ code: 'INVALID_SELECTION' });
  });
  it('I19/I33 closes an unjudged turn without exposing secrets or accepting old credentials', async () => {
    const { r, h, a, b } = await active();
    await cmd(b, { type: 'trap.lock', payload: { cellId: 9 } });
    await cmd(a, { type: 'hint.use', payload: {} });
    await cmd(a, { type: 'draft.set', payload: { cellId: 12 } });
    await cmd(a, { type: 'collect.lock', payload: {} });
    expect((await raw(h, await envelope(h, { type: 'room.close', payload: {} }))).ok).toBe(true);
    for (const p of [h, a, b]) {
      await waitFor(() => p.events.at(-1)?.view.phase === 'CLOSED');
      expect(p.latest()).not.toHaveProperty('privateTurn');
      expect(p.latest().match?.history).toEqual([]);
      expect(JSON.stringify(p.latest())).not.toMatch(/"trap"|"hintSafe"/);
    }
    expect(server.rooms.current()).toBeNull();
    expect(
      (await post('/api/join', { roomId: r.roomId, inviteToken: r.inviteA, playerToken: r.a }))
        .status,
    ).toBe(410);
    const old = io(origin, {
      reconnection: false,
      transports: ['websocket'],
      extraHeaders: { Origin: origin },
      auth: { protocolVersion: 1, ...a.context },
    });
    peers.push({ ...a, socket: old });
    const failure = await new Promise<unknown>((resolve) =>
      old.once('connect_error', (e) => resolve(e.data)),
    );
    expect(failure).toEqual({ code: 'ROOM_NOT_FOUND' });
  });
  it('I08/I21/I22 rejects malformed credentials, forged roles, invalid origin and oversized HTTP data', async () => {
    const r = await room();
    const h = await connect(r.roomId, r.host, 'HOST');
    const start = await envelope(h, { type: 'match.start', payload: {} });
    expect(await raw(h, { ...start, role: 'A' } as CommandEnvelope)).toMatchObject({
      code: 'BAD_REQUEST',
    });
    expect(await raw(h, { ...start, roomId: requestId() })).toMatchObject({
      code: 'ROOM_NOT_FOUND',
    });
    expect((await post('/api/join', { data: 'x'.repeat(8192) })).status).toBe(413);
    expect((await post('/api/join', {}, { Origin: 'null' })).status).toBe(403);
    expect((await post('/api/join', {}, { 'Content-Type': 'text/plain' })).status).toBe(415);
    for (const headers of [{}, { Origin: origin }] as Record<string, string>[]) {
      const s = io(origin, {
        reconnection: false,
        transports: ['websocket'],
        extraHeaders: headers,
        auth: { protocolVersion: 1, roomId: r.roomId, token: headers.Origin ? 'bad' : r.host },
      });
      peers.push({ ...h, socket: s });
      const rejected = await new Promise<boolean>((resolve) => {
        s.once('connect_error', () => resolve(true));
        s.once('connect', () => resolve(false));
      });
      expect(rejected).toBe(true);
    }
    expect(server.rooms.current()?.state.version).toBe(start.expectedVersion);
  });
  it('I14/I20/I35 rejects commands from the previous match even with a current version', async () => {
    const { h, a, b } = await active();
    const old = await envelope(b, { type: 'trap.lock', payload: { cellId: 9 } });
    for (let i = 0; i < 5; i++) {
      const setter = i % 2 === 0 ? b : a;
      const collector = i % 2 === 0 ? a : b;
      await cmd(setter, { type: 'trap.lock', payload: { cellId: 9 } });
      await cmd(collector, { type: 'draft.set', payload: { cellId: 9 } });
      await cmd(collector, { type: 'collect.lock', payload: {} });
      await cmd(setter, { type: 'turn.reveal', payload: {} });
      if (i < 4) await cmd(h, { type: 'match.next', payload: {} });
    }
    await synced(h);
    expect(h.latest().match).toMatchObject({ outcome: 'B', endReason: 'THREE_MISSES' });
    expect(await raw(h, await envelope(h, { type: 'match.next', payload: {} }))).toMatchObject({
      code: 'BAD_PHASE',
    });
    expect(await raw(b, await envelope(b, { type: 'turn.reveal', payload: {} }))).toMatchObject({
      code: 'BAD_PHASE',
    });
    await cmd(h, { type: 'match.rematch', payload: {} });
    expect(h.latest().players.A.ready).toBe(false);
    expect(h.latest().players.B.ready).toBe(false);
    for (const p of [a, b]) await cmd(p, { type: 'player.ready', payload: { ready: true } });
    await cmd(h, { type: 'match.start', payload: {} });
    expect(h.latest().match?.id).not.toBe(old.matchId);
    expect(h.latest().match?.firstCollector).toBe('B');
    const fresh = await envelope(a, { type: 'trap.lock', payload: { cellId: 9 } });
    expect(await raw(a, { ...fresh, matchId: old.matchId })).toMatchObject({
      code: 'STALE_VERSION',
    });
    expect(server.rooms.current()?.state.version).toBe(fresh.expectedVersion);
  });
  it('I22 rejects a burst of invalid commands and disconnects an oversized frame without committing', async () => {
    const { h, a } = await active();
    const before = await envelope(a, { type: 'trap.lock', payload: { cellId: 9 } });
    const replies = await Promise.all(
      Array.from({ length: 25 }, () => raw(a, { ...before, requestId: requestId() })),
    );
    expect(replies.some((ack) => !ack.ok && ack.code === 'RATE_LIMIT')).toBe(true);
    expect(replies.every((ack) => !ack.ok)).toBe(true);
    expect(server.rooms.current()?.state.version).toBe(before.expectedVersion);
    a.socket.emit('command', { ...before, extra: 'x'.repeat(16384) }, () => {});
    await waitFor(() => h.events.at(-1)?.view.connected.A === false);
    expect(h.latest().phase).toBe('SET_TRAP');
    expect(h.latest().match?.history).toEqual([]);
  });
  it('I24 rejects previous credentials after a server restart', async () => {
    const r = await room();
    await connect(r.roomId, r.host, 'HOST');
    await server.close();
    server = createGameServer({ config });
    origin = 'http://127.0.0.1:' + (await server.listen());
    const s = io(origin, {
      reconnection: false,
      transports: ['websocket'],
      extraHeaders: { Origin: origin },
      auth: { protocolVersion: 1, roomId: r.roomId, token: r.host },
    });
    const rejected = await new Promise<unknown>((resolve) =>
      s.once('connect_error', (e) => resolve(e.data)),
    );
    s.disconnect();
    expect(rejected).toEqual({ code: 'ROOM_NOT_FOUND' });
    expect(server.rooms.current()).toBeNull();
  });
  it('websocket rejects untrusted Origin and invalid credentials', async () => {
    const r = await room();
    for (const [secret, header] of [
      [token(), origin],
      [r.host, 'http://evil.example'],
    ] as const) {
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
