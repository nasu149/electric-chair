import { useEffect, useState } from 'react';
import { nameSchema, type CellId, type Snapshot } from '@pulse-grid/shared';
import { clear, playerSessionSchema, read, type PlayerSession } from '../net/session';
import { useGame } from '../state/useGame';
import { canCommand, type ClientState, type GameClient } from '../state/clientStore';
import { GameHeader } from '../components/GameHeader';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { Scoreboard } from '../components/Scoreboard';
import { Board } from '../components/Board';
import { ResultPanel } from '../components/ResultPanel';
import { History } from '../components/History';
import { Rules } from '../components/Rules';
import { useFeedbackSettings, SettingsPanel } from '../components/SettingsPanel';

export function Play() {
  const [session] = useState(() => read('player', playerSessionSchema));
  return session ? (
    <PlayerGame session={session} />
  ) : (
    <main className="shell mobile-shell">
      <GameHeader view={null} />
      <section className="setup-card">
        <h2>QRコードから参加</h2>
        <p>PCに表示された招待QRを読み取ってください。</p>
        <a href="/join">招待ページ</a>
      </section>
      <Rules />
    </main>
  );
}
function PlayerGame({ session }: { session: PlayerSession }) {
  const { state, client } = useGame(session.roomId, session.playerToken);
  const v = state.snapshot;
  const { settings, setSettings } = useFeedbackSettings(false, state.feedback, session.playerId);
  useEffect(() => {
    if (state.connection === 'CLOSED') clear('player');
  }, [state.connection]);
  return (
    <main className="shell mobile-shell">
      <GameHeader view={v} />
      <ConnectionBanner state={state} client={client} />
      {state.connection === 'CLOSED' ? (
        <section className="setup-card">
          <h2>部屋が終了しました</h2>
          <p>新しい対戦に参加するにはPCのQRを読み取ってください。</p>
        </section>
      ) : v && v.viewer !== 'HOST' ? (
        <>
          {v.phase === 'LOBBY' ? (
            <PlayerLobby key={v.roomId} view={v} state={state} client={client} />
          ) : (
            <>
              <Scoreboard view={v} />
              <PlayerTurn
                key={v.match?.id + ':' + v.match?.turn.turnNumber}
                view={v}
                state={state}
                client={client}
              />
              <History view={v} />
            </>
          )}
          <SettingsPanel settings={settings} setSettings={setSettings} host={false} />
          <Rules />
        </>
      ) : (
        <section className="setup-card">
          <h2>接続を待っています</h2>
          <p>サーバーからの同期を待っています。</p>
        </section>
      )}
    </main>
  );
}
function PlayerLobby({
  view,
  state,
  client,
}: {
  view: Snapshot;
  state: ClientState;
  client: GameClient;
}) {
  const p = view.viewer === 'A' ? 'A' : 'B',
    seat = view.players[p];
  const [name, setName] = useState(seat.name ?? '');
  useEffect(() => {
    setName(seat.name ?? '');
  }, [seat.name]);
  const parsed = nameSchema.safeParse(name),
    saved = parsed.success && seat.name === parsed.data;
  return (
    <section className="setup-card">
      <span className="status-pill">プレイヤー {p}</span>
      <h2>準備する</h2>
      <label className="field-label" htmlFor="player-name">
        表示名
      </label>
      <input
        id="player-name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={32}
        autoComplete="off"
        placeholder="1〜16文字"
      />
      <div className="action-row">
        <button
          className="button secondary"
          disabled={!parsed.success || saved || !canCommand(state, 'player.update')}
          onClick={() => {
            if (parsed.success)
              client.send({ type: 'player.update', payload: { name: parsed.data } });
          }}
        >
          名前を保存
        </button>
      </div>
      <button
        className="button primary wide"
        disabled={!saved || !canCommand(state, 'player.ready')}
        onClick={() => client.send({ type: 'player.ready', payload: { ready: !seat.ready } })}
      >
        {seat.ready ? '準備完了を取り消す' : '準備完了'}
      </button>
      {seat.ready && (
        <p className="success-text" role="status">
          PCでの開始を待っています。
        </p>
      )}
      <div className="lobby-player-state">
        <span>相手：{view.players[p === 'A' ? 'B' : 'A'].name || '参加待ち'}</span>
        <span className="muted">
          {view.players[p === 'A' ? 'B' : 'A'].ready ? '準備完了' : '準備中'}
        </span>
      </div>
    </section>
  );
}
function PlayerTurn({
  view,
  state,
  client,
}: {
  view: Snapshot;
  state: ClientState;
  client: GameClient;
}) {
  const [localTrap, setLocalTrap] = useState<CellId | null>(null);
  useEffect(() => {
    if (
      view.phase !== 'SET_TRAP' ||
      state.connection !== 'ONLINE' ||
      !Object.values(view.connected).every(Boolean)
    )
      setLocalTrap(null);
  }, [view.phase, state.connection, view.connected]);
  const m = view.match;
  if (!m) return null;
  const isSetter = view.viewer === m.turn.setter,
    isCollector = view.viewer === m.turn.collector;
  const canSet = isSetter && view.phase === 'SET_TRAP';
  const canPick = isCollector && view.phase === 'CHOOSE';
  const hint =
    view.privateTurn && 'hintSafe' in view.privateTurn ? view.privateTurn.hintSafe : null;
  if (view.phase === 'RESULT' || view.phase === 'FINISHED')
    return (
      <>
        <ResultPanel view={view} />
        <Board view={view} />
        <p className="muted center">
          {view.phase === 'FINISHED'
            ? 'PCで再戦または終了を選んでください。'
            : 'PCで次のターンへ進んでください。'}
        </p>
      </>
    );
  const description = canSet
    ? '相手が選びそうな番号に罠を仕掛けます。あなたにだけ見えます。'
    : canPick
      ? '番号を1つ選んでください。候補は相手にも表示されます。'
      : view.phase === 'SET_TRAP'
        ? '相手が罠を設定しています。'
        : view.phase === 'CHOOSE'
          ? '相手が選ぶ番号を読み合いましょう。'
          : isSetter
            ? '相手が番号を確定しました。判定できます。'
            : '相手が判定するまでお待ちください。';
  return (
    <section className="player-turn">
      <div className="turn-heading">
        <span className={isSetter ? 'role-chip setter' : 'role-chip collector'}>
          {isSetter ? 'あなたは罠役' : 'あなたは回収役'}
        </span>
        <p role="status">{description}</p>
      </div>
      <Board
        view={view}
        selected={canSet ? localTrap : undefined}
        enabled={
          canSet ? canCommand(state, 'trap.lock') : canPick && canCommand(state, 'draft.set')
        }
        onPick={
          canSet
            ? (n) => setLocalTrap(n === localTrap ? null : n)
            : canPick
              ? (n) =>
                  client.send({
                    type: 'draft.set',
                    payload: { cellId: n === m.turn.draft ? null : n },
                  })
              : undefined
        }
      />
      <div className="player-actions">
        {canSet && (
          <button
            className="button primary wide"
            disabled={localTrap === null || !canCommand(state, 'trap.lock')}
            onClick={() => {
              if (localTrap !== null && window.confirm(`番号 ${localTrap} に罠を確定しますか？`))
                client.send({ type: 'trap.lock', payload: { cellId: localTrap } });
            }}
          >
            罠を確定{localTrap !== null ? '：' + localTrap : ''}
          </button>
        )}
        {canPick && (
          <>
            <div className="hint-box">
              <div>
                <strong>安全ヒント</strong>
                <p>
                  {hint !== null
                    ? `安全な番号は ${hint} です（あなたにだけ見えます）。`
                    : m.stats[m.turn.collector].hintUsed
                      ? 'この試合ではヒント使用済み。'
                      : '1試合に1回だけ、安全な番号を確認できます。'}
                </p>
              </div>
              <button
                className="button secondary compact"
                disabled={!canCommand(state, 'hint.use')}
                onClick={() => {
                  if (window.confirm('ヒントを使いますか？ この試合では再使用できません。'))
                    client.send({ type: 'hint.use', payload: {} });
                }}
              >
                ヒントを使う
              </button>
            </div>
            <button
              className="button primary wide"
              disabled={!canCommand(state, 'collect.lock')}
              onClick={() => {
                if (window.confirm(`番号 ${m.turn.draft} で確定しますか？`))
                  client.send({ type: 'collect.lock', payload: {} });
              }}
            >
              選択を確定{m.turn.draft !== null ? '：' + m.turn.draft : ''}
            </button>
          </>
        )}
        {view.phase === 'WAIT_REVEAL' && isSetter && (
          <button
            className="button reveal wide"
            disabled={!canCommand(state, 'turn.reveal')}
            onClick={() => client.send({ type: 'turn.reveal', payload: {} })}
          >
            判定する
          </button>
        )}
      </div>
    </section>
  );
}
