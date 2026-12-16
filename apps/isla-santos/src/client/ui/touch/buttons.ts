import type { Action } from '../../core/input';
import type { TouchMode } from './controller';
import type { TouchIcon } from './icons';

/**
 * The on-screen buttons, as data: which action each holds, its icon and where it sits
 * (the position class is in touch.css). Prompts use the same table to show a button's icon.
 */

export interface TouchButton {
  action: Action;
  /** hold: down while a finger is on it. toggle: one tap on, the next off. */
  kind: 'hold' | 'toggle';
  icon: TouchIcon;
  label: string;
  /** Position class (touch.css). */
  cls: string;
  /** A finger dragged from this button also turns the camera. */
  look?: boolean;
}

export const ON_FOOT: TouchButton[] = [
  { action: 'fire', kind: 'hold', icon: 'fire', label: 'Attack or fire', cls: 'tc-main', look: true },
  { action: 'aim', kind: 'toggle', icon: 'aim', label: 'Aim', cls: 'tc-aim', look: true },
  { action: 'jump', kind: 'hold', icon: 'jump', label: 'Jump or climb', cls: 'tc-jump' },
  { action: 'crouch', kind: 'hold', icon: 'crouch', label: 'Crouch', cls: 'tc-crouch' },
  { action: 'reload', kind: 'hold', icon: 'reload', label: 'Reload', cls: 'tc-reload' },
  { action: 'enterVehicle', kind: 'hold', icon: 'car', label: 'Get into a vehicle', cls: 'tc-door' },
];

export const DRIVING: TouchButton[] = [
  { action: 'throttle', kind: 'hold', icon: 'gas', label: 'Accelerate', cls: 'tc-main' },
  { action: 'brake', kind: 'hold', icon: 'brake', label: 'Brake or reverse', cls: 'tc-brake' },
  { action: 'handbrake', kind: 'hold', icon: 'handbrake', label: 'Handbrake', cls: 'tc-handbrake' },
  { action: 'horn', kind: 'hold', icon: 'horn', label: 'Horn', cls: 'tc-reload' },
  { action: 'lookBehind', kind: 'hold', icon: 'behind', label: 'Look behind', cls: 'tc-crouch' },
  { action: 'headlights', kind: 'hold', icon: 'lights', label: 'Headlights', cls: 'tc-lights' },
  { action: 'enterVehicle', kind: 'hold', icon: 'exit', label: 'Get out', cls: 'tc-door' },
];

/** The icon of the on-screen button for an action, for prompts ("[[enterVehicle]]") on a touch screen. */
export function touchIconFor(action: Action, mode: TouchMode): TouchIcon | null {
  const list = mode === 'vehicle' ? DRIVING : ON_FOOT;
  const b = list.find((x) => x.action === action) ?? ON_FOOT.find((x) => x.action === action) ?? DRIVING.find((x) => x.action === action);
  if (b) return b.icon;
  if (action === 'pause') return 'pause';
  if (action === 'map') return 'map';
  if (action === 'nextWeapon' || action === 'prevWeapon' || action === 'holster') return 'weapon';
  if (action === 'siren') return 'siren';
  return null;
}
