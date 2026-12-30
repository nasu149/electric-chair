import { ERROR_MESSAGES, type ErrorCode } from '@pulse-grid/shared';
export class DomainError extends Error {
  constructor(readonly code: ErrorCode) {
    super(ERROR_MESSAGES[code]);
    this.name = 'DomainError';
  }
}
export function fail(code: ErrorCode): never {
  throw new DomainError(code);
}
export function requireThat(value: unknown, code: ErrorCode): asserts value {
  if (!value) fail(code);
}
