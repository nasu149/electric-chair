import { END_REASON_LABELS, type Snapshot } from '@pulse-grid/shared';
export function ResultPanel({ view }: { view: Snapshot }) {
  const m = view.match,
    last = m?.history.at(-1);
  if (!m || !last) return null;
  const name = (p: 'A' | 'B') => (view.players[p].name ? `${p}（${view.players[p].name}）` : p);
  const delta = last.deltas[last.collector];
  return (
    <section
      className={`result-panel ${last.hit ? 'result-hit' : 'result-safe'}`}
      data-testid="turn-result"
      aria-live="polite"
    >
      <div>
        <span className="eyebrow">ターン {last.turnNumber} の結果</span>
        <h2>{last.hit ? 'ハズレ！' : 'セーフ！'}</h2>
        <p>
          {name(last.collector)} が {last.pick} を選択。
          {last.hit ? '得点は0にリセット。' : `${last.pick}点を獲得し、番号を回収。`}
        </p>
        <p className="result-details">
          罠：{last.trap} · ヒント：{last.hintSafe ?? '未使用'} · 残り：{last.availableAfter.length}
          枚
        </p>
      </div>
      <div className="delta" aria-label={`得点変化 ${delta}`}>
        {delta > 0 ? '+' : ''}
        {delta}
        <small> pt</small>
      </div>
      {view.phase === 'FINISHED' && m.outcome && m.endReason && (
        <div className="winner" data-testid="winner">
          <span>試合終了 · {END_REASON_LABELS[m.endReason]}</span>
          <strong>{m.outcome === 'DRAW' ? '引き分け' : name(m.outcome) + ' の勝利！'}</strong>
        </div>
      )}
    </section>
  );
}
