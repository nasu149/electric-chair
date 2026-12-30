import type { Role, ErrorCode } from '@pulse-grid/shared';
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
const ranks: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };
type Fields = {
  role?: Role;
  roomId?: string;
  version?: number;
  code?: ErrorCode;
  elapsedMs?: number;
};
export function createLogger(level: LogLevel = 'info', sink: (line: string) => void = console.log) {
  return (severity: LogLevel, event: string, fields: Fields = {}) => {
    if (ranks[severity] < ranks[level]) return;
    // Only explicitly safe metadata. Never include raw body/URL/credentials/errors.
    sink(
      JSON.stringify({
        time: new Date().toISOString(),
        level: severity,
        event,
        role: fields.role,
        roomId: fields.roomId?.slice(0, 8),
        version: fields.version,
        code: fields.code,
        elapsedMs: fields.elapsedMs,
      }),
    );
  };
}
export type Logger = ReturnType<typeof createLogger>;
