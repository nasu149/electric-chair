import type { TurnResult, Role } from '@pulse-grid/shared';
import type { Settings } from '../net/session';
let context: AudioContext | null = null;
export async function unlockAudio(): Promise<boolean> {
  try {
    context ??= new AudioContext();
    if (context.state === 'suspended') await context.resume();
    return context.state === 'running';
  } catch {
    return false;
  }
}
export function shortSound(hit: boolean, volume: number) {
  if (!context || context.state !== 'running' || volume <= 0) return;
  try {
    const o = context.createOscillator(),
      g = context.createGain();
    const now = context.currentTime;
    o.type = hit ? 'triangle' : 'sine';
    o.frequency.setValueAtTime(hit ? 145 : 660, now);
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(Math.min(0.15, volume * 0.15), now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    o.connect(g).connect(context.destination);
    o.start(now);
    o.stop(now + 0.2);
  } catch {
    /* Effects are optional. */
  }
}
export function playFeedback(result: TurnResult, viewer: Role, settings: Settings) {
  if (!settings.muted) shortSound(result.hit, settings.volume);
  if (
    result.hit &&
    viewer === result.collector &&
    settings.vibrationEnabled &&
    typeof navigator.vibrate === 'function'
  ) {
    try {
      navigator.vibrate(100);
    } catch {
      /* Unsupported / denied. */
    }
  }
}
