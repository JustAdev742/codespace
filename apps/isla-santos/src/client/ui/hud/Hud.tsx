import { useEffect, useRef } from 'preact/hooks';
import type { UiEnv } from '../env';
import { formatMoney, speedInUnits } from '../store';
import { rich } from '../text';
import { MINIMAP_CSS_SIZE, type MinimapRenderer } from './minimap';

/** Arc path: angles in degrees, 0 = up, clockwise; draws from a0 to a1 (a1 > a0). */
export function arcPath(cx: number, cy: number, r: number, a0: number, a1: number): string {
  if (a1 - a0 < 0.01) return '';
  const p = (a: number) => {
    const rad = (a * Math.PI) / 180;
    return `${(cx + r * Math.sin(rad)).toFixed(2)} ${(cy - r * Math.cos(rad)).toFixed(2)}`;
  };
  return `M ${p(a0)} A ${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${p(a1)}`;
}

const RING_SPAN = 168;

function Vitals({ env }: { env: UiEnv }) {
  const { health, armor } = env.ui.vitals.value;
  const h = Math.max(0, Math.min(1, health));
  const a = Math.max(0, Math.min(1, armor));
  const low = h < 0.25;
  return (
    <svg class="rings" viewBox="0 0 216 216" aria-hidden="true">
      <path d={arcPath(108, 108, 101, 186, 186 + RING_SPAN)} class="track" />
      <path d={arcPath(108, 108, 101, 6, 6 + RING_SPAN)} class="track" />
      <path d={arcPath(108, 108, 101, 186, 186 + RING_SPAN * h)} class={low ? 'health low' : 'health'} />
      <path d={arcPath(108, 108, 101, 174 - RING_SPAN * a, 174)} class="armor" />
    </svg>
  );
}

function Minimap({ env, renderer }: { env: UiEnv; renderer: MinimapRenderer }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const north = useRef<HTMLDivElement>(null);
  useEffect(() => {
    renderer.attach(canvas.current, north.current);
    return () => renderer.attach(null, null);
  }, [renderer]);
  return (
    <div class="hud-minimap">
      <canvas width={MINIMAP_CSS_SIZE} height={MINIMAP_CSS_SIZE} ref={canvas} />
      <Vitals env={env} />
      <div class="north" ref={north}>
        N
      </div>
    </div>
  );
}

function Location({ env }: { env: UiEnv }) {
  const loc = env.ui.location.value;
  return (
    <div class={loc.district ? 'hud-location' : 'hud-location hidden'}>
      <div class="district">{loc.district}</div>
      {loc.street && <div class="street">{loc.street}</div>}
    </div>
  );
}

function Badge({ on }: { on: boolean }) {
  return (
    <svg class={on ? 'badge on' : 'badge'} viewBox="0 0 24 26" aria-hidden="true">
      <path d="M12 1.5 21.5 5.2V12c0 5.9-4.2 10.2-9.5 12.6C6.7 22.2 2.5 17.9 2.5 12V5.2Z" fill={on ? '#ff9f43' : 'none'} stroke="#f4f1ea" stroke-width="1.6" />
      <path d="m12 7.4 1.5 3.1 3.4.4-2.5 2.3.7 3.4-3.1-1.7-3.1 1.7.7-3.4-2.5-2.3 3.4-.4Z" fill={on ? '#0b0f14' : '#f4f1ea'} opacity={on ? 0.85 : 0.5} />
    </svg>
  );
}

function TopRight({ env }: { env: UiEnv }) {
  const clock = env.ui.clock.value;
  const wallet = env.ui.wallet.value;
  const wanted = env.ui.wanted.value;
  const timer = env.ui.timer.value;
  return (
    <div class="hud-topright">
      {clock && (
        <div class="hud-clock">
          <span>{clock.time}</span>
          {clock.weather && <span class="wx">{clock.weather}</span>}
        </div>
      )}
      {wanted.level > 0 && (
        <div class={wanted.searching ? 'hud-wanted searching' : 'hud-wanted'} role="status" aria-label={`Wanted level ${wanted.level} of 5`}>
          {[1, 2, 3, 4, 5].map((i) => (
            <Badge key={i} on={i <= wanted.level} />
          ))}
        </div>
      )}
      {wallet && <div class="hud-cash">{formatMoney(wallet.cash)}</div>}
      {wallet && <div class="hud-bank">BANK {formatMoney(wallet.bank)}</div>}
      {timer && (
        <div class={timer.seconds <= (timer.warnBelowS ?? 30) ? 'hud-timer warn' : 'hud-timer'} role="timer" aria-label={`${timer.label}: ${clockText(timer.seconds)} left`}>
          <span class="label">{timer.label}</span>
          <span class="time">{clockText(timer.seconds)}</span>
        </div>
      )}
    </div>
  );
}

/** 125 → "2:05". */
function clockText(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const SPEEDO = { cx: 105, cy: 146, r: 92, a0: -72, a1: 72 };

function Speedo({ env }: { env: UiEnv }) {
  const v = env.ui.vehicle.value;
  const units = env.settings.values.units;
  const span = SPEEDO.a1 - SPEEDO.a0;
  const rpm = v ? Math.max(0, Math.min(1, v.rpm)) : 0;
  const red = SPEEDO.a0 + span * 0.86;
  return (
    <>
      <div class="hud-vehicle-name" style={{ opacity: v ? 1 : 0 }}>
        {v?.name}
      </div>
      <div class={v ? 'hud-speedo' : 'hud-speedo hidden'} aria-hidden={!v}>
        <svg viewBox="0 0 210 150">
          <path d={arcPath(SPEEDO.cx, SPEEDO.cy, SPEEDO.r, SPEEDO.a0, red)} class="track" />
          <path d={arcPath(SPEEDO.cx, SPEEDO.cy, SPEEDO.r, red, SPEEDO.a1)} class="track red" />
          <path d={arcPath(SPEEDO.cx, SPEEDO.cy, SPEEDO.r, SPEEDO.a0, SPEEDO.a0 + span * rpm)} class={rpm > 0.86 ? 'rpm hot' : 'rpm'} />
        </svg>
        {v?.gear && <div class="gear">{v.gear}</div>}
        <div class="value">{v ? speedInUnits(v.speed, units) : 0}</div>
        <div class="unit">{units === 'metric' ? 'KM/H' : 'MPH'}</div>
        {/* The rev counter as a bar: the compact readout on a touch screen has no dial. */}
        <i class={rpm > 0.86 ? 'rpm-bar hot' : 'rpm-bar'}>
          <b style={{ transform: `scaleX(${rpm.toFixed(3)})` }} />
        </i>
      </div>
    </>
  );
}

function Messages({ env }: { env: UiEnv }) {
  const toasts = env.ui.toasts.value;
  const objective = env.ui.objective.value;
  const subtitle = env.ui.subtitle.value;
  const banner = env.ui.banner.value;
  const touch = env.ui.touch.value ? env.ui.playerMode.value : null;
  // On a touch screen the objective heads the column of messages at the top: the bottom of the
  // screen is under the player's thumbs and the middle is where the action is.
  const objectiveLine = objective && (
    <div key="objective" class="hud-objective">
      {rich(objective, env.input, touch)}
    </div>
  );
  return (
    <>
      <div class="hud-toasts" role="log" aria-live="polite">
        {touch && objectiveLine}
        {toasts.map((t) => (
          <div key={t.id} class={`toast ${t.kind}${t.leaving ? ' leaving' : ''}`}>
            {rich(t.text, env.input, touch)}
          </div>
        ))}
      </div>
      {!touch && objectiveLine}
      {subtitle && (
        <div class="hud-subtitle">
          <b>{subtitle.title}</b>
          {subtitle.text}
        </div>
      )}
      {banner && (
        <div class="hud-banner" key={banner.until}>
          <div class="title">{banner.title}</div>
          {banner.text && <div class="sub">{banner.text}</div>}
        </div>
      )}
    </>
  );
}

export function Hud({ env, minimap }: { env: UiEnv; minimap: MinimapRenderer }) {
  const visible = env.ui.hudShown;
  return (
    <div class="hud" style={{ display: visible ? undefined : 'none' }}>
      <Minimap env={env} renderer={minimap} />
      <Location env={env} />
      <TopRight env={env} />
      <Speedo env={env} />
      <Messages env={env} />
      {env.ui.reticle.value && <div class="hud-reticle" />}
    </div>
  );
}
