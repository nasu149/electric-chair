import { RULES_V1, type CellId, type Snapshot } from '@pulse-grid/shared';
type Props = {
  view: Snapshot;
  selected?: CellId | null;
  onPick?: (n: CellId) => void;
  enabled?: boolean;
};
export function Board({ view, selected, onPick, enabled = false }: Props) {
  const m = view.match;
  if (!m) return null;
  const result =
    view.phase === 'RESULT' || view.phase === 'FINISHED' ? m.history.at(-1) : undefined;
  const privateTrap = view.privateTurn && 'trap' in view.privateTurn ? view.privateTurn.trap : null;
  const hint =
    view.privateTurn && 'hintSafe' in view.privateTurn ? view.privateTurn.hintSafe : null;
  const candidate = selected !== undefined ? selected : (m.turn.lockedPick ?? m.turn.draft);
  return (
    <section className="board-panel" aria-label="番号盤面">
      <div className="section-head">
        <h2>番号パネル</h2>
        <span className="muted">
          残り <strong className="tabular">{m.available.length}</strong> / 12
        </span>
      </div>
      <div className="board">
        {RULES_V1.cells.map((n) => {
          const available = m.available.includes(n),
            isSelected = candidate === n,
            isTrap = privateTrap === n || result?.trap === n,
            isHint = hint === n,
            isResult = result?.pick === n;
          const className = [
            'cell',
            !available ? 'removed' : '',
            isSelected ? 'selected' : '',
            isTrap ? 'trap' : '',
            isHint ? 'hint' : '',
            isResult ? (result.hit ? 'hit' : 'safe') : '',
          ]
            .filter(Boolean)
            .join(' ');
          const notes = [
            !available ? '回収済' : null,
            isTrap ? '罠' : null,
            isHint ? '安全' : null,
            isResult ? (result.hit ? 'ハズレ' : '成功') : null,
            isSelected && !isResult ? (selected !== undefined ? '罠候補' : '候補') : null,
          ].filter(Boolean);
          const content = (
            <>
              <span className="cell-number">{n}</span>
              <span className="cell-note">{notes.join('・') || ' '}</span>
            </>
          );
          const label = `番号 ${n}${notes.length ? '、' + notes.join('、') : ''}`;
          return onPick ? (
            <button
              key={n}
              type="button"
              className={className}
              disabled={!available || !enabled}
              aria-label={label}
              aria-pressed={isSelected}
              data-cell={n}
              onClick={() => onPick(n)}
            >
              {content}
            </button>
          ) : (
            <div key={n} className={className} aria-label={label} data-cell={n}>
              {content}
            </div>
          );
        })}
      </div>
    </section>
  );
}
