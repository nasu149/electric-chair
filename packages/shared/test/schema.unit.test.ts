import { describe, it, expect } from 'vitest';
import { cellSchema, commandBodySchema, nameSchema, commandSchema } from '../src/index.js';
describe('strict wire inputs', () => {
  it('numeric cell identities only', () => {
    for (const n of [0, 13, 1.5, '12', [1, 2], null])
      expect(cellSchema.safeParse(n).success).toBe(false);
    for (let n = 1; n <= 12; n++) expect(cellSchema.safeParse(n).success).toBe(true);
  });
  it('allows clearing draft but not a null trap or extra keys', () => {
    expect(
      commandBodySchema.safeParse({ type: 'draft.set', payload: { cellId: null } }).success,
    ).toBe(true);
    expect(
      commandBodySchema.safeParse({ type: 'trap.lock', payload: { cellId: null } }).success,
    ).toBe(false);
    expect(commandBodySchema.safeParse({ type: 'hint.use', payload: { cellId: 4 } }).success).toBe(
      false,
    );
    expect(commandBodySchema.safeParse({ type: 'hint.use', payload: {}, role: 'A' }).success).toBe(
      false,
    );
  });
  it('normalizes names and rejects controls/length', () => {
    expect(nameSchema.parse(' 日本語 ')).toBe('日本語');
    expect(nameSchema.safeParse('😊').success).toBe(true);
    for (const s of [
      '',
      '   ',
      'a'.repeat(17),
      'a\u0000b',
      'a\u202eb',
      '\n名前',
      '名前\t',
      'a\u200fb',
      'a\u061cb',
    ])
      expect(nameSchema.safeParse(s).success).toBe(false);
  });
  it('rejects invalid envelopes', () => {
    expect(
      commandSchema.safeParse({
        protocolVersion: 1,
        roomId: 'a'.repeat(32),
        matchId: null,
        requestId: 'b'.repeat(32),
        expectedVersion: Number.MAX_SAFE_INTEGER + 1,
        body: { type: 'match.start', payload: {} },
      }).success,
    ).toBe(false);
  });
});
