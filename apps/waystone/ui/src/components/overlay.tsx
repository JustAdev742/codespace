// Dialogs, sheets, menus and popovers. Hand-built so the app carries no UI kit, and built
// to the same contract a good kit gives: focus moves in and is kept in, Escape closes the
// topmost layer, focus returns to where it was, and everything behind a modal is inert.

import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { usePresence, useReducedMotion } from '../lib/hooks';
import { clamp } from '../lib/format';

// ---- layer stack ----

interface Layer {
  el: HTMLElement;
  modal: boolean;
}

const layers: Layer[] = [];

function syncInert(): void {
  let topModal = -1;
  for (let i = layers.length - 1; i >= 0; i--) {
    if (layers[i]!.modal) {
      topModal = i;
      break;
    }
  }
  const root = document.getElementById('root');
  if (root) root.inert = topModal !== -1;
  layers.forEach((layer, i) => {
    layer.el.inert = i < topModal;
  });
}

function isTopLayer(el: HTMLElement | null): boolean {
  return layers.length > 0 && layers[layers.length - 1]!.el === el;
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusables(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null || el === document.activeElement);
}

/**
 * Register an overlay: Escape closes it when it is the topmost layer, Tab stays inside,
 * focus moves in on open and goes back on close.
 */
function useLayer(ref: React.RefObject<HTMLElement | null>, options: { active: boolean; modal: boolean; onClose: () => void; trap: boolean; autoFocus?: boolean }): void {
  const { active, modal, trap } = options;
  const autoFocus = options.autoFocus ?? true;
  const onCloseRef = useRef(options.onClose);
  useEffect(() => {
    onCloseRef.current = options.onClose;
  });

  useEffect(() => {
    const el = ref.current;
    if (!active || !el) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const layer: Layer = { el, modal };
    layers.push(layer);
    syncInert();

    if (autoFocus) {
      const preferred = el.querySelector<HTMLElement>('[data-autofocus]');
      const first = preferred ?? focusables(el)[0];
      const target = first ?? el.querySelector<HTMLElement>('[tabindex="-1"]') ?? el;
      target.focus({ preventScroll: true });
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (!isTopLayer(el)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !trap) return;
      const items = focusables(el);
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const current = document.activeElement;
      if (event.shiftKey && (current === first || !el.contains(current))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (current === last || !el.contains(current))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);

    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      const at = layers.indexOf(layer);
      if (at !== -1) layers.splice(at, 1);
      syncInert();
      // Give focus back, unless it has already moved somewhere sensible.
      if (previous && previous.isConnected && (document.activeElement === document.body || el.contains(document.activeElement))) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [active, modal, trap, autoFocus, ref]);
}

function Portal({ children }: { children: ReactNode }) {
  return createPortal(children, document.body);
}

export function CloseButton({ onClick, label = 'Close' }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" className="btn btn--ghost btn--icon" onClick={onClick} aria-label={label} title={label}>
      <X className="icon" aria-hidden />
    </button>
  );
}

// ---- dialog ----

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  /** `alertdialog` for confirmations of something destructive. */
  role?: 'dialog' | 'alertdialog';
  /** When false, a click outside does not close it (a decision is required). */
  dismissOnScrim?: boolean;
  /** Hide the close button: the dialog can only be left through its own actions. */
  hideClose?: boolean;
  description?: string;
}

export function Dialog({ open, onClose, title, children, footer, wide, role = 'dialog', dismissOnScrim = true, hideClose, description }: DialogProps) {
  const { mounted, closing } = usePresence(open, 140);
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  useLayer(ref, { active: mounted, modal: true, onClose, trap: true });
  if (!mounted) return null;
  return (
    <Portal>
      <div ref={ref} className="layer" data-closing={closing || undefined}>
        <div className="scrim" onClick={dismissOnScrim ? onClose : undefined} />
        <div className={`dialog${wide ? ' dialog--wide' : ''}`} role={role} aria-modal="true" aria-labelledby={titleId} aria-describedby={description ? descId : undefined} tabIndex={-1}>
          <div className="dialog__head">
            <h2 className="dialog__title" id={titleId}>
              {title}
            </h2>
            {!hideClose && <CloseButton onClick={onClose} />}
          </div>
          <div className="dialog__body">
            {description && (
              <p id={descId} className="sr-only">
                {description}
              </p>
            )}
            {children}
          </div>
          {footer && <div className="dialog__foot">{footer}</div>}
        </div>
      </div>
    </Portal>
  );
}

// ---- sheet ----

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  side: 'bottom' | 'right' | 'left';
  children: ReactNode;
  /** Extra controls in the header, before the close button. */
  actions?: ReactNode;
  className?: string;
}

/** Where a flick will come to rest: Apple's exponential-decay projection. */
function project(velocity: number, decelerationRate = 0.994): number {
  return ((velocity / 1000) * decelerationRate) / (1 - decelerationRate);
}

export function Sheet({ open, onClose, title, side, children, actions, className }: SheetProps) {
  const { mounted, closing } = usePresence(open, 180);
  const layerRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const reduced = useReducedMotion();
  useLayer(layerRef, { active: mounted, modal: true, onClose, trap: true });

  // Drag a bottom sheet down by its grip or header to dismiss it. The sheet follows the
  // finger 1:1, resists when pulled up past its resting place, and on release goes where
  // the gesture was heading: the decision uses velocity, not just position.
  const drag = useRef<{ startY: number; lastY: number; lastT: number; velocity: number; pointer: number } | null>(null);
  const settle = useRef<number | null>(null);

  const setOffset = (offset: number) => {
    const el = sheetRef.current;
    if (el) el.style.transform = offset === 0 ? '' : `translateY(${offset}px)`;
  };

  const animateTo = useCallback(
    (from: number, to: number, velocity: number, done?: () => void) => {
      if (settle.current !== null) cancelAnimationFrame(settle.current);
      if (reduced) {
        setOffset(to);
        done?.();
        return;
      }
      // A critically damped spring from the current offset, starting at the finger's speed.
      const omega = 2 * Math.PI * (1 / 0.32);
      const x0 = from - to;
      let start: number | null = null;
      const step = (now: number) => {
        if (start === null) start = now;
        const t = (now - start) / 1000;
        const value = (x0 + (velocity + omega * x0) * t) * Math.exp(-omega * t);
        if (Math.abs(value) < 0.5 && t > 0.05) {
          setOffset(to);
          settle.current = null;
          done?.();
          return;
        }
        setOffset(to + value);
        settle.current = requestAnimationFrame(step);
      };
      settle.current = requestAnimationFrame(step);
    },
    [reduced],
  );

  useEffect(
    () => () => {
      if (settle.current !== null) cancelAnimationFrame(settle.current);
    },
    [],
  );

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (side !== 'bottom' || event.button !== 0) return;
    if ((event.target as HTMLElement).closest('button, a, input, select, textarea')) return;
    if (settle.current !== null) cancelAnimationFrame(settle.current);
    event.currentTarget.setPointerCapture(event.pointerId);
    // Start from where the sheet is on screen now, so grabbing it mid-settle does not jump.
    const el = sheetRef.current;
    const matrix = el ? new DOMMatrixReadOnly(getComputedStyle(el).transform) : null;
    const current = matrix ? matrix.m42 : 0;
    drag.current = { startY: event.clientY - current, lastY: event.clientY, lastT: event.timeStamp, velocity: 0, pointer: event.pointerId };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state || state.pointer !== event.pointerId) return;
    const dt = event.timeStamp - state.lastT;
    if (dt > 0) state.velocity = 0.6 * state.velocity + 0.4 * (((event.clientY - state.lastY) / dt) * 1000);
    state.lastY = event.clientY;
    state.lastT = event.timeStamp;
    const raw = event.clientY - state.startY;
    // Rubber-band above the resting position: the further up, the less it follows.
    const height = sheetRef.current?.offsetHeight ?? 400;
    const offset = raw >= 0 ? raw : -((Math.abs(raw) * height * 0.35) / (height + 0.35 * Math.abs(raw)));
    setOffset(offset);
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state || state.pointer !== event.pointerId) return;
    drag.current = null;
    const el = sheetRef.current;
    if (!el) return;
    const height = el.offsetHeight;
    const offset = new DOMMatrixReadOnly(getComputedStyle(el).transform).m42;
    const resting = offset + project(state.velocity);
    if (resting > height * 0.45 && state.velocity >= 0) {
      animateTo(offset, height, state.velocity, onClose);
    } else {
      animateTo(offset, 0, state.velocity);
    }
  };

  if (!mounted) return null;
  const dragProps = side === 'bottom' ? { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp } : {};
  return (
    <Portal>
      <div ref={layerRef} className="layer" data-closing={closing || undefined}>
        <div className="scrim" onClick={onClose} />
        <div ref={sheetRef} className={`sheet sheet--${side}${className ? ` ${className}` : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
          {side === 'bottom' && <div className="sheet__grip" aria-hidden {...dragProps} />}
          <div className="sheet__head" {...dragProps}>
            <h2 className="sheet__title" id={titleId}>
              {title}
            </h2>
            {actions}
            <CloseButton onClick={onClose} />
          </div>
          <div className="sheet__body">{children}</div>
        </div>
      </div>
    </Portal>
  );
}

// ---- anchored layers: menu and popover ----

interface Placement {
  top: number;
  left: number;
  origin: string;
}

function place(anchor: DOMRect, width: number, height: number, align: 'start' | 'end'): Placement {
  const margin = 8;
  const gap = 6;
  let top = anchor.bottom + gap;
  let originY = 'top';
  if (top + height > window.innerHeight - margin && anchor.top - gap - height >= margin) {
    top = anchor.top - gap - height;
    originY = 'bottom';
  }
  top = clamp(top, margin, Math.max(margin, window.innerHeight - margin - height));
  let left = align === 'end' ? anchor.right - width : anchor.left;
  left = clamp(left, margin, Math.max(margin, window.innerWidth - margin - width));
  return { top, left, origin: `${originY} ${align === 'end' ? 'right' : 'left'}` };
}

function useAnchored(open: boolean, anchorRef: React.RefObject<HTMLElement | null>, layerRef: React.RefObject<HTMLElement | null>, align: 'start' | 'end', onClose: () => void): CSSProperties {
  const [placement, setPlacement] = useState<Placement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useLayoutEffect(() => {
    if (!open) {
      setPlacement(null);
      return;
    }
    const anchor = anchorRef.current;
    const layer = layerRef.current;
    if (!anchor || !layer) return;
    setPlacement(place(anchor.getBoundingClientRect(), layer.offsetWidth, layer.offsetHeight, align));
  }, [open, align, anchorRef, layerRef]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (layerRef.current?.contains(target) || anchorRef.current?.contains(target)) return;
      onCloseRef.current();
    };
    const onResize = () => onCloseRef.current();
    const onScroll = (event: Event) => {
      if (layerRef.current?.contains(event.target as Node)) return;
      onCloseRef.current();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, anchorRef, layerRef]);

  if (!placement) return { top: 0, left: 0, visibility: 'hidden' };
  return { top: placement.top, left: placement.left, ['--origin' as string]: placement.origin };
}

export interface TriggerProps {
  ref: React.RefObject<HTMLButtonElement | null>;
  onClick: () => void;
  'aria-haspopup': 'menu' | 'dialog';
  'aria-expanded': boolean;
  'aria-controls'?: string;
}

const MenuContext = createContext<{ close: () => void } | null>(null);

export interface MenuProps {
  /** Render the button that opens the menu; spread the given props onto it. */
  trigger: (props: TriggerProps) => ReactNode;
  children: ReactNode;
  align?: 'start' | 'end';
  label: string;
}

export function Menu({ trigger, children, align = 'start', label }: MenuProps) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const close = useCallback(() => setOpen(false), []);
  const style = useAnchored(open, anchorRef, menuRef, align, close);
  useLayer(menuRef, { active: open, modal: false, onClose: close, trap: false });

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const menu = menuRef.current;
    if (!menu) return;
    const items = Array.from(menu.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])'));
    const at = items.indexOf(document.activeElement as HTMLElement);
    let next: number;
    if (event.key === 'ArrowDown') next = at === -1 ? 0 : (at + 1) % items.length;
    else if (event.key === 'ArrowUp') next = at === -1 ? items.length - 1 : (at - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else if (event.key === 'Tab') {
      close();
      return;
    } else return;
    event.preventDefault();
    items[next]?.focus();
  };

  return (
    <>
      {trigger({ ref: anchorRef, onClick: () => setOpen((value) => !value), 'aria-haspopup': 'menu', 'aria-expanded': open, 'aria-controls': open ? id : undefined })}
      {open && (
        <Portal>
          <div ref={menuRef} id={id} className="menu" role="menu" aria-label={label} style={style} onKeyDown={onKeyDown}>
            <MenuContext.Provider value={{ close }}>{children}</MenuContext.Provider>
          </div>
        </Portal>
      )}
    </>
  );
}

export interface MenuItemProps {
  onSelect: () => void;
  children: ReactNode;
  icon?: ReactNode;
  hint?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  /** Set for an item that is one of a set of choices; shows which is current. */
  checked?: boolean;
}

export function MenuItem({ onSelect, children, icon, hint, danger, disabled, checked }: MenuItemProps) {
  const menu = useContext(MenuContext);
  return (
    <button
      type="button"
      className={`menu__item${danger ? ' menu__item--danger' : ''}`}
      role={checked === undefined ? 'menuitem' : 'menuitemradio'}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => {
        menu?.close();
        onSelect();
      }}
    >
      {icon}
      <span className="grow">{children}</span>
      {hint !== undefined && <span className="menu__hint">{hint}</span>}
    </button>
  );
}

export function MenuSeparator() {
  return <div className="menu__sep" role="separator" />;
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <div className="menu__label" role="presentation">
      {children}
    </div>
  );
}

export interface PopoverProps {
  trigger: (props: TriggerProps) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: 'start' | 'end';
  label: string;
  className?: string;
}

export function Popover({ trigger, children, align = 'end', label, className }: PopoverProps) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLButtonElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const close = useCallback(() => setOpen(false), []);
  const style = useAnchored(open, anchorRef, layerRef, align, close);
  useLayer(layerRef, { active: open, modal: false, onClose: close, trap: true });
  return (
    <>
      {trigger({ ref: anchorRef, onClick: () => setOpen((value) => !value), 'aria-haspopup': 'dialog', 'aria-expanded': open, 'aria-controls': open ? id : undefined })}
      {open && (
        <Portal>
          <div ref={layerRef} id={id} className={`popover${className ? ` ${className}` : ''}`} role="dialog" aria-label={label} style={style} tabIndex={-1}>
            {children(close)}
          </div>
        </Portal>
      )}
    </>
  );
}
