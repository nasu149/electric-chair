import { idSchema, tokenSchema, playerSchema } from '@pulse-grid/shared';
import { z } from 'zod';
export const hostSessionSchema = z.strictObject({
  hostToken: tokenSchema,
  lanIp: z.string(),
  roomId: idSchema.nullable(),
});
export const playerSessionSchema = z.strictObject({
  roomId: idSchema,
  playerId: playerSchema,
  playerToken: tokenSchema,
});
export const joinDraftSchema = z.strictObject({
  roomId: idSchema,
  inviteToken: tokenSchema,
  playerToken: tokenSchema,
});
export const settingsSchema = z.strictObject({
  muted: z.boolean(),
  volume: z.number().min(0).max(1),
  reduceMotion: z.boolean(),
  vibrationEnabled: z.boolean(),
});
export type HostSession = z.infer<typeof hostSessionSchema>;
export type PlayerSession = z.infer<typeof playerSessionSchema>;
export type JoinDraft = z.infer<typeof joinDraftSchema>;
export type Settings = z.infer<typeof settingsSchema>;
const KEYS = {
  host: 'pg:host:v1',
  player: 'pg:player:v1',
  joinDraft: 'pg:joinDraft:v1',
  settings: 'pg:settings:v1',
};
export function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}
export function read<T>(key: keyof typeof KEYS, schema: z.ZodType<T>): T | null {
  try {
    const value = sessionStorage.getItem(KEYS[key]);
    if (value === null) return null;
    const parsed = schema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
export function save(key: keyof typeof KEYS, value: unknown) {
  sessionStorage.setItem(KEYS[key], JSON.stringify(value));
}
export function clear(key: keyof typeof KEYS) {
  try {
    sessionStorage.removeItem(KEYS[key]);
  } catch {
    /* Storage unavailable. */
  }
}
export function defaultSettings(host: boolean): Settings {
  return {
    muted: !host,
    volume: 0.3,
    reduceMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    vibrationEnabled: false,
  };
}
export function loadSettings(host: boolean): Settings {
  return read('settings', settingsSchema) ?? defaultSettings(host);
}
export function parseInviteFragment(hash: string) {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  if (
    p.getAll('room').length !== 1 ||
    p.getAll('invite').length !== 1 ||
    [...p.keys()].some((k) => k !== 'room' && k !== 'invite')
  )
    return null;
  const parsed = z
    .strictObject({ roomId: idSchema, inviteToken: tokenSchema })
    .safeParse({ roomId: p.get('room'), inviteToken: p.get('invite') });
  return parsed.success ? parsed.data : null;
}
