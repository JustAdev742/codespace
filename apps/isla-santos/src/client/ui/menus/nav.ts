import type { RefObject } from 'preact';
import { useEffect } from 'preact/hooks';
import { uiSound } from '../sound';

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [tabindex="0"]';

function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
}

function move(root: HTMLElement, dir: 1 | -1): void {
  const list = focusables(root);
  if (!list.length) return;
  const i = list.indexOf(document.activeElement as HTMLElement);
  const next = list[(i + dir + list.length) % list.length] ?? list[0]!;
  if (next !== document.activeElement) uiSound('ui_move');
  next.focus();
}

function nudgeRange(el: HTMLInputElement, dir: 1 | -1): void {
  const step = Number(el.step) || 1;
  const v = Math.min(Number(el.max), Math.max(Number(el.min), Number(el.value) + dir * step));
  if (String(v) !== el.value) uiSound('ui_move');
  el.value = String(v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * Keyboard and gamepad navigation for a menu: arrows / d-pad / left stick move focus,
 * left/right adjust sliders, Enter / A activate. The first item is focused on mount.
 * Back (Esc / B) is handled globally by the UI system.
 */
export function useMenuNav(root: RefObject<HTMLElement | null>, deps: unknown[] = []): void {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const first = el.querySelector<HTMLElement>('[data-autofocus]') ?? focusables(el)[0];
    first?.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      const isRange = active instanceof HTMLInputElement && active.type === 'range';
      if (e.code === 'ArrowDown') move(el, 1);
      else if (e.code === 'ArrowUp') move(el, -1);
      else if (!isRange && e.code === 'ArrowRight' && active?.closest('.seg, .tabs')) move(el, 1);
      else if (!isRange && e.code === 'ArrowLeft' && active?.closest('.seg, .tabs')) move(el, -1);
      else return;
      e.preventDefault();
    };
    el.addEventListener('keydown', onKey);
    // Every button press in a menu gets the select sound.
    const onClick = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest('button')) uiSound('ui_select');
    };
    el.addEventListener('click', onClick);

    let raf = 0;
    let prev: boolean[] = [];
    let repeatAt = 0;
    const poll = (t: number) => {
      raf = requestAnimationFrame(poll);
      const pad = Array.from(navigator.getGamepads?.() ?? []).find((p): p is Gamepad => !!p && p.connected);
      if (!pad) return;
      const ay = pad.axes[1] ?? 0, ax = pad.axes[0] ?? 0;
      const btn = (i: number) => !!pad.buttons[i]?.pressed;
      const now = [btn(12) || ay < -0.6, btn(13) || ay > 0.6, btn(14) || ax < -0.6, btn(15) || ax > 0.6, btn(0)];
      const edge = (i: number) => now[i] && (!prev[i] || t > repeatAt);
      const active = document.activeElement;
      if (edge(0) || edge(1)) {
        move(el, edge(0) ? -1 : 1);
        repeatAt = t + 220;
      } else if (edge(2) || edge(3)) {
        const dir = edge(2) ? -1 : 1;
        if (active instanceof HTMLInputElement && active.type === 'range') nudgeRange(active, dir);
        else move(el, dir);
        repeatAt = t + 160;
      } else if (now[4] && !prev[4] && active instanceof HTMLElement && el.contains(active)) active.click();
      if (!now.some(Boolean)) repeatAt = 0;
      else if (!prev.some(Boolean)) repeatAt = t + 380;
      prev = now;
    };
    raf = requestAnimationFrame(poll);
    return () => {
      el.removeEventListener('keydown', onKey);
      el.removeEventListener('click', onClick);
      cancelAnimationFrame(raf);
    };
  }, deps);
}
