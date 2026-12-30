import { useEffect, useRef, useState } from 'react';
import type { Role, TurnResult } from '@pulse-grid/shared';
import { loadSettings, save, type Settings } from '../net/session';
import { unlockAudio, shortSound, playFeedback } from '../effects/feedback';
export function useFeedbackSettings(host: boolean, feedback: TurnResult | null, viewer: Role) {
  const [settings, setSettings] = useState(() => loadSettings(host));
  const last = useRef('');
  useEffect(() => {
    document.documentElement.classList.toggle('reduce-motion', settings.reduceMotion);
    try {
      save('settings', settings);
    } catch {
      /* optional preferences */
    }
  }, [settings]);
  useEffect(() => {
    if (!feedback) return;
    const key = feedback.matchId + ':' + feedback.turnNumber;
    if (last.current === key) return;
    last.current = key;
    playFeedback(feedback, viewer, settings);
  }, [feedback, settings, viewer]);
  return { settings, setSettings };
}
export function SettingsPanel({
  settings,
  setSettings,
  host,
}: {
  settings: Settings;
  setSettings: (s: Settings) => void;
  host: boolean;
}) {
  const [audioReady, setAudioReady] = useState(false);
  const [testStatus, setTestStatus] = useState('');
  const change = (update: Partial<Settings>) => setSettings({ ...settings, ...update });
  return (
    <details className="settings">
      <summary>演出設定</summary>
      <div className="settings-grid">
        <label className="check-label">
          <input
            type="checkbox"
            checked={!settings.muted}
            onChange={async (e) => {
              const enabled = e.target.checked;
              change({ muted: !enabled });
              if (enabled) setAudioReady(await unlockAudio());
            }}
          />
          効果音
        </label>
        <label className="range-label">
          音量 {Math.round(settings.volume * 100)}%
          <input
            type="range"
            min="0"
            max="100"
            value={Math.round(settings.volume * 100)}
            onChange={(e) => change({ volume: Number(e.target.value) / 100 })}
          />
        </label>
        <button
          className="button compact secondary"
          onClick={async () => {
            const ok = await unlockAudio();
            setAudioReady(ok);
            if (ok) {
              shortSound(false, settings.volume);
              change({ muted: false });
              setTestStatus('効果音を有効にしました。');
            } else setTestStatus('音を再生できません。');
          }}
        >
          音を許可・試す
        </button>
        <label className="check-label">
          <input
            type="checkbox"
            checked={settings.reduceMotion}
            onChange={(e) => change({ reduceMotion: e.target.checked })}
          />
          動きを減らす
        </label>
        {!host && (
          <>
            <label className="check-label">
              <input
                type="checkbox"
                disabled={typeof navigator.vibrate !== 'function'}
                checked={settings.vibrationEnabled && typeof navigator.vibrate === 'function'}
                onChange={(e) => change({ vibrationEnabled: e.target.checked })}
              />
              ハズレ時に端末振動（任意）
            </label>
            {typeof navigator.vibrate !== 'function' ? (
              <span className="muted">このブラウザは振動非対応です。</span>
            ) : (
              <button
                className="button compact secondary"
                disabled={!settings.vibrationEnabled}
                onClick={() => {
                  try {
                    setTestStatus(
                      navigator.vibrate(100) ? '振動を試しました。' : '振動を再生できません。',
                    );
                  } catch {
                    setTestStatus('振動を再生できません。');
                  }
                }}
              >
                振動を試す
              </button>
            )}
          </>
        )}
        {testStatus && <span role="status">{testStatus}</span>}
        {!audioReady && !settings.muted && (
          <span className="muted">ブラウザによって音の許可操作が必要です。</span>
        )}
      </div>
    </details>
  );
}
