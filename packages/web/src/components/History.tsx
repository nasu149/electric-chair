import type { Snapshot } from '@pulse-grid/shared';
export function History({ view }: { view: Snapshot }) {
  const list = view.match?.history ?? [];
  return (
    <details className="history-panel">
      <summary>
        対戦履歴 <span className="muted">({list.length})</span>
      </summary>
      {!list.length ? (
        <p className="muted">判定すると履歴が表示されます。</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>ターン</th>
                <th>回収</th>
                <th>選択</th>
                <th>罠</th>
                <th>ヒント</th>
                <th>判定</th>
                <th>増減</th>
                <th>得点 A:B</th>
                <th>被弾 A:B</th>
                <th>残存番号</th>
              </tr>
            </thead>
            <tbody>
              {[...list].reverse().map((h) => (
                <tr key={h.turnNumber}>
                  <td>{h.turnNumber}</td>
                  <td>{h.collector}</td>
                  <td>{h.pick}</td>
                  <td>{h.trap}</td>
                  <td>{h.hintSafe ?? '—'}</td>
                  <td className={h.hit ? 'danger-text' : 'success-text'}>
                    {h.hit ? 'ハズレ' : '成功'}
                  </td>
                  <td>
                    {h.deltas[h.collector] > 0 ? '+' : ''}
                    {h.deltas[h.collector]}
                  </td>
                  <td>
                    {h.scoresAfter.A}:{h.scoresAfter.B}
                  </td>
                  <td>
                    {h.missesAfter.A}:{h.missesAfter.B}
                  </td>
                  <td>{h.availableAfter.join('、')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  );
}
