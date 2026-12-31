import { ERROR_MESSAGES } from '@pulse-grid/shared';
import type { ClientState, GameClient } from '../state/clientStore';
export function ConnectionBanner({ state, client }: { state: ClientState; client: GameClient }) {
  if (
    state.connection === 'ONLINE' &&
    !state.pending &&
    !state.error &&
    state.snapshot &&
    Object.values(state.snapshot.connected).every(Boolean)
  )
    return null;
  const message = state.error
    ? ERROR_MESSAGES[state.error]
    : state.pending
      ? '送信中…'
      : state.connection === 'CONNECTING'
        ? '接続・同期中…'
        : state.connection === 'OFFLINE'
          ? '接続が切れました。復帰しない場合は再接続してください。'
          : state.connection === 'REPLACED'
            ? '別タブで接続されています。'
            : state.connection === 'CLOSED'
              ? '部屋は終了しました。'
              : !state.snapshot?.connected.HOST
                ? 'PCの接続を待っています。'
                : '接続していないプレイヤーがいます。';
  return (
    <div
      className={`connection-banner ${state.error ? 'error' : ''}`}
      role={state.error ? 'alert' : 'status'}
    >
      <span>{message}</span>
      {(state.connection === 'OFFLINE' || state.connection === 'REPLACED') && (
        <button className="button compact secondary" onClick={client.retry}>
          再接続
        </button>
      )}
      {state.connection === 'ONLINE' && state.error && (
        <button className="text-button" onClick={client.clearError}>
          閉じる
        </button>
      )}
    </div>
  );
}
