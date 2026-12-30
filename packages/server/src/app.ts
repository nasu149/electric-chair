import express from 'express';
import { createServer, type IncomingMessage } from 'node:http';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { RoomService } from './service/room.js';
import { createLogger, type Logger } from './service/logger.js';
import { loadConfig, isLoopback, isPrivateIPv4, normalizeAddress, type Config } from './config.js';
import type { RandomSource } from './domain/types.js';
import { bindSockets } from './transport/socket.js';
import { apiRouter, httpErrorHandler, sendError } from './transport/http.js';

type AppOptions = {
  config?: Config;
  logger?: Logger;
  rng?: RandomSource;
  clock?: () => number;
  tokenFactory?: () => string;
};
export function createGameServer(options: AppOptions = {}) {
  const config = options.config ?? loadConfig();
  const log = options.logger ?? createLogger(config.logLevel);
  const rooms = new RoomService({
    rng: options.rng,
    clock: options.clock,
    tokenFactory: options.tokenFactory,
    logger: log,
  });
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);
  const http = createServer(app);
  function port() {
    const address = http.address();
    return typeof address === 'object' && address ? address.port : config.port;
  }
  function allowedHosts() {
    return new Set(['127.0.0.1', ...config.lanCandidates].map((ip) => `${ip}:${port()}`));
  }
  function guard(req: IncomingMessage, requireOrigin: boolean) {
    const host = req.headers.host;
    if (!host || !allowedHosts().has(host)) return false;
    const remote = normalizeAddress(req.socket.remoteAddress);
    if (!isLoopback(remote) && !isPrivateIPv4(remote)) return false;
    const origin = req.headers.origin;
    return origin === undefined ? !requireOrigin : origin === `http://${host}`;
  }
  app.use((req, res, next) => {
    if (!guard(req, req.method === 'POST')) {
      sendError(res, 'FORBIDDEN');
      return;
    }
    const host = req.headers.host;
    res.set({
      'Content-Security-Policy': `default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; img-src 'self' data:; style-src 'self'; connect-src 'self' ws://${host}`,
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
    });
    next();
  });
  const socketTransport = bindSockets(http, rooms, guard, log);
  app.use('/api', apiRouter(config, port, rooms, socketTransport.publish));
  const staticDir = resolve(config.staticDir);
  const index = resolve(staticDir, 'index.html');
  app.use(
    express.static(staticDir, {
      index: false,
      fallthrough: true,
      setHeaders: (res, p) => {
        if (p.endsWith('.html')) res.setHeader('Cache-Control', 'no-store');
      },
    }),
  );
  app.get(['/', '/host', '/join', '/play'], (_req, res) => {
    if (!existsSync(index)) {
      res
        .status(503)
        .type('text')
        .send('Webアプリがビルドされていません。npm run build を実行してください。');
      return;
    }
    res.set('Cache-Control', 'no-store');
    res.sendFile(index);
  });
  app.use((_req, res) => {
    res.status(404).type('text').send('ページが見つかりません。');
  });
  app.use(httpErrorHandler);
  return {
    http,
    io: socketTransport.io,
    rooms,
    port,
    config,
    listen: () =>
      new Promise<number>((resolveListen, reject) => {
        http.once('error', reject);
        http.listen(config.port, config.bindHost, () => {
          http.off('error', reject);
          resolveListen(port());
        });
      }),
    close: () =>
      new Promise<void>((res) => {
        socketTransport.io.close(() => res());
      }),
  };
}
