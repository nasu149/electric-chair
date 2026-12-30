import { PHASE_LABELS, roundNumber, type Snapshot } from '@pulse-grid/shared';
export function GameHeader({ view }: { view: Snapshot | null }) {
  return (
    <header className="game-header">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">
          P
        </span>
        <div>
          <h1>Pulse Grid</h1>
          <p>対面心理戦</p>
        </div>
      </div>
      <div className="header-status">
        {view?.match && (
          <span className="turn-label">
            第{roundNumber(view.match.turn.turnNumber)}回戦{' '}
            <small>ターン {view.match.turn.turnNumber}</small>
          </span>
        )}
        <span className="status-pill">{view ? PHASE_LABELS[view.phase] : '接続準備'}</span>
      </div>
    </header>
  );
}
