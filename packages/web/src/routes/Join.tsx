import { useEffect, useState } from 'react';
import { joinRoom, explain } from '../net/api';
import {
  parseInviteFragment,
  randomHex,
  read,
  save,
  clear,
  joinDraftSchema,
  playerSessionSchema,
  type JoinDraft,
} from '../net/session';
import { GameHeader } from '../components/GameHeader';
import { Rules } from '../components/Rules';
export function Join() {
  const [draft, setDraft] = useState<JoinDraft | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [already] = useState(() => read('player', playerSessionSchema));
  useEffect(() => {
    function loadInvite() {
      setDraft(null);
      setError('');
      try {
        const old = read('joinDraft', joinDraftSchema),
          fragment = window.location.hash;
        if (fragment) {
          const link = parseInviteFragment(fragment);
          if (!link) {
            history.replaceState(null, '', '/join');
            clear('joinDraft');
            setError('招待URLが無効です。最新のQRを読み取ってください。');
            return;
          }
          const value =
            old?.roomId === link.roomId && old.inviteToken === link.inviteToken
              ? old
              : { ...link, playerToken: randomHex(32) };
          save('joinDraft', value);
          history.replaceState(null, '', '/join');
          setDraft(value);
        } else if (old) {
          setDraft(old);
        } else setError('新しい招待QRを読み取ってください。');
      } catch {
        setError(
          'ブラウザに参加情報を保存できません。プライベートモードなどの制限を確認してください。',
        );
      }
    }
    loadInvite();
    window.addEventListener('hashchange', loadInvite);
    return () => window.removeEventListener('hashchange', loadInvite);
  }, []);
  async function join() {
    if (!draft || busy) return;
    if (already && !window.confirm('現在の参加情報を新しい招待に切り替えますか？')) return;
    setBusy(true);
    setError('');
    try {
      const response = await joinRoom(draft);
      save('player', { ...response, playerToken: draft.playerToken });
      clear('joinDraft');
      location.replace('/play');
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="shell mobile-shell">
      <GameHeader view={null} />
      <section className="setup-card">
        <h2>対戦に参加する</h2>
        <p>この招待はプレイヤー1人分です。PCの共通画面を見ながら対戦してください。</p>
        {error && (
          <p className="danger-text" role="alert">
            {error}
          </p>
        )}
        <button
          className="button primary wide"
          disabled={!draft || busy}
          onClick={() => void join()}
        >
          {busy ? '参加中…' : '参加する'}
        </button>
        {already && (
          <a className="button secondary wide" href="/play">
            現在の対戦に戻る
          </a>
        )}
      </section>
      <Rules />
    </main>
  );
}
