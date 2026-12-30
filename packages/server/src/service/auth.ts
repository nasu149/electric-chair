import { createHash, timingSafeEqual } from 'node:crypto';
import { tokenSchema } from '@pulse-grid/shared';
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export function matches(token: string, hash: string | null | undefined): boolean {
  if (!hash || !tokenSchema.safeParse(token).success) return false;
  return timingSafeEqual(Buffer.from(digest(token), 'hex'), Buffer.from(hash, 'hex'));
}
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return (
      '{' +
      Object.keys(obj)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonical(obj[k]))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value);
}
