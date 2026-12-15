import { useEffect, useState } from 'preact/hooks';
import type { ProfileReport } from '../../core/profiler';
import type { UiEnv } from '../env';

const fmt = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `${(n / 1e3).toFixed(1)}k` : String(Math.round(n)));

/** F3: live measurements from the engine profiler. Nothing here is estimated. */
export function DebugOverlay({ env }: { env: UiEnv }) {
  const [r, setR] = useState<ProfileReport>(() => env.engine.profiler.report());
  useEffect(() => {
    const id = setInterval(() => setR(env.engine.profiler.report()), 250);
    return () => clearInterval(id);
  }, []);
  const systems = Object.entries(r.systemsMs)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 9);
  const custom = Object.entries(r.custom).slice(0, 12);
  const f = env.focus;
  return (
    <div class="debug-overlay panel" aria-hidden="true">
      <div class="row">
        <b>{r.fps.toFixed(0)} fps</b>
        <span>
          {r.frameMs.avg.toFixed(1)} ms · p95 {r.frameMs.p95.toFixed(1)} · p99 {r.frameMs.p99.toFixed(1)}
        </span>
      </div>
      <div class="row">
        <span>fixed steps/frame</span>
        <span>{r.fixedStepsPerFrame.toFixed(2)}</span>
      </div>
      <div class="row">
        <span>draws · tris</span>
        <span>
          {fmt(r.render.drawCalls)} · {fmt(r.render.triangles)}
        </span>
      </div>
      <div class="row">
        <span>geo · tex · prog</span>
        <span>
          {r.render.geometries} · {r.render.textures} · {r.render.programs}
        </span>
      </div>
      {r.heapMB !== null && (
        <div class="row">
          <span>JS heap</span>
          <span>{r.heapMB.toFixed(0)} MB</span>
        </div>
      )}
      <div class="row">
        <span>quality</span>
        <span>{env.settings.values.quality}</span>
      </div>
      <div class="row">
        <span>position</span>
        <span>
          {Math.round(f.x)}, {Math.round(f.z)}
        </span>
      </div>
      <hr />
      {systems.map(([name, ms]) => (
        <div class="row" key={name}>
          <span>{name}</span>
          <span>{ms.toFixed(2)} ms</span>
        </div>
      ))}
      {custom.length > 0 && <hr />}
      {custom.map(([name, v]) => (
        <div class="row" key={name}>
          <span>{name}</span>
          <span>{Number.isInteger(v) ? fmt(v) : v.toFixed(2)}</span>
        </div>
      ))}
    </div>
  );
}
