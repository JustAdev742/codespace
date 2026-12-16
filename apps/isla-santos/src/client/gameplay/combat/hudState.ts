/**
 * What the combat HUD shows. The combat system writes these signals (only when a value
 * changes); the widget in hud.tsx reads them. The crosshair gap changes every frame while
 * firing, so it bypasses the signals: the widget registers its element and the system writes a
 * CSS variable on it.
 */
import { signal } from '@preact/signals';

export interface WeaponHud {
  name: string;
  /** Rounds in the magazine and in reserve; melee weapons show neither. */
  mag: number;
  magSize: number;
  reserve: number;
  melee: boolean;
  /** 'reloading' greys the count; 'switching' hides it. */
  state: 'ready' | 'reloading' | 'switching';
  /** 0..1 through the current reload or switch. */
  progress: number;
}

export type CrosshairKind = 'none' | 'dot' | 'cross' | 'scope';

export interface HitMark {
  id: number;
  kind: 'hit' | 'head' | 'kill';
}

export interface HurtMark {
  id: number;
  /** Direction of the attacker relative to the view: 0 = ahead, clockwise (rad). */
  angle: number;
}

export class CombatHudState {
  readonly weapon = signal<WeaponHud | null>(null);
  readonly crosshair = signal<CrosshairKind>('none');
  /** The crosshair is on someone who can be shot. */
  readonly hot = signal(false);
  readonly hit = signal<HitMark | null>(null);
  readonly hurt = signal<readonly HurtMark[]>([]);
  /** While the player is down: the line under the title (where they wake up). Null while alive. */
  readonly down = signal<string | null>(null);
  /** Brief red vignette strength 0..1 after taking damage. */
  readonly pain = signal(0);
  /** The crosshair element, for the per-frame gap. */
  crosshairEl: HTMLElement | null = null;
  #gap = -1;
  #nextId = 1;

  /** Crosshair arm offset from the centre, in CSS pixels. */
  setGap(px: number): void {
    const g = Math.round(px * 2) / 2;
    if (g === this.#gap) return;
    this.#gap = g;
    this.crosshairEl?.style.setProperty('--gap', `${g}px`);
  }

  get gap(): number {
    return this.#gap;
  }

  /** Re-apply the gap to a newly mounted element. */
  attach(el: HTMLElement | null): void {
    this.crosshairEl = el;
    if (el && this.#gap >= 0) el.style.setProperty('--gap', `${this.#gap}px`);
  }

  markHit(kind: HitMark['kind']): void {
    this.hit.value = { id: this.#nextId++, kind };
  }

  markHurt(angle: number): void {
    const list = this.hurt.value.slice(-3);
    this.hurt.value = [...list, { id: this.#nextId++, angle }];
  }

  clearHurt(id: number): void {
    this.hurt.value = this.hurt.value.filter((h) => h.id !== id);
  }
}
