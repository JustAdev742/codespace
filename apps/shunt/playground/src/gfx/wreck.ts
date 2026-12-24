// What a crash does to surfaces: paint that chips and scuffs where the sheet is dented and creased, glass that crazes, lamps
// with their lenses gone. How badly each vertex has suffered comes from the engine (`DeformingMesh.wear`).
import * as THREE from 'three';
import { canvas, finishTex, rng, tileNoise } from './textures';

let grain: THREE.DataTexture | null = null;
/** Two scales of noise for chips and scratches, repeating every metre and a bit. */
function chips(): THREE.DataTexture {
  if (grain) return grain;
  const N = 256, a = tileNoise(N, 8, 17, 4), b = tileNoise(N, 48, 29, 2), d = new Uint8Array(4 * N * N);
  // Scratches: short lines, most of them along the car, as they are left by what it slides past.
  const line = new Float32Array(N * N); const R = rng(11);
  for (let k = 0; k < 420; ++k) { let x = R() * N, y = R() * N; const t = (R() - 0.5) * 0.7, l = 10 + 60 * R() * R(), w = 0.4 + 0.6 * R(); for (let i = 0; i < l; ++i) { const j = (Math.floor(y) & (N - 1)) * N + (Math.floor(x) & (N - 1)); line[j] = Math.max(line[j], w * Math.min(1, (4 * Math.min(i, l - i)) / l)); x += Math.cos(t); y += Math.sin(t); } }
  for (let i = 0; i < N * N; ++i) { d[4 * i] = 255 * a[i]; d[4 * i + 1] = 255 * b[i]; d[4 * i + 2] = 255 * line[i]; d[4 * i + 3] = 255; }
  return (grain = finishTex(new THREE.DataTexture(d, N, N)));
}

/**
 * Lets a paint show its wear. The geometry needs the attributes `wear` and `rest` (positions as built, so that marks stay where they are).
 * `dark` is for the folded edges behind the shut lines: black gaps while the car is whole, painted metal once they stand open.
 */
export function wearable<T extends THREE.MeshStandardMaterial>(m: T, dark = false): T {
  m.onBeforeCompile = s => {
    s.uniforms.chips = { value: chips() };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float wear; attribute vec3 rest; varying float vWear; varying vec2 vRest;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWear = wear; vRest = vec2(rest.x + .61*rest.z, rest.y + .37*rest.x);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D chips; varying float vWear; varying vec2 vRest;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float scuff = 0., bare = 0.;
        ${dark ? 'diffuseColor.rgb *= .02 + .6*smoothstep(.08, .35, vWear);' : ''}
        if (vWear > .01) {
          vec3 g = texture2D(chips, vRest*.85).rgb; float fine = texture2D(chips, vRest*2.7).g;
          // Paint is ductile: it dulls over the whole dent, lets go along scratches, and flakes only where the sheet is crushed.
          scuff = smoothstep(.10, .85, vWear + (g.r - .5)*.6 + g.b*.30*smoothstep(.02, .2, vWear));
          bare = max(.85*smoothstep(.45, .9, g.b*smoothstep(.10, .55, vWear) + (g.r - .5)*.5), smoothstep(.0, .05, vWear*.30 + (g.r - .5)*1.1 + (fine - .5)*.22 - .46));
          diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb*.72, vec3(.20, .19, .18), .22), scuff);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.20, .20, .21)*(.7 + .6*g.g), bare);
        }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(mix(roughnessFactor, .6, scuff), .58, bare);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor*(1. - .5*scuff), .6, bare);')
      // Sheet metal that has been folded is flat between its creases, which the averaged normals hide.
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nif (vWear > .02) { vec3 flatN = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition))); if (dot(flatN, normal) < 0.) flatN = -flatN; normal = normalize(mix(normal, flatN, .55*smoothstep(.05, .5, vWear))); }')
      .replace('#include <clearcoat_normal_fragment_maps>', '#include <clearcoat_normal_fragment_maps>\n#ifdef USE_CLEARCOAT\nif (vWear > .02) clearcoatNormal = normal;\n#endif')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nmaterial.clearcoat *= (1. - .8*scuff)*(1. - bare);\nmaterial.clearcoatRoughness = mix(material.clearcoatRoughness, .35, scuff);\n#endif');
  };
  m.customProgramCacheKey = () => (dark ? 'worn-edge' : 'worn'); return m;
}

/** The frame under the skin: its own colour up in the engine bay, black underseal down at the floor. Needs the attribute `rest`. */
export function undersealed<T extends THREE.MeshStandardMaterial>(m: T): T {
  m.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 rest; varying float vUp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvUp = rest.y;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vUp;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(vec3(.008), diffuseColor.rgb, smoothstep(.34, .42, vUp));').replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= smoothstep(.34, .42, vUp);');
  };
  m.customProgramCacheKey = () => 'underseal'; return m;
}

/** Laminated glass stays in one piece: long cracks from where the frame bent it, and a patch or two that are crazed all over. */
function crazed(seed: number): THREE.CanvasTexture {
  const R = rng(seed), W = 1024, H = 512;
  return canvas(W, H, c => {
    c.fillStyle = 'rgba(12,18,22,.60)'; c.fillRect(0, 0, W, H); c.translate(0, H); c.scale(1, -1); c.lineCap = 'round'; c.lineJoin = 'round';
    const crack = (x: number, y: number, a: number, length: number, width: number, bright: number): void => {
      let turn = 0; for (let d = 0; d < length && x > -9 && x < W + 9 && y > -9 && y < H + 9;) {
        const step = 7 + 16 * R(), t = d / length; turn = turn * 0.6 + (R() - 0.5) * 0.22; a += turn + (R() < 0.06 ? (R() - 0.5) * 1.1 : 0); const qx = x + step * Math.cos(a), qy = y + step * Math.sin(a);
        // A crack is a thin mirror: bright on one side and dark on the other.
        c.strokeStyle = `rgba(4,8,10,${0.45 * bright * (1 - t)})`; c.lineWidth = width + 1.2; c.beginPath(); c.moveTo(x + 1, y + 1.2); c.lineTo(qx + 1, qy + 1.2); c.stroke();
        c.strokeStyle = `rgba(205,220,226,${bright * (0.55 + 0.45 * R()) * (1 - 0.75 * t)})`; c.lineWidth = width * (1 - 0.6 * t); c.beginPath(); c.moveTo(x, y); c.lineTo(qx, qy); c.stroke();
        if (R() < 0.05 && length - d > 70) crack(qx, qy, a + (R() < 0.5 ? -1 : 1) * (0.35 + 0.6 * R()), (length - d) * (0.25 + 0.45 * R()), width * 0.75, bright * 0.8); x = qx; y = qy; d += step;
      }
    };
    // From the edges, most of them from the lower corners, where the pillars and the cowl push.
    const left = R() < 0.5, starts = 7 + Math.floor(5 * R());
    for (let k = 0; k < starts; ++k) { const low = R() < 0.65, x = low ? ((R() < 0.7) === left ? R() * 0.35 : 0.65 + 0.35 * R()) * W : R() < 0.5 ? 0 : W, y = low ? 0 : R() * H * 0.7; crack(x, y, Math.atan2(H * (0.35 + 0.5 * R()) - y, W * (0.2 + 0.6 * R()) - x), 260 + 620 * R(), 1.7 + 1.3 * R(), 1); }
    // Where something struck it: a web that is dense and milky in the middle, uneven, and fades out.
    const webs = R() < 0.55 ? 1 : 0; for (let w = 0; w <= webs; ++w) {
      const x = (left === (w === 0) ? 0.10 + 0.28 * R() : 0.62 + 0.28 * R()) * W, y = (0.10 + 0.35 * R()) * H, size = (w ? 0.5 : 0.85) * (0.8 + 0.4 * R()), n = 13 + Math.floor(8 * R()), ray = Array.from({ length: n }, (_, i) => ((i + 0.8 * R()) / n) * 2 * Math.PI), far = ray.map(() => (60 + 190 * R() * R()) * size);
      const squash = 0.7 + 0.5 * R(), at = (a: number, r: number): [number, number] => [x + r * Math.cos(a), y + r * squash * Math.sin(a)];
      ray.forEach((a, i) => crack(x, y, a, far[i] * 1.5, 2, 0.9));
      for (let r = 9; r < 150 * size; r *= 1.3 + 0.12 * R()) for (let i = 0; i < n; ++i) { if (r > far[i] || R() < 0.15 + r / (260 * size)) continue; const j = (i + 1) % n, b = ray[j] + (j ? 0 : 2 * Math.PI), p = at(ray[i], r * (0.88 + 0.24 * R())), q = at(b, r * (0.88 + 0.24 * R())); c.strokeStyle = `rgba(215,228,234,${0.8 * (1 - r / (190 * size))})`; c.lineWidth = 1.6; c.beginPath(); c.moveTo(...p); c.lineTo(...q); c.stroke(); if (R() < 0.3) { c.fillStyle = `rgba(190,205,212,${0.10 + 0.4 * R() * (1 - r / (150 * size))})`; c.beginPath(); c.moveTo(...p); c.lineTo(...q); c.lineTo(...at((ray[i] + b) / 2, r * 0.7)); c.closePath(); c.fill(); } }
    }
  });
}

/** A lamp without its lens: a black hole with torn plastic and bent reflector in it, and jagged remains of the lens around the edge. */
function lampless(red: boolean): THREE.CanvasTexture {
  const R = rng(red ? 23 : 41); return canvas(256, 128, c => {
    c.fillStyle = '#0a0b0d'; c.fillRect(0, 0, 256, 128);
    const shard = (x: number, y: number, r: number, fill: string): void => { const n = 3 + Math.floor(3 * R()), a0 = R() * 7; c.fillStyle = fill; c.beginPath(); for (let k = 0; k < n; ++k) { const a = a0 + ((k + 0.7 * R()) / n) * 2 * Math.PI, l = r * (0.35 + 0.8 * R()); c.lineTo(x + 1.6 * l * Math.cos(a), y + l * Math.sin(a)); } c.closePath(); c.fill(); };
    for (let k = 0; k < 26; ++k) { const g = 18 + 34 * R(); shard(R() * 256, R() * 128, 8 + 22 * R(), red ? `rgb(${g + 24},${g * 0.5},${g * 0.5})` : `rgb(${g},${g + 2},${g + 5})`); }
    for (let k = 0; k < 7; ++k) { const g = 90 + 70 * R(); shard(40 + R() * 176, 24 + R() * 80, 4 + 9 * R(), red ? `rgb(${g},${g * 0.35},${g * 0.32})` : `rgb(${g},${g + 5},${g + 10})`); }
    for (let k = 0; k < 34; ++k) { const e = R(), u = e < 0.6 ? R() * 256 : e < 0.8 ? 0 : 256, v = e < 0.3 ? 0 : e < 0.6 ? 128 : R() * 128; shard(u, v, 7 + 13 * R(), red ? `rgba(${140 + 60 * R()},14,16,${0.5 + 0.4 * R()})` : `rgba(168,186,196,${0.18 + 0.3 * R()})`); }
  });
}

let made: { screen: THREE.Material[]; head: THREE.Material; tail: THREE.Material } | null = null;
/** Materials for what is broken. Several windscreens, so that no two wrecks crack alike. */
export function brokenGlass(): NonNullable<typeof made> {
  const M = THREE.MeshStandardMaterial;
  return (made ??= {
    screen: [7, 1234, 98765, 424242].map(n => new THREE.MeshPhysicalMaterial({ map: crazed(n), color: 0xffffff, roughness: 0.16, transparent: true, envMapIntensity: 1.1, side: THREE.DoubleSide, depthWrite: false })),
    head: new M({ map: lampless(false), roughness: 0.4, metalness: 0.35, side: THREE.DoubleSide }), tail: new M({ map: lampless(true), roughness: 0.4, metalness: 0.1, side: THREE.DoubleSide }),
  });
}

/** Specks under the ground that wear every broken material for one frame at the start. Without them, textures and shaders are made at the first crash, which then stutters. */
export function rehearsal(): THREE.Group {
  const g = brokenGlass(), all = new THREE.Group(), speck = new THREE.PlaneGeometry(1e-3, 1e-3);
  for (const m of [...g.screen, g.head, g.tail]) { const o = new THREE.Mesh(speck, m); o.position.y = -50; o.frustumCulled = false; o.onAfterRender = () => { o.visible = false; }; all.add(o); } return all;
}
