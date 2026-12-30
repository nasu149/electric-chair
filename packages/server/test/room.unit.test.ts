import { describe, it, expect } from 'vitest';
import { RoomService } from '../src/service/room.js';
import { randomBytes } from 'node:crypto';
import { createLogger } from '../src/service/logger.js';
const token = () => randomBytes(32).toString('hex');
const inviteToken = (url: string) => new URLSearchParams(new URL(url).hash.slice(1)).get('invite')!;
describe('room credentials and lifecycle', () => {
  it('create, claim retries, token collision, expiry and rotation', () => {
    let now = 1000;
    const rooms = new RoomService({ clock: () => now, logger: createLogger('error', () => {}) });
    const host = token(),
      a = token(),
      other = token();
    const { response } = rooms.create(host, '127.0.0.1', 3000);
    expect(rooms.create(host, '127.0.0.1', 3000).response.roomId).toBe(response.roomId);
    expect(() => rooms.create(other, '127.0.0.1', 3000)).toThrow();
    const x = inviteToken(response.invites[0]!.joinUrl),
      y = inviteToken(response.invites[1]!.joinUrl);
    expect(rooms.join(response.roomId, x, a).changed).toBe(true);
    expect(rooms.join(response.roomId, x, a).changed).toBe(false);
    expect(() => rooms.join(response.roomId, x, other)).toThrow();
    expect(() => rooms.join(response.roomId, y, a)).toThrow();
    expect(() => rooms.rotate(response.roomId, host, 'A')).toThrow();
    now += 15 * 60 * 1000;
    expect(() => rooms.join(response.roomId, y, other)).toThrow();
    const next = rooms.rotate(response.roomId, host, 'B');
    expect(() => rooms.join(response.roomId, y, other)).toThrow();
    expect(rooms.join(response.roomId, inviteToken(next.joinUrl), other).playerId).toBe('B');
    expect(rooms.create(host, '127.0.0.1', 3000).response.invites).toHaveLength(0);
    expect(() => rooms.identify(response.roomId, host, false)).toThrow();
  });
  it('replacing a socket never makes the new socket offline', () => {
    const rooms = new RoomService({ logger: createLogger('error', () => {}) });
    const h = token(),
      { response } = rooms.create(h, '127.0.0.1', 3000);
    rooms.attach(response.roomId, h, true, 'old');
    expect(rooms.attach(response.roomId, h, true, 'new').replaced).toBe('old');
    expect(rooms.detach(response.roomId, 'HOST', 'old')).toBe(false);
    expect(rooms.current()?.state.connected.HOST).toBe(true);
    expect(rooms.detach(response.roomId, 'HOST', 'new')).toBe(true);
  });
});
