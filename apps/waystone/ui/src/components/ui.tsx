// Small shared pieces: icon buttons, switches, segmented controls, toasts, confirmations.

import { useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, CircleAlert, Copy, Info, Monitor, X } from 'lucide-react';
import { dismissToast, useApp } from '../state/app';
import { useAction, useCopied } from '../lib/hooks';
import { Dialog } from './overlay';

export function IconButton({
  label,
  onClick,
  children,
  small,
  pressed,
  disabled,
  className,
  title,
  ...aria
}: {
  label: string;
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
  small?: boolean;
  pressed?: boolean;
  disabled?: boolean;
  className?: string;
  title?: string;
} & Pick<React.ButtonHTMLAttributes<HTMLButtonElement>, 'aria-expanded' | 'aria-controls' | 'aria-haspopup'>) {
  return (
    <button
      {...aria}
      type="button"
      className={`btn btn--ghost btn--icon${small ? ' btn--sm' : ''}${className ? ` ${className}` : ''}`}
      aria-label={label}
      title={title ?? label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

export function Switch({ checked, onChange, labelledBy, describedBy, disabled, label }: { checked: boolean; onChange: (next: boolean) => void; labelledBy?: string; describedBy?: string; disabled?: boolean; label?: string }) {
  return (
    <button type="button" role="switch" className="switch" aria-checked={checked} aria-labelledby={labelledBy} aria-describedby={describedBy} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} />
  );
}

export interface SegOption<T extends string> {
  value: T;
  label: ReactNode;
  title?: string;
}

/** A radio group shown as one segmented control. Arrow keys move the selection. */
export function Segmented<T extends string>({ value, options, onChange, label, block, disabled }: { value: T; options: SegOption<T>[]; onChange: (value: T) => void; label: string; block?: boolean; disabled?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const at = options.findIndex((option) => option.value === value);
    let next: number;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (at + 1) % options.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (at - 1 + options.length) % options.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = options.length - 1;
    else return;
    event.preventDefault();
    onChange(options[next]!.value);
    ref.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
  };
  return (
    <div ref={ref} className={`seg${block ? ' seg--block' : ''}`} role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          className="seg__option"
          aria-checked={option.value === value}
          tabIndex={option.value === value ? 0 : -1}
          title={option.title}
          disabled={disabled}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="row" role={label ? 'status' : undefined}>
      <span className="spinner" aria-hidden />
      {label && <span>{label}</span>}
    </span>
  );
}

/** A determinate bar when `value` is given (0–1), otherwise an indeterminate one. */
export function Progress({ value, label }: { value?: number | null; label: string }) {
  const known = typeof value === 'number' && Number.isFinite(value);
  const clamped = known ? Math.min(1, Math.max(0, value)) : 0;
  return (
    <div className={`progress${known ? '' : ' progress--indeterminate'}`} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={known ? Math.round(clamped * 100) : undefined}>
      <div className="progress__bar" style={known ? { transform: `scaleX(${clamped})` } : undefined} />
    </div>
  );
}

export function Empty({ title, children, mark, left, action }: { title: string; children?: ReactNode; mark?: ReactNode; left?: boolean; action?: ReactNode }) {
  return (
    <div className={`empty${left ? ' empty--left' : ''}`}>
      {mark && <div className="empty__mark">{mark}</div>}
      <p className="empty__title">{title}</p>
      {children && <div>{children}</div>}
      {action}
    </div>
  );
}

export function ErrorNote({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div className="notice notice--danger" role="alert">
      <CircleAlert className="icon" aria-hidden />
      <div className="grow">{children}</div>
      {onRetry && (
        <button type="button" className="linkbtn" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function UnavailableNote({ what }: { what: string }) {
  return (
    <div className="notice" role="status">
      <Info className="icon" aria-hidden />
      <div>{what} is not available in this build of Waystone. The rest of the interface works as usual.</div>
    </div>
  );
}

/** Where a feature needs the desktop app (the web app cannot open folders or run code): what
 *  it is and why, in place of a control that would fail. */
export function DesktopOnly({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="notice notice--desktop" role="note">
      <Monitor className="icon" aria-hidden />
      <div>
        <strong>{title}</strong>
        {children ? <> {children}</> : null}
      </div>
    </div>
  );
}

export function CopyButton({ text, label = 'Copy', small = true, withText }: { text: string | (() => string); label?: string; small?: boolean; withText?: boolean }) {
  const [copied, copy] = useCopied();
  const onClick = () => void copy(typeof text === 'function' ? text() : text);
  if (withText) {
    return (
      <button type="button" className={`btn btn--ghost${small ? ' btn--sm' : ''}`} onClick={onClick}>
        {copied ? <Check className="icon icon--sm" aria-hidden /> : <Copy className="icon icon--sm" aria-hidden />}
        <span aria-live="polite">{copied ? 'Copied' : label}</span>
      </button>
    );
  }
  return (
    <button type="button" className={`btn btn--ghost btn--icon${small ? ' btn--sm' : ''}`} onClick={onClick} aria-label={copied ? 'Copied' : label} title={copied ? 'Copied' : label}>
      {copied ? <Check className="icon icon--sm" aria-hidden /> : <Copy className="icon icon--sm" aria-hidden />}
    </button>
  );
}

/** Notifications live outside the app root, so they are still read out while a dialog is open. */
export function Toasts() {
  const toasts = useApp((state) => state.toasts);
  return createPortal(
    <div className="toasts" role="region" aria-label="Notifications">
      {toasts.map((toast) => (
        <div key={toast.id} className="toast" role={toast.tone === 'error' ? 'alert' : 'status'}>
          {toast.tone === 'error' ? <CircleAlert className="icon" aria-hidden /> : toast.tone === 'success' ? <Check className="icon" aria-hidden /> : <Info className="icon" aria-hidden />}
          <span className="toast__text">{toast.text}</span>
          <button type="button" className="toast__close" onClick={() => dismissToast(toast.id)} aria-label="Dismiss">
            <X className="icon icon--sm" aria-hidden />
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}

export interface ConfirmProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  /** Runs when confirmed. The dialog closes when it resolves; an error is shown in place. */
  onConfirm: () => Promise<unknown>;
  danger?: boolean;
  /** Require this word to be typed before the action is enabled. */
  typed?: string;
}

export function ConfirmDialog({ open, onClose, title, children, confirmLabel, onConfirm, danger, typed }: ConfirmProps) {
  const [text, setText] = useState('');
  const inputId = useId();
  const action = useAction(onConfirm);
  const close = () => {
    setText('');
    action.clearError();
    onClose();
  };
  const ready = !typed || text.trim().toLowerCase() === typed.toLowerCase();
  const confirm = async () => {
    if (!ready || action.busy) return;
    if (await action.run()) close();
  };
  return (
    <Dialog
      open={open}
      onClose={close}
      title={title}
      role="alertdialog"
      footer={
        <>
          <button type="button" className="btn" onClick={close} data-autofocus={typed ? undefined : true}>
            Cancel
          </button>
          <button type="button" className={`btn ${danger ? 'btn--danger-solid' : 'btn--primary'}`} onClick={() => void confirm()} disabled={!ready || action.busy}>
            {action.busy ? 'Working…' : confirmLabel}
          </button>
        </>
      }
    >
      <div className="stack">
        <div>{children}</div>
        {typed && (
          <div className="field">
            <label className="field__label" htmlFor={inputId}>
              Type <span className="mono">{typed}</span> to confirm
            </label>
            <input
              id={inputId}
              className="input"
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void confirm();
              }}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              data-autofocus
            />
          </div>
        )}
        {action.error && <ErrorNote>{action.error}</ErrorNote>}
      </div>
    </Dialog>
  );
}

/** A label, an explanation and a switch on one row. */
export function ToggleRow({ title, children, checked, onChange, disabled }: { title: string; children?: ReactNode; checked: boolean; onChange: (next: boolean) => void; disabled?: boolean }) {
  const titleId = useId();
  const descId = useId();
  return (
    <div className="setting">
      <div className="setting__text">
        <div className="setting__title" id={titleId}>
          {title}
        </div>
        {children && (
          <div className="setting__desc" id={descId}>
            {children}
          </div>
        )}
      </div>
      <Switch checked={checked} onChange={onChange} labelledBy={titleId} describedBy={children ? descId : undefined} disabled={disabled} />
    </div>
  );
}

export interface TabItem<T extends string> {
  id: T;
  label: ReactNode;
}

/** A tab list. Arrow keys move between tabs; the panel is rendered by the caller with `tabPanelProps`. */
export function Tabs<T extends string>({ tabs, value, onChange, label, idBase }: { tabs: TabItem<T>[]; value: T; onChange: (value: T) => void; label: string; idBase: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const at = tabs.findIndex((tab) => tab.id === value);
    let next: number;
    if (event.key === 'ArrowRight') next = (at + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (at - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();
    onChange(tabs[next]!.id);
    ref.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  };
  return (
    <div ref={ref} className="tabs" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {tabs.map((tab) => (
        <button key={tab.id} type="button" role="tab" className="tab" id={`${idBase}-tab-${tab.id}`} aria-selected={tab.id === value} aria-controls={`${idBase}-panel-${tab.id}`} tabIndex={tab.id === value ? 0 : -1} onClick={() => onChange(tab.id)}>
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function tabPanelProps(idBase: string, id: string) {
  return { role: 'tabpanel' as const, id: `${idBase}-panel-${id}`, 'aria-labelledby': `${idBase}-tab-${id}`, tabIndex: 0 };
}
