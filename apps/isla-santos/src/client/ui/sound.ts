import type { SoundId } from '../core/contracts';

let player: ((id: SoundId) => void) | null = null;

/** Set by registerUi once the audio system exists; UI code calls uiSound() without knowing about audio. */
export function setUiSoundPlayer(fn: ((id: SoundId) => void) | null): void {
  player = fn;
}

export function uiSound(id: SoundId): void {
  player?.(id);
}
