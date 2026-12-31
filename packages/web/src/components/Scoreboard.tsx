import { PLAYERS, RULES_V1, type Snapshot } from '@pulse-grid/shared';
export function Scoreboard({ view }: { view: Snapshot }) {
  const m = view.match;
  return (
    <div className="scoreboard" aria-label="得点と被弾">
      {PLAYERS.map((p) => {
        const s = m?.stats[p],
          role = m?.turn.collector === p ? '回収役' : m?.turn.setter === p ? '罠役' : 'プレイヤー';
        return (
          <section
            key={p}
            className={`score-card player-${p.toLowerCase()}${m?.turn.collector === p ? ' active-player' : ''}`}
            data-player={p}
          >
            <div className="player-heading">
              <span className="player-letter">{p}</span>
              <div className="player-meta">
                <strong>{view.players[p].name || 'プレイヤー ' + p}</strong>
                <span>
                  {role}
                  {view.viewer === p && <span className="self-label"> · あなた</span>}
                </span>
              </div>
              <span
                className={view.connected[p] ? 'presence online' : 'presence'}
                title={view.connected[p] ? '接続中' : '未接続'}
                aria-label={view.connected[p] ? '接続中' : '未接続'}
              />
            </div>
            <div className="score-line">
              <strong data-testid={`score-${p}`} className="score-value">
                {s?.score ?? 0}
              </strong>
              <span> / {RULES_V1.winScore} pt</span>
            </div>
            <progress
              value={Math.min(s?.score ?? 0, RULES_V1.winScore)}
              max={RULES_V1.winScore}
              aria-label={`${p} の得点`}
            />
            <div className="stats-line">
              <span>
                被弾 <strong data-testid={`miss-${p}`}>{s?.missedTurns ?? 0}</strong>/3
              </span>
              <span className="miss-dots" aria-hidden="true">
                {[0, 1, 2].map((i) => (
                  <i className={i < (s?.missedTurns ?? 0) ? 'filled' : ''} key={i} />
                ))}
              </span>
              <span>
                ヒント <strong data-testid={`hint-${p}`}>{s?.hintUsed ? 0 : 1}</strong>/1
              </span>
            </div>
          </section>
        );
      })}
    </div>
  );
}
