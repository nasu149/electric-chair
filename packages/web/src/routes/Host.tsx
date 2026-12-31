import { useEffect, useState } from 'react';
import { PLAYERS, type Invite, type PlayerId } from '@pulse-grid/shared';
import { createRoom, explain, getConfig, rotateInvite } from '../net/api';
import { clear, hostSessionSchema, randomHex, read, save, type HostSession } from '../net/session';
import { useGame } from '../state/useGame';
import { unlockAudio } from '../effects/feedback';
import { canCommand } from '../state/clientStore';
import { GameHeader } from '../components/GameHeader';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { Scoreboard } from '../components/Scoreboard';
import { Board } from '../components/Board';
import { JoinQr } from '../components/JoinQr';
import { ResultPanel } from '../components/ResultPanel';
import { History } from '../components/History';
import { Rules } from '../components/Rules';
import { SettingsPanel, useFeedbackSettings } from '../components/SettingsPanel';

export function Host() {
  const [session, setSession] = useState<HostSession | null>(() => read('host', hostSessionSchema));
  const [invites, setInvites] = useState<Invite[]>([]);
  return session?.roomId ? (
    <HostRoom
      session={session as HostSession & { roomId: string }}
      initialInvites={invites}
      onExit={() => {
        clear('host');
        setSession(null);
        setInvites([]);
      }}
    />
  ) : (
    <HostSetup
      draft={session}
      onCreated={(s, links) => {
        setInvites(links);
        setSession(s);
      }}
    />
  );
}
function HostSetup({
  draft,
  onCreated,
}: {
  draft: HostSession | null;
  onCreated: (s: HostSession, i: Invite[]) => void;
}) {
  const [candidates, setCandidates] = useState<string[] | null>(null),
    [ip, setIp] = useState(draft?.lanIp ?? ''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    void getConfig()
      .then((c) => {
        if (!alive) return;
        setCandidates(c.lanCandidates);
        setIp((prev) => (c.lanCandidates.includes(prev) ? prev : (c.lanCandidates[0] ?? '')));
      })
      .catch((e) => {
        if (alive) setError(explain(e));
      });
    return () => {
      alive = false;
    };
  }, []);
  async function begin() {
    if (!ip || busy) return;
    setBusy(true);
    setError('');
    try {
      const stored = read('host', hostSessionSchema);
      const s: HostSession = {
        hostToken: stored?.lanIp === ip ? stored.hostToken : randomHex(32),
        lanIp: ip,
        roomId: null,
      };
      save('host', s);
      const response = await createRoom(s);
      const created = { ...s, roomId: response.roomId };
      save('host', created);
      onCreated(created, response.invites);
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="shell setup-shell">
      <GameHeader view={null} />
      <section className="setup-card">
        <h2>ルームを作成</h2>
        <p>PCを共通画面にして、2台のスマホで対戦します。</p>
        <label className="field-label" htmlFor="lan-ip">
          スマホの接続先（PCのLAN IP）
        </label>
        <select
          id="lan-ip"
          value={ip}
          onChange={(e) => setIp(e.target.value)}
          disabled={busy || !candidates?.length}
        >
          {!candidates?.length && (
            <option value="">{candidates === null ? '検出中…' : '接続可能なIPなし'}</option>
          )}
          {candidates?.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
        {error && (
          <p role="alert" className="danger-text">
            {error}
          </p>
        )}
        {candidates?.length === 0 && (
          <p className="muted">PCとスマホを同じ家庭内LANに接続してください。</p>
        )}
        <button className="button primary wide" disabled={!ip || busy} onClick={() => void begin()}>
          {busy ? '作成中…' : 'ルームを作成'}
        </button>
        <p className="muted fine">
          信頼できる家庭内LAN専用（HTTP）。公開ネットワークでは使用しないでください。
        </p>
      </section>
      <Rules />
    </main>
  );
}
function HostRoom({
  session,
  initialInvites,
  onExit,
}: {
  session: HostSession & { roomId: string };
  initialInvites: Invite[];
  onExit: () => void;
}) {
  const { state, client } = useGame(session.roomId, session.hostToken);
  const v = state.snapshot;
  const [invites, setInvites] = useState(initialInvites),
    [busy, setBusy] = useState(false),
    [apiError, setApiError] = useState('');
  const [restored, setRestored] = useState(initialInvites.length > 0);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const { settings, setSettings } = useFeedbackSettings(true, state.feedback, 'HOST');
  const phase = v?.phase;
  useEffect(() => {
    if (phase !== 'LOBBY' || restored || state.connection !== 'ONLINE') return;
    let alive = true;
    void createRoom(session)
      .then((r) => {
        if (alive && r.roomId === session.roomId) {
          setInvites(r.invites);
          setRestored(true);
        }
      })
      .catch((e) => {
        if (alive) {
          setApiError(explain(e));
          setRestoreFailed(true);
          setRestored(true);
        }
      });
    return () => {
      alive = false;
    };
  }, [phase, state.connection, restored, session]);
  useEffect(() => {
    if (state.connection === 'CLOSED') clear('host');
  }, [state.connection]);
  async function rotate(p: PlayerId) {
    setBusy(true);
    setApiError('');
    try {
      const i = await rotateInvite(session, p);
      setInvites((prev) => [...prev.filter((x) => x.playerId !== p), i]);
    } catch (e) {
      setApiError(explain(e));
    } finally {
      setBusy(false);
    }
  }
  const close = () => {
    if (window.confirm('部屋を終了しますか？対戦データは保存されません。'))
      client.send({ type: 'room.close', payload: {} });
  };
  return (
    <main className="shell host-shell">
      <GameHeader view={v} />
      <ConnectionBanner state={state} client={client} />
      {state.connection === 'CLOSED' ? (
        <section className="setup-card">
          <h2>部屋を終了しました</h2>
          <button className="button primary" onClick={onExit}>
            新しい部屋を作る
          </button>
        </section>
      ) : v ? (
        <>
          {v.phase === 'LOBBY' ? (
            <section className="lobby">
              <div className="section-head">
                <div>
                  {PLAYERS.every((p) => v.players[p].claimed) ? (
                    <h2>対戦の準備</h2>
                  ) : (
                    <>
                      <h2>スマホでQRを読み取る</h2>
                      <p className="muted">同じWi-Fiに接続し、異なるQRから参加してください。</p>
                    </>
                  )}
                </div>
              </div>
              <div className="join-grid">
                {PLAYERS.map((p) => (
                  <JoinQr
                    key={p}
                    player={p}
                    view={v}
                    invite={invites.find((x) => x.playerId === p)}
                    disabled={busy || !restored || state.connection !== 'ONLINE'}
                    onRotate={() => void rotate(p)}
                  />
                ))}
              </div>
              {apiError && (
                <p className="danger-text" role="alert">
                  {apiError}
                </p>
              )}
              {restoreFailed && (
                <button
                  className="button secondary"
                  disabled={busy || state.connection !== 'ONLINE'}
                  onClick={() => {
                    setApiError('');
                    setRestoreFailed(false);
                    setRestored(false);
                  }}
                >
                  招待を再取得
                </button>
              )}
              <div className="action-row">
                <button
                  className="button primary"
                  disabled={!canCommand(state, 'match.start')}
                  onClick={() => {
                    if (window.confirm('対戦を開始しますか？')) {
                      if (!settings.muted) void unlockAudio();
                      client.send({ type: 'match.start', payload: {} });
                    }
                  }}
                >
                  対戦開始
                </button>
              </div>
            </section>
          ) : (
            <>
              <Scoreboard view={v} />
              <div className="arena">
                <div className="arena-main">
                  <Board view={v} />
                </div>
                <aside className="arena-side">
                  {v.phase === 'RESULT' || v.phase === 'FINISHED' ? (
                    <ResultPanel view={v} />
                  ) : (
                    <section className="status-card" aria-live="polite">
                      <span className="eyebrow">進行状況</span>
                      <h2>
                        {v.phase === 'SET_TRAP'
                          ? '罠の設定を待っています'
                          : v.phase === 'CHOOSE'
                            ? '回収する番号を選択中'
                            : '判定を待っています'}
                      </h2>
                      <p>
                        {v.phase === 'SET_TRAP'
                          ? '罠役のスマホから設定してください。'
                          : v.phase === 'CHOOSE'
                            ? '候補は共通画面に反映されます。会話で読み合いを楽しんでください。'
                            : '罠役が判定するまでお待ちください。'}
                      </p>
                    </section>
                  )}
                  {v.phase === 'RESULT' && (
                    <button
                      className="button primary wide"
                      disabled={!canCommand(state, 'match.next')}
                      onClick={() => client.send({ type: 'match.next', payload: {} })}
                    >
                      次のターン
                    </button>
                  )}
                  {v.phase === 'FINISHED' && (
                    <button
                      className="button primary wide"
                      disabled={!canCommand(state, 'match.rematch')}
                      onClick={() => {
                        if (window.confirm('再戦しますか？'))
                          client.send({ type: 'match.rematch', payload: {} });
                      }}
                    >
                      再戦
                    </button>
                  )}
                </aside>
              </div>
              <History view={v} />
            </>
          )}
          <div className="footer-actions">
            <SettingsPanel settings={settings} setSettings={setSettings} host />
            <Rules />
            <button
              className="button danger-outline compact"
              disabled={!canCommand(state, 'room.close')}
              onClick={close}
            >
              部屋を終了
            </button>
          </div>
        </>
      ) : (
        <section className="setup-card">
          <h2>接続中</h2>
          <p>サーバーとの同期を待っています。</p>
        </section>
      )}
    </main>
  );
}
