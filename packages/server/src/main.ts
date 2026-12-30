import { fileURLToPath } from 'node:url';
import { createGameServer } from './app.js';
import { loadConfig } from './config.js';
const staticDir = fileURLToPath(new URL('../../web/dist/', import.meta.url));
async function main() {
  const config = loadConfig(process.env, staticDir);
  const server = createGameServer({ config });
  const port = await server.listen();
  console.log('Pulse Grid — PCで開く: http://127.0.0.1:' + port + '/host');
  console.log(
    'LAN候補: ' + (config.lanCandidates.join(', ') || 'なし（家庭内LANを確認してください）'),
  );
  console.log('家庭内の信頼できるLAN専用です。終了・再起動で対戦データが失われます。');
  let closing = false;
  const stop = () => {
    if (closing) return;
    closing = true;
    void server.close().then(() => {
      process.exitCode = 0;
    });
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
main().catch(() => {
  console.error('起動できませんでした。ポートと設定を確認してください。');
  process.exitCode = 1;
});
