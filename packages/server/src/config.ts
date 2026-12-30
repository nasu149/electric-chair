import { networkInterfaces } from 'node:os';
import { isIP } from 'node:net';
import type { LogLevel } from './service/logger.js';
export type Config = {
  port: number;
  bindHost: '0.0.0.0' | '127.0.0.1';
  lanCandidates: string[];
  logLevel: LogLevel;
  testMode: boolean;
  staticDir: string;
};
export function normalizeAddress(ip: string | undefined): string {
  return (ip ?? '').replace(/^::ffff:/, '');
}
export function isLoopback(ip: string | undefined): boolean {
  return ['127.0.0.1', '::1'].includes(normalizeAddress(ip));
}
export function isPrivateIPv4(ip: string): boolean {
  if (isIP(ip) !== 4) return false;
  const [a, b] = ip.split('.').map(Number);
  return (
    a === 10 || (a === 172 && b !== undefined && b >= 16 && b <= 31) || (a === 192 && b === 168)
  );
}
export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  staticDir = 'packages/web/dist',
): Config {
  const testMode = env.NODE_ENV === 'test' && env.TEST_MODE === 'true';
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || (port < 1024 && !(testMode && port === 0)) || port > 65535)
    throw new Error('PORTは1024〜65535にしてください');
  const bindHost = env.BIND_HOST ?? '0.0.0.0';
  if (bindHost !== '0.0.0.0' && bindHost !== '127.0.0.1')
    throw new Error('BIND_HOSTは0.0.0.0または127.0.0.1');
  let lanCandidates: string[] = [];
  if (bindHost === '0.0.0.0') {
    try {
      lanCandidates = [
        ...new Set(
          Object.values(networkInterfaces()).flatMap((infos) =>
            (infos ?? [])
              .filter((i) => i.family === 'IPv4' && !i.internal && isPrivateIPv4(i.address))
              .map((i) => i.address),
          ),
        ),
      ].sort();
    } catch {
      // Sandboxed environments may not allow interface enumeration. Do not invent an address.
      console.warn('LANインターフェースを取得できません。PCのネットワーク設定を確認してください。');
    }
  }
  if (testMode) lanCandidates.push('127.0.0.1');
  const selected = env.LAN_IP;
  if (selected && !lanCandidates.includes(selected))
    throw new Error('LAN_IPがPCのプライベートIPv4に一致しません');
  const logLevel = env.LOG_LEVEL ?? 'info';
  if (logLevel !== 'debug' && logLevel !== 'info' && logLevel !== 'warn' && logLevel !== 'error')
    throw new Error('LOG_LEVELが無効です');
  return {
    port,
    bindHost,
    lanCandidates: selected ? [selected] : lanCandidates,
    logLevel,
    testMode,
    staticDir,
  };
}
