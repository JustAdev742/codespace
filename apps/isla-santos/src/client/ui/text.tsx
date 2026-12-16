import type { ComponentChildren } from 'preact';
import type { Action, Input } from '../core/input';
import { touchIconFor } from './touch/buttons';
import type { TouchMode } from './touch/controller';
import { Icon } from './touch/icons';

/** Short labels for KeyboardEvent.code values and the input layer's mouse/wheel codes. */
export function keyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  const named: Record<string, string> = {
    Mouse0: 'LMB', Mouse1: 'MMB', Mouse2: 'RMB', Mouse3: 'M4', Mouse4: 'M5', WheelUp: 'Wheel ↑', WheelDown: 'Wheel ↓',
    ShiftLeft: 'Shift', ShiftRight: 'R-Shift', ControlLeft: 'Ctrl', ControlRight: 'R-Ctrl', AltLeft: 'Alt', AltRight: 'R-Alt',
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc', Space: 'Space', Enter: 'Enter',
    Backspace: 'Backspace', Tab: 'Tab', CapsLock: 'Caps', Period: '.', Comma: ',', Slash: '/', Semicolon: ';', Quote: "'",
    BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=', Backquote: '`', Backslash: '\\',
  };
  return named[code] ?? code;
}

/** Standard-mapping gamepad button names (Xbox-style labels, the most common layout). */
export const PAD_LABELS = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'LS', 'RS', 'D-Pad ↑', 'D-Pad ↓', 'D-Pad ←', 'D-Pad →'];

/** The label of the first binding for an action on the device the player last used. */
export function bindingLabel(input: Input | null, action: Action): string {
  if (!input) return action;
  if (input.lastDevice === 'gamepad') {
    const b = input.pad[action]?.[0];
    if (b !== undefined) return PAD_LABELS[b] ?? `B${b}`;
  }
  const k = input.keys[action]?.[0];
  return k ? keyLabel(k) : '—';
}

/**
 * Minimal rich text for HUD strings written by gameplay code:
 *   [[action]] → a key chip with the player's current binding (keyboard or pad), or the icon
 *                of the on-screen button when `touch` says the game is played by touch,
 *   *text*     → highlighted (objective targets, place names).
 */
export function rich(text: string, input: Input | null, touch: TouchMode | null = null): ComponentChildren {
  const out: ComponentChildren[] = [];
  const re = /\[\[([a-zA-Z]+)\]\]|\*([^*]+)\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) {
      const icon = touch ? touchIconFor(m[1] as Action, touch) : null;
      out.push(icon ? <span class="key icon" key={i++}><Icon name={icon} /></span> : <span class="key" key={i++}>{bindingLabel(input, m[1] as Action)}</span>);
    }
    else out.push(<em key={i++}>{m[2]}</em>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
