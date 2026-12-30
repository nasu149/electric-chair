import { describe, it, expect } from 'vitest';
import { project } from '../../server/src/service/projection.js';
import { applyCommand, initialState } from '../../server/src/domain/engine.js';
import { canCommand, type ClientState } from '../src/state/clientStore.js';
import type { Role } from '@pulse-grid/shared';

describe('frontend command availability', () => {
  it('respects phase, roles, shared presence, hint consumption and locally missing candidate', () => {
    let room = initialState('a'.repeat(32));
    room.connected = { HOST: true, A: true, B: true };
    room.seats = {
      A: { claimed: true, name: 'A', ready: true },
      B: { claimed: true, name: 'B', ready: true },
    };
    const view = (role: Role): ClientState => ({
      connection: 'ONLINE',
      snapshot: project(room, role),
      pending: null,
      error: null,
      feedback: null,
    });
    const rng = { int: () => 0, id: () => 'b'.repeat(32) };
    expect(canCommand(view('HOST'), 'match.start')).toBe(true);
    expect(canCommand(view('A'), 'match.start')).toBe(false);
    room = applyCommand(room, 'HOST', { type: 'match.start', payload: {} }, rng);
    expect(canCommand(view('B'), 'trap.lock')).toBe(true);
    expect(canCommand(view('A'), 'trap.lock')).toBe(false);
    room = applyCommand(room, 'B', { type: 'trap.lock', payload: { cellId: 9 } }, rng);
    expect(canCommand(view('A'), 'draft.set')).toBe(true);
    expect(canCommand(view('A'), 'collect.lock')).toBe(false);
    expect(canCommand(view('A'), 'hint.use')).toBe(true);
    expect(canCommand(view('B'), 'hint.use')).toBe(false);
    room.connected.B = false;
    expect(canCommand(view('A'), 'draft.set')).toBe(false);
    room.connected.B = true;
    room = applyCommand(room, 'A', { type: 'hint.use', payload: {} }, rng);
    expect(canCommand(view('A'), 'hint.use')).toBe(false);
    room = applyCommand(room, 'A', { type: 'draft.set', payload: { cellId: 1 } }, rng);
    expect(canCommand(view('A'), 'collect.lock')).toBe(true);
    expect(canCommand({ ...view('A'), connection: 'OFFLINE' }, 'collect.lock')).toBe(false);
    room = applyCommand(room, 'A', { type: 'collect.lock', payload: {} }, rng);
    expect(canCommand(view('B'), 'turn.reveal')).toBe(true);
    expect(canCommand(view('HOST'), 'turn.reveal')).toBe(false);
  });
});
