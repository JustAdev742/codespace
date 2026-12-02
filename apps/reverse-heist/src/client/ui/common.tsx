// Small shared UI pieces: hardware key buttons, LEDs, meters and formatting.

import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { audio, type Sfx } from "../lib/audio";

export type LedColor = "off" | "green" | "amber" | "red" | "blue" | "violet";

export function Led({ color, blink, label }: { color: LedColor; blink?: boolean; label?: string }) {
  return (
    <span
      className={`led ${color === "off" ? "" : color}${blink ? " blink" : ""}`}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}

interface KeyProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "danger" | "ghost";
  size?: "sm" | "lg";
  led?: LedColor;
  pressed?: boolean;
  sfx?: Sfx | null;
  block?: boolean;
}

/** A physical-looking key switch. Plays a click unless sfx is null. */
export function Key({ variant, size, led, pressed, sfx = "key", block, className, onClick, children, ...rest }: KeyProps) {
  const cls = ["key", variant, size, block ? "block" : "", className].filter(Boolean).join(" ");
  return (
    <button
      type="button"
      className={cls}
      aria-pressed={pressed === undefined ? undefined : pressed}
      onClick={(e) => {
        audio.unlock();
        if (sfx) audio.play(sfx);
        onClick?.(e);
      }}
      {...rest}
    >
      {led && <Led color={led} />}
      {children}
    </button>
  );
}

export function Meter({ value, color, label }: { value: number; color?: string; label: string }) {
  const v = Math.max(0, Math.min(1, value));
  return (
    <div className="meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)}>
      <span style={{ width: `${v * 100}%`, background: color }} />
    </div>
  );
}

export function Seg<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: ReactNode; disabled?: boolean; title?: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          disabled={o.disabled}
          title={o.title}
          onClick={() => {
            audio.unlock();
            audio.play("click");
            onChange(o.value);
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function fmtTime(s: number): string {
  const v = Math.max(0, Math.round(s));
  return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, "0")}`;
}

export function fmtSecs(s: number | null): string {
  if (s === null) return "—";
  return s < 60 ? `${s.toFixed(1)} s` : fmtTime(s);
}

export function Dialog({ title, children, onClose, labelledBy }: { title: string; children: ReactNode; onClose?: () => void; labelledBy?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>("button, [href], input, select, [tabindex]:not([tabindex='-1'])");
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && onClose) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      prev?.focus?.();
    };
  }, [onClose]);
  const id = labelledBy ?? "dlg-title";
  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby={id} ref={ref}>
        <h2 id={id}>{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function Stars({ n, of = 5 }: { n: number; of?: number }) {
  return (
    <span className="stars" aria-label={`Difficulty ${n} of ${of}`}>
      {"■".repeat(n)}
      <span style={{ opacity: 0.25 }}>{"■".repeat(of - n)}</span>
    </span>
  );
}

export function useMedia(query: string): boolean {
  const get = () => typeof window !== "undefined" && window.matchMedia(query).matches;
  const [m, setM] = useState<boolean>(get);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setM(mq.matches);
    mq.addEventListener("change", on);
    on();
    return () => mq.removeEventListener("change", on);
  }, [query, setM]);
  return m;
}
