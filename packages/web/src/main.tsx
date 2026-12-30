import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Host } from './routes/Host';
import { Join } from './routes/Join';
import { Play } from './routes/Play';
import { GameHeader } from './components/GameHeader';
import { Rules } from './components/Rules';
import './styles/app.css';
function App() {
  const path = location.pathname;
  if (path === '/host') return <Host />;
  if (path === '/join') return <Join />;
  if (path === '/play') return <Play />;
  return (
    <main className="shell setup-shell">
      <GameHeader view={null} />
      <section className="setup-card">
        <h2>ローカル対戦を始める</h2>
        <p>PCは共通画面、スマートフォンは各プレイヤーの操作画面です。</p>
        <a className="button primary wide" href="/host">
          PCでルームを作成
        </a>
        <a className="button secondary wide" href="/play">
          参加済みの方
        </a>
        <p className="muted">新規プレイヤーはPCのQRコードを読み取ってください。</p>
      </section>
      <Rules />
    </main>
  );
}
const el = document.getElementById('root');
if (!el) throw new Error('root not found');
createRoot(el).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
