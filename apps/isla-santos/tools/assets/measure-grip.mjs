#!/usr/bin/env node
/**
 * Measures the grip of processed weapon models: the numbers `grip` in
 * src/shared/content/weapons.ts copies, which the hold pose uses to lay the right hand's palm
 * on the grip and its knuckles along the grip's front face.
 *
 *   node tools/assets/measure-grip.mjs [file.glb ...]     (default: public/models/weapons/*.glb)
 *
 * Works in the weapon frame the processed files are in (origin at the grip point, barrel to
 * -z, up +y; process-weapon.mjs). Per weapon it prints
 *   angle  how far the grip leans forward going up (rad): 0 for a grip square to the barrel,
 *          about 1 for the wrist of a traditional stock
 *   front  from the grip point to the grip's front face, square to the grip (m)
 *   back   the same to its back face (m; not used by the game, a check on the grip point)
 *   half   half the grip's width, side to side (m)
 *
 * Method: the side silhouette is drawn at 2 mm from points spread over the surface. Starting
 * from the principal direction of the surface near the grip point, sections are cut across the
 * grip every 3 mm from 4.5 cm below the grip point to 1.5 cm above it; each section is the
 * covered run that holds the axis. Sections much wider than the rest have merged with the
 * frame or the trigger guard and are left out. A line through the middles of the remaining
 * sections corrects the axis, and this repeats until it stops turning.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

const defaultDir = fileURLToPath(new URL('../../public/models/weapons/', import.meta.url));
const files = process.argv.length > 2 ? process.argv.slice(2) : readdirSync(defaultDir).filter((f) => f.endsWith('.glb')).sort().map((f) => defaultDir + f);

// three's loader expects a browser; textures cannot be decoded here and are not needed.
globalThis.self ??= globalThis;
async function load(file) {
  const buf = readFileSync(file);
  const error = console.error, warn = console.warn;
  console.error = console.warn = () => undefined;
  try {
    return await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  } finally {
    console.error = error;
    console.warn = warn;
  }
}

const quantile = (values, p) => {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))];
};

/** Points spread over the surface, about one per 4 mm2, as [right, forward, up]. */
function surfacePoints(scene) {
  const pts = [];
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), v = new THREE.Vector3();
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    if (!o.isMesh) return;
    const pos = o.geometry.attributes.position, idx = o.geometry.index;
    const n = idx ? idx.count : pos.count;
    for (let t = 0; t + 2 < n; t += 3) {
      A.fromBufferAttribute(pos, idx ? idx.getX(t) : t).applyMatrix4(o.matrixWorld);
      B.fromBufferAttribute(pos, idx ? idx.getX(t + 1) : t + 1).applyMatrix4(o.matrixWorld);
      C.fromBufferAttribute(pos, idx ? idx.getX(t + 2) : t + 2).applyMatrix4(o.matrixWorld);
      const area = v.subVectors(B, A).cross(new THREE.Vector3().subVectors(C, A)).length() / 2;
      const k = Math.max(1, Math.ceil(Math.sqrt(area / 4e-6)));
      for (let i = 0; i <= k; i++) {
        for (let j = 0; j <= k - i; j++) {
          v.copy(A).multiplyScalar(1 - (i + j) / k).addScaledVector(B, i / k).addScaledVector(C, j / k);
          pts.push([v.x, -v.z, v.y]);
        }
      }
    }
  });
  return pts;
}

function measure(pts) {
  // Side silhouette: which 2 mm cells of the (forward, up) plane the weapon covers.
  const CELL = 0.002, N = 400;
  const cell = (u, v) => [Math.round(u / CELL) + N / 2, Math.round(v / CELL) + N / 2];
  const grid = new Uint8Array(N * N);
  for (const p of pts) {
    const [a, b] = cell(p[1], p[2]);
    if (a < 1 || b < 1 || a >= N - 1 || b >= N - 1) continue;
    for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) grid[(a + da) * N + b + db] = 1;
  }
  const covered = (u, v) => {
    const [a, b] = cell(u, v);
    return a >= 0 && b >= 0 && a < N && b < N && grid[a * N + b] === 1;
  };
  /** The grip's section at a station along its axis: [front, back] as signed distances, or null. */
  const section = (g, f, station) => {
    const cu = g[0] * station, cv = g[1] * station;
    let start = null;
    for (let d = 0; d <= 0.02 && start === null; d += CELL) {
      for (const sign of [1, -1]) {
        if (covered(cu + f[0] * d * sign, cv + f[1] * d * sign)) {
          start = d * sign;
          break;
        }
      }
    }
    if (start === null) return null;
    let hi = start, lo = start;
    for (let gap = 0; gap < 3 && hi < 0.08; ) {
      hi += CELL;
      gap = covered(cu + f[0] * hi, cv + f[1] * hi) ? 0 : gap + 1;
    }
    for (let gap = 0; gap < 3 && lo > -0.08; ) {
      lo -= CELL;
      gap = covered(cu + f[0] * lo, cv + f[1] * lo) ? 0 : gap + 1;
    }
    return [hi - 3 * CELL, lo + 3 * CELL];
  };

  // First guess: the principal direction of the surface within 4 cm of the grip point.
  let g = [0, 1];
  {
    const near = pts.filter((p) => Math.hypot(p[1], p[2]) < 0.04);
    let mu = 0, mv = 0;
    for (const p of near) {
      mu += p[1];
      mv += p[2];
    }
    mu /= near.length;
    mv /= near.length;
    let a = 0, b = 0, c = 0;
    for (const p of near) {
      const du = p[1] - mu, dv = p[2] - mv;
      a += du * du;
      b += du * dv;
      c += dv * dv;
    }
    const th = 0.5 * Math.atan2(2 * b, a - c);
    g = [Math.cos(th), Math.sin(th)];
    if (g[1] < 0) g = [-g[0], -g[1]];
  }

  let front = 0, back = 0, used = 0;
  for (let it = 0; it < 6; it++) {
    const f = [g[1], -g[0]];
    const rows = [];
    for (let st = -0.045; st <= 0.0151; st += 0.003) {
      const r = section(g, f, st);
      if (r) rows.push([st, r[0], r[1]]);
    }
    const median = quantile(rows.map((r) => r[1] - r[2]), 0.5);
    const ok = rows.filter((r) => r[1] - r[2] < median * 1.35 && r[1] - r[2] > median * 0.6);
    used = ok.length;
    if (ok.length < 4) break;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const r of ok) {
      const mid = (r[1] + r[2]) / 2;
      sx += r[0];
      sy += mid;
      sxx += r[0] * r[0];
      sxy += r[0] * mid;
    }
    const slope = (ok.length * sxy - sx * sy) / (ok.length * sxx - sx * sx);
    const nearby = ok.filter((r) => Math.abs(r[0]) < 0.013);
    const ref = nearby.length ? nearby : ok;
    front = ref.reduce((t, r) => t + r[1], 0) / ref.length;
    back = -ref.reduce((t, r) => t + r[2], 0) / ref.length;
    const th = Math.atan(slope);
    g = [g[0] * Math.cos(th) + f[0] * Math.sin(th), g[1] * Math.cos(th) + f[1] * Math.sin(th)];
    const l = Math.hypot(g[0], g[1]);
    g = [g[0] / l, g[1] / l];
    if (Math.abs(th) < 0.003) break;
  }
  const f = [g[1], -g[0]];
  const widths = pts
    .filter((p) => {
      const along = p[1] * g[0] + p[2] * g[1], across = p[1] * f[0] + p[2] * f[1];
      return Math.abs(along) < 0.012 && across < front + 0.002 && across > -back - 0.002;
    })
    .map((p) => Math.abs(p[0]));
  return { angle: Math.atan2(g[0], g[1]), front, back, half: quantile(widths, 0.97), sections: used };
}

for (const file of files) {
  const gltf = await load(file);
  const m = measure(surfacePoints(gltf.scene));
  const name = file.split('/').pop().replace(/\.glb$/, '');
  const r = (x, d) => Number(x.toFixed(d));
  console.log(`${name.padEnd(16)} grip: { angle: ${r(m.angle, 2)}, front: ${r(m.front, 3)}, half: ${r(m.half, 3)} },   // ${Math.round((m.angle * 180) / Math.PI)} deg, back ${m.back.toFixed(3)}, ${m.sections} sections`);
}
