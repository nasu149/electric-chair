import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import type { Invite, PlayerId, Snapshot } from '@pulse-grid/shared';
export function JoinQr({
  player,
  invite,
  view,
  onRotate,
  disabled,
}: {
  player: PlayerId;
  invite?: Invite;
  view: Snapshot;
  onRotate: () => void;
  disabled: boolean;
}) {
  const [data, setData] = useState(''),
    [failed, setFailed] = useState(false),
    [now, setNow] = useState(Date.now());
  const seat = view.players[player],
    online = view.connected[player];
  useEffect(() => {
    let active = true;
    if (!invite || seat.claimed) {
      setData('');
      return;
    }
    setFailed(false);
    setData('');
    void QRCode.toDataURL(invite.joinUrl, {
      width: 228,
      margin: 4,
      errorCorrectionLevel: 'M',
      color: { dark: '#13202d', light: '#ffffff' },
    })
      .then((v) => {
        if (active) setData(v);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [invite, seat.claimed]);
  useEffect(() => {
    if (seat.claimed) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [seat.claimed]);
  const seconds = invite ? Math.max(0, Math.ceil((Date.parse(invite.expiresAt) - now) / 1000)) : 0;
  return (
    <section className="join-card" data-testid={`join-${player}`}>
      <div className="section-head">
        <h3>プレイヤー {player}</h3>
        <span className={seat.ready && online ? 'status-pill good' : 'status-pill'}>
          {seat.ready && online
            ? '準備完了'
            : seat.claimed
              ? online
                ? '接続中'
                : '接続待ち'
              : '未参加'}
        </span>
      </div>
      {seat.claimed ? (
        <div className="joined-state">
          <span className="joined-check" aria-hidden="true">
            ✓
          </span>
          <strong>{seat.name || '名前入力待ち'}</strong>
          <p className="muted">
            {!online
              ? 'スマホの再接続を待っています。'
              : seat.ready
                ? 'PCでの開始を待っています。'
                : 'スマホから準備してください。'}
          </p>
        </div>
      ) : (
        <>
          {invite && seconds > 0 ? (
            <>
              <div className="qr-wrap">
                {data ? (
                  <img
                    src={data}
                    alt={`プレイヤー ${player} 参加用QRコード`}
                    width={228}
                    height={228}
                  />
                ) : (
                  <p>{failed ? 'QR生成失敗。下のURLを使用してください。' : 'QRを準備中…'}</p>
                )}
              </div>
              <p className="muted">
                参加期限：{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
              </p>
              <details className="invite-link">
                <summary>URLで参加</summary>
                <a href={invite.joinUrl} data-testid={`invite-${player}`}>
                  {invite.joinUrl}
                </a>
              </details>
            </>
          ) : (
            <p className="muted">QRを再発行してください。</p>
          )}
          <button className="button secondary compact" disabled={disabled} onClick={onRotate}>
            招待を再発行
          </button>
        </>
      )}
    </section>
  );
}
