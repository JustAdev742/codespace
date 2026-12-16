/**
 * Combat HUD: crosshair with a spread-driven gap, hit marker, weapon and ammunition panel,
 * damage direction marks, pain vignette, scope mask and the down screen. Reads CombatHudState;
 * registered as one HUD widget by the combat system.
 */
import { useEffect, useRef } from 'preact/hooks';
import { arcPath } from '../../ui/hud/Hud';
import type { CombatHudState } from './hudState';
import './hud.css';

function Crosshair({ s }: { s: CombatHudState }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    s.attach(ref.current);
    return () => s.attach(null);
  }, [s]);
  const kind = s.crosshair.value;
  const hit = s.hit.value;
  return (
    <>
      {kind === 'scope' && (
        <div class="cb-scope">
          <i class="h" />
          <i class="v" />
        </div>
      )}
      <div class={s.hot.value ? `cb-cross ${kind} hot` : `cb-cross ${kind}`} ref={ref}>
        <i class="n" />
        <i class="e" />
        <i class="s" />
        <i class="w" />
        <i class="dot" />
      </div>
      {hit && (
        <div key={hit.id} class={`cb-hit ${hit.kind}`}>
          <i />
          <i />
          <i />
          <i />
        </div>
      )}
    </>
  );
}

function WeaponPanel({ s }: { s: CombatHudState }) {
  const w = s.weapon.value;
  if (!w) return null;
  const low = !w.melee && w.mag <= Math.floor(w.magSize * 0.25);
  const reloading = w.state === 'reloading';
  const fill = reloading ? w.progress : w.magSize > 0 ? w.mag / w.magSize : 0;
  return (
    <div class={`cb-weapon ${w.state}`}>
      <div class="name">{w.name}</div>
      {!w.melee && (
        <>
          <div class="ammo">
            <span class={low ? 'mag low' : 'mag'}>{w.mag}</span>
            <span class="reserve">{Number.isFinite(w.reserve) ? w.reserve : '∞'}</span>
          </div>
          <div class={reloading ? 'bar reloading' : low ? 'bar low' : 'bar'}>
            <i style={{ transform: `scaleX(${Math.max(0, Math.min(1, fill)).toFixed(3)})` }} />
          </div>
          <div class="state">{reloading ? 'Reloading' : w.mag === 0 && w.reserve === 0 ? 'No ammunition' : w.mag === 0 ? 'Reload' : ''}</div>
        </>
      )}
    </div>
  );
}

const HURT_ARC = arcPath(0, 0, 132, -22, 22);

function Hurt({ s }: { s: CombatHudState }) {
  const marks = s.hurt.value;
  const pain = s.pain.value;
  return (
    <>
      <div class="cb-pain" style={{ opacity: pain * 0.85 }} />
      {marks.map((m) => (
        <svg key={m.id} class="cb-hurt" viewBox="-160 -160 320 320" style={{ transform: `rotate(${m.angle}rad)` }} onAnimationEnd={() => s.clearHurt(m.id)}>
          <path d={HURT_ARC} />
        </svg>
      ))}
    </>
  );
}

function Down({ s }: { s: CombatHudState }) {
  const sub = s.down.value;
  if (sub === null) return null;
  return (
    <div class="cb-down" role="alert">
      <div class="title">Lights out</div>
      {sub && <div class="sub">{sub}</div>}
    </div>
  );
}

export function CombatHud({ s }: { s: CombatHudState }) {
  return (
    <div class="cb-root" aria-hidden="true">
      <Hurt s={s} />
      <Crosshair s={s} />
      <WeaponPanel s={s} />
      <Down s={s} />
    </div>
  );
}
