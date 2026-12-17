import { useEffect, useRef, useState } from 'preact/hooks';
import { WorldQueryToken } from '../../core/contracts';
import { localPoint } from '../../core/device';
import type { UiEnv } from '../env';
import { BackButton } from '../menus/BackButton';
import { uiSound } from '../sound';
import { Icon } from '../touch/icons';
import { BLIP_COLORS, drawMap, screenToWorld, type MapView } from './mapModel';

/** Where the canonical reference image is served from in development (see docs/WORLD_SPEC.md). */
export const REFERENCE_URL = '/data/world/reference/IMG_0768.webp';

interface Placement {
  x: number;
  z: number;
  /** World metres per image pixel. */
  mpp: number;
  rotationDeg: number;
}

interface RefState {
  status: 'idle' | 'loading' | 'missing' | 'loaded';
  image: HTMLImageElement | null;
  show: boolean;
  edit: boolean;
  opacity: number;
  place: Placement | null;
}

const LEGEND_ROADS: Array<[string, string]> = [
  ['Interstate', '#f2a33a'],
  ['Highway', '#e9c46a'],
  ['Mountain road', '#d9b56a'],
  ['Avenue', '#d4d9df'],
  ['Railway', '#c9ced4'],
];

export function MapScreen({ env }: { env: UiEnv }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const b = env.spec.bounds;
  const view = useRef<MapView>({ cx: env.focus.x, cz: env.focus.z, mpp: 6, rotation: 0, width: 1, height: 1 });
  const dirty = useRef(true);
  const [hover, setHover] = useState<{ x: number; z: number; name: string; h: number | null } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [ref, setRef] = useState<RefState>(() => ({
    status: 'idle',
    image: null,
    show: false,
    edit: false,
    opacity: 0.55,
    place: env.spec.reference.imageToWorld
      ? { x: env.spec.reference.imageToWorld.originX, z: env.spec.reference.imageToWorld.originZ, mpp: env.spec.reference.imageToWorld.metresPerPixel, rotationDeg: env.spec.reference.imageToWorld.rotationDeg }
      : null,
  }));
  const refState = useRef(ref);
  refState.current = ref;
  dirty.current = true;

  const fitMpp = () => {
    const v = view.current;
    return Math.max((b.maxX - b.minX) / v.width, (b.maxZ - b.minZ) / v.height) * 1.08;
  };
  const clampView = () => {
    const v = view.current;
    v.mpp = Math.max(0.6, Math.min(fitMpp() * 1.25, v.mpp));
    v.cx = Math.max(b.minX, Math.min(b.maxX, v.cx));
    v.cz = Math.max(b.minZ, Math.min(b.maxZ, v.cz));
  };
  const zoomAt = (sx: number, sy: number, factor: number) => {
    const v = view.current;
    const [wx, wz] = screenToWorld(v, sx, sy);
    v.mpp *= factor;
    clampView();
    // keep the point under the cursor fixed
    const [wx2, wz2] = screenToWorld(v, sx, sy);
    v.cx += wx - wx2;
    v.cz += wz - wz2;
    clampView();
    dirty.current = true;
  };

  const loadReference = () => {
    if (refState.current.status === 'loading' || refState.current.status === 'loaded') {
      setRef((r) => ({ ...r, show: !r.show, edit: r.show ? false : r.edit }));
      return;
    }
    setRef((r) => ({ ...r, status: 'loading', show: true }));
    const img = new Image();
    img.onload = () => {
      setRef((r) => {
        // Default placement: fit the image into the world bounds, centred.
        const mpp = Math.max((b.maxX - b.minX) / img.naturalWidth, (b.maxZ - b.minZ) / img.naturalHeight);
        const place = r.place ?? { x: (b.minX + b.maxX) / 2 - (img.naturalWidth * mpp) / 2, z: (b.minZ + b.maxZ) / 2 - (img.naturalHeight * mpp) / 2, mpp, rotationDeg: 0 };
        return { ...r, status: 'loaded', image: img, place };
      });
    };
    img.onerror = () => setRef((r) => ({ ...r, status: 'missing' }));
    img.src = REFERENCE_URL;
  };

  // Draw loop + keyboard/gamepad panning while the map is open.
  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d')!;
    const held = new Set<string>();
    let raf = 0;
    let last = performance.now();
    let padA = false;
    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      // Layout size, not getBoundingClientRect(): that swaps the sides while the stage is turned.
      const w = canvas.clientWidth, h = canvas.clientHeight;
      view.current.width = Math.max(1, w);
      view.current.height = Math.max(1, h);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      clampView();
      dirty.current = true;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const onKeyDown = (e: KeyboardEvent) => {
      held.add(e.code);
      const r = refState.current;
      if (e.code === 'KeyO') loadReference();
      else if (e.code === 'KeyC' && r.status === 'loaded' && r.show) setRef((s) => ({ ...s, edit: !s.edit }));
      else if (r.edit && r.place) {
        const step = e.shiftKey ? 0.001 : 0.01;
        const p = { ...r.place };
        if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
          // Scale about the image centre so it does not drift while sizing.
          const img = r.image!;
          const cx = p.x + (img.naturalWidth * p.mpp) / 2, cz = p.z + (img.naturalHeight * p.mpp) / 2;
          p.mpp *= e.code === 'BracketRight' ? 1 + step : 1 - step;
          p.x = cx - (img.naturalWidth * p.mpp) / 2;
          p.z = cz - (img.naturalHeight * p.mpp) / 2;
        } else if (e.code === 'Comma' || e.code === 'Period') p.rotationDeg += (e.code === 'Period' ? 1 : -1) * (e.shiftKey ? 0.05 : 0.5);
        else return;
        setRef((s) => ({ ...s, place: p }));
      }
      if (e.code === 'Equal' || e.code === 'NumpadAdd' || e.code === 'PageUp') zoomAt(view.current.width / 2, view.current.height / 2, 0.8);
      if (e.code === 'Minus' || e.code === 'NumpadSubtract' || e.code === 'PageDown') zoomAt(view.current.width / 2, view.current.height / 2, 1.25);
      if (e.code === 'Space' || e.code === 'Enter') {
        const v = view.current;
        toggleWaypoint(v.cx, v.cz);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => held.delete(e.code);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.1, (t - last) / 1000);
      last = t;
      const v = view.current;
      let px = 0, pz = 0, zoom = 0;
      if (held.has('KeyW') || held.has('ArrowUp')) pz -= 1;
      if (held.has('KeyS') || held.has('ArrowDown')) pz += 1;
      if (held.has('KeyA') || held.has('ArrowLeft')) px -= 1;
      if (held.has('KeyD') || held.has('ArrowRight')) px += 1;
      const pad = Array.from(navigator.getGamepads?.() ?? []).find((p): p is Gamepad => !!p && p.connected);
      if (pad) {
        const dz = (a: number) => (Math.abs(a) < 0.15 ? 0 : a);
        px += dz(pad.axes[0] ?? 0);
        pz += dz(pad.axes[1] ?? 0);
        zoom += (pad.buttons[6]?.value ?? 0) - (pad.buttons[7]?.value ?? 0);
        const a = !!pad.buttons[0]?.pressed;
        if (a && !padA) toggleWaypoint(v.cx, v.cz);
        padA = a;
      }
      if (px || pz) {
        v.cx += px * 600 * v.mpp * dt;
        v.cz += pz * 600 * v.mpp * dt;
        clampView();
        dirty.current = true;
      }
      if (zoom) zoomAt(v.width / 2, v.height / 2, Math.exp(zoom * dt * 1.6));
      if (!dirty.current) return;
      dirty.current = false;
      const r = refState.current;
      const dpr = canvas.width / v.width;
      drawMap(ctx, env.model, v, dpr, {
        labels: true,
        blips: env.ui.blips.values(),
        player: { x: env.focus.x, z: env.focus.z, heading: env.focus.heading },
        waypoint: env.ui.waypoint,
        route: env.ui.route,
        reference:
          r.show && r.status === 'loaded' && r.image && r.place
            ? { image: r.image, x: r.place.x, z: r.place.z, width: r.image.naturalWidth * r.place.mpp, height: r.image.naturalHeight * r.place.mpp, rotation: (r.place.rotationDeg * Math.PI) / 180, opacity: r.opacity }
            : null,
      });
      // Centre crosshair for keyboard / gamepad waypoint placement.
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.strokeStyle = 'rgba(244, 241, 234, 0.6)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(v.width / 2 - 9, v.height / 2);
      ctx.lineTo(v.width / 2 + 9, v.height / 2);
      ctx.moveTo(v.width / 2, v.height / 2 - 9);
      ctx.lineTo(v.width / 2, v.height / 2 + 9);
      ctx.stroke();
    };
    raf = requestAnimationFrame(loop);
    const unsub = env.ui.markersVersion.subscribe(() => (dirty.current = true));
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      unsub();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  const toggleWaypoint = (x: number, z: number) => {
    const w = env.ui.waypoint;
    const v = view.current;
    if (w && Math.hypot(w.x - x, w.z - z) < 14 * v.mpp) {
      uiSound('ui_back');
      env.hud.clearWaypoint();
    } else {
      uiSound('checkpoint');
      env.hud.setWaypoint(x, z);
    }
  };

  // Pointers: one drags to pan (or moves the reference image while calibrating) and, lifted
  // without moving, sets a waypoint; two pinch to zoom about the point between them. Positions
  // are the canvas's own (localPoint), so all of it also works while the stage is turned.
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ moved: boolean; tap: boolean; x0: number; y0: number } | null>(null);
  const span = (): { d: number; mx: number; my: number } => {
    const [a, b] = [...fingers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
    return { d: Math.hypot(b.x - a.x, b.y - a.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  };
  const describe = (sx: number, sy: number) => {
    const [wx, wz] = screenToWorld(view.current, sx, sy);
    const world = env.ctx.tryGet(WorldQueryToken);
    setHover({ x: wx, z: wz, name: world?.locationName(wx, wz) ?? env.geo.locationName(wx, wz), h: world && env.geo.isLand(wx, wz) ? world.groundHeight(wx, wz) : null });
  };
  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button === 2) {
      if (env.ui.waypoint) uiSound('ui_back');
      env.hud.clearWaypoint();
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const p = localPoint(canvasRef.current!, e.clientX, e.clientY);
    fingers.current.set(e.pointerId, { x: p.x, y: p.y });
    if (fingers.current.size === 1) gesture.current = { moved: false, tap: true, x0: p.x, y0: p.y };
    else if (gesture.current) gesture.current.tap = false; // a second finger: a pinch, never a waypoint
  };
  const onPointerMove = (e: PointerEvent) => {
    const p = localPoint(canvasRef.current!, e.clientX, e.clientY);
    const f = fingers.current.get(e.pointerId);
    const g = gesture.current;
    const v = view.current;
    if (f && g && fingers.current.size >= 2) {
      const before = span();
      f.x = p.x;
      f.y = p.y;
      const after = span();
      if (before.d > 12 && after.d > 12) zoomAt(after.mx, after.my, before.d / after.d);
      v.cx -= (after.mx - before.mx) * v.mpp;
      v.cz -= (after.my - before.my) * v.mpp;
      clampView();
      g.moved = true;
      dirty.current = true;
    } else if (f && g) {
      // A finger wobbles more than a mouse before it means to drag.
      if (!g.moved && Math.hypot(p.x - g.x0, p.y - g.y0) > (e.pointerType === 'mouse' ? 4 : 9)) {
        g.moved = true;
        setDragging(true);
      }
      if (g.moved) {
        const dx = p.x - f.x, dy = p.y - f.y;
        const r = refState.current;
        if (r.edit && r.place) setRef((s) => ({ ...s, place: { ...s.place!, x: s.place!.x + dx * v.mpp, z: s.place!.z + dy * v.mpp } }));
        else {
          v.cx -= dx * v.mpp;
          v.cz -= dy * v.mpp;
          clampView();
        }
        f.x = p.x;
        f.y = p.y;
        dirty.current = true;
      }
    }
    // The readout follows a mouse; under a finger it names the place last tapped.
    if (e.pointerType === 'mouse') describe(p.x, p.y);
  };
  const onPointerUp = (e: PointerEvent) => {
    if (!fingers.current.delete(e.pointerId)) return;
    const g = gesture.current;
    if (!g) return;
    if (fingers.current.size > 0) return; // the other finger of a pinch carries on as a drag
    gesture.current = null;
    setDragging(false);
    if (!g.moved && g.tap && e.type !== 'pointercancel') {
      const p = localPoint(canvasRef.current!, e.clientX, e.clientY);
      const [wx, wz] = screenToWorld(view.current, p.x, p.y);
      toggleWaypoint(wx, wz);
      describe(p.x, p.y);
    }
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const p = localPoint(canvasRef.current!, e.clientX, e.clientY);
    zoomAt(p.x, p.y, Math.exp(e.deltaY * 0.0015));
  };
  const zoomStep = (factor: number) => zoomAt(view.current.width / 2, view.current.height / 2, factor);
  const centreOnPlayer = () => {
    view.current.cx = env.focus.x;
    view.current.cz = env.focus.z;
    clampView();
    dirty.current = true;
  };
  const touch = env.ui.touch.value;
  // Redraw the tools when the waypoint comes or goes (the waypoint itself is not a signal).
  void env.ui.markersVersion.value;

  const calibJson = ref.place
    ? JSON.stringify({ originX: Math.round(ref.place.x), originZ: Math.round(ref.place.z), metresPerPixel: Number(ref.place.mpp.toFixed(4)), rotationDeg: Number(ref.place.rotationDeg.toFixed(2)) }, null, 2)
    : '';
  const blipKinds = [...new Set([...env.ui.blips.values()].map((bl) => bl.icon))];

  return (
    <div class={dragging ? 'screen map-screen dragging' : 'screen map-screen'} data-screen="map">
      <canvas ref={canvasRef} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onWheel={onWheel} onContextMenu={(e) => e.preventDefault()} aria-label="Map of Isla Santos" role="img" />
      <div class="map-shade top" />
      <div class="map-shade bottom" />
      <div class="screen-header">
        <div class="brand">
          ISLA <span>SANTOS</span>
        </div>
        <div class="map-title">Map</div>
        <BackButton env={env} />
      </div>
      <div class="map-tools" role="group" aria-label="Map view">
        <button type="button" class="map-tool" onClick={() => zoomStep(0.66)} aria-label="Zoom in">
          <Icon name="plus" />
        </button>
        <button type="button" class="map-tool" onClick={() => zoomStep(1.5)} aria-label="Zoom out">
          <Icon name="minus" />
        </button>
        <button type="button" class="map-tool" onClick={centreOnPlayer} aria-label="Centre on me">
          <Icon name="locate" />
        </button>
        {env.ui.waypoint && (
          <button
            type="button"
            class="map-tool clear"
            onClick={() => {
              uiSound('ui_back');
              env.hud.clearWaypoint();
            }}
            aria-label="Clear the waypoint"
          >
            <Icon name="clear" />
          </button>
        )}
      </div>
      <div class="map-legend panel">
        <h3>Legend</h3>
        {LEGEND_ROADS.map(([label, color]) => (
          <div key={label}>
            <span class="sw" style={{ background: color }} />
            {label}
          </div>
        ))}
        <div>
          <span class="sw dot" style={{ background: '#c86bff' }} />
          Waypoint
        </div>
        {blipKinds.map((k) => (
          <div key={k}>
            <span class="sw dot" style={{ background: BLIP_COLORS[k] }} />
            {k[0]!.toUpperCase() + k.slice(1)}
          </div>
        ))}
        <h3 class="sub">Reference</h3>
        <div class="ref-line">
          <span class="key">O</span>
          {ref.status === 'missing' ? 'Reference image not found' : ref.show ? 'Hide reference overlay' : 'Show reference overlay'}
        </div>
        <div class="ref-status">Geography: {env.spec.reference.status}</div>
      </div>
      {ref.show && ref.status === 'missing' && (
        <div class="map-calib panel" role="alert">
          <h3>Reference image missing</h3>
          <p>
            Put the canonical city map at <code>data/world/reference/IMG_0768.webp</code> and press <span class="key">O</span> again to overlay it for calibration.
          </p>
        </div>
      )}
      {ref.show && ref.status === 'loaded' && (
        <div class="map-calib panel">
          <h3>Reference overlay</h3>
          <label class="opacity">
            Opacity
            <input type="range" min={0.1} max={1} step={0.05} value={ref.opacity} onInput={(e) => setRef((s) => ({ ...s, opacity: Number((e.target as HTMLInputElement).value) }))} />
          </label>
          <p>
            <span class="key">C</span>
            {ref.edit ? 'Calibrating — drag moves the image' : 'Calibrate placement'}
          </p>
          {ref.edit && (
            <p class="hint">
              <span class="key">[</span>
              <span class="key">]</span> scale · <span class="key">,</span>
              <span class="key">.</span> rotate · hold <span class="key">Shift</span> for fine steps
            </p>
          )}
          <pre>{calibJson}</pre>
          <button class="btn" onClick={() => void navigator.clipboard?.writeText(`"imageToWorld": ${calibJson}`)}>
            Copy imageToWorld
          </button>
        </div>
      )}
      <div class="map-readout panel" aria-live="off">
        {hover ? hover.name : 'Isla Santos'}
        <small>{hover ? `x ${Math.round(hover.x)} · z ${Math.round(hover.z)} m${hover.h !== null ? ` · ${Math.round(hover.h)} m elevation` : ''}` : touch ? 'Tap to set a waypoint · drag to pan · pinch to zoom' : 'Drag to pan · wheel to zoom'}</small>
      </div>
      <div class="footer-hints">
        <span>
          <span class="key">LMB</span>Set waypoint
        </span>
        <span>
          <span class="key">RMB</span>Clear
        </span>
        <span>
          <span class="key">Esc</span>Back
        </span>
      </div>
    </div>
  );
}
