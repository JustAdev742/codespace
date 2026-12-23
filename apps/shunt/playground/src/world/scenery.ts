// Materials for the proving ground, plus trees, grass, masts and buildings.
import * as THREE from 'three';
import { FIELD, type Ground } from './ground';
import { COURSE_HALF, GRAVEL, HILL, MUD, SKIDPAD, STRIP, fbm, noise } from './layout';
import { canvas, finishTex, grey, normalMap, rng, tileNoise } from '../gfx/textures';

/** Adds world-space texturing to a standard material: `albedo(p)` style GLSL runs on world position. */
function worldMaterial(params: THREE.MeshStandardMaterialParameters, uniforms: Record<string, THREE.IUniform>, body: string): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial(params);
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; varying vec3 vWN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = (modelMatrix * vec4(position,1.)).xyz; vWN = normalize(mat3(modelMatrix) * normal);');
    s.fragmentShader = s.fragmentShader.replace('void main() {', `varying vec3 vW; varying vec3 vWN; ${Object.keys(uniforms).map(k => `uniform ${uniforms[k].value instanceof THREE.Texture ? 'sampler2D' : typeof uniforms[k].value === 'number' ? 'float' : 'vec3'} ${k};`).join(' ')}
      vec3 gAlb; float gRough; vec3 gNrm; vec4 tx(sampler2D t, float s){ return texture2D(t, vW.xz*s); }
      void surfaceAt(){ ${body} }\nvoid main() {`)
      .replace('#include <color_fragment>', 'surfaceAt(); diffuseColor.rgb = gAlb;').replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
      .replace('#include <normal_fragment_maps>', '{ vec3 wn = normalize(vWN); vec3 ref = abs(wn.x) > .8 ? vec3(0.,0.,1.) : vec3(1.,0.,0.); vec3 t = normalize(ref - wn*dot(ref,wn)), b = cross(wn, t); vec3 n2 = normalize(t*gNrm.x - b*gNrm.y + wn*gNrm.z); normal = normalize((viewMatrix * vec4(n2,0.)).xyz); }');
  };
  m.customProgramCacheKey = () => body; return m;
}

export class Scenery {
  readonly group = new THREE.Group(); private grass: THREE.InstancedMesh; private grassU = { cam: { value: new THREE.Vector3() }, time: { value: 0 } }; readonly mud: THREE.Mesh;

  constructor(g: Ground, quality: 'low' | 'medium' | 'high') {
    const S = 512, fine = tileNoise(S, 128, 3, 2), mid = tileNoise(S, 16, 11, 5), big = tileNoise(256, 4, 23, 5);
    const crack = tileNoise(S, 10, 41, 3);
    const tFine = grey(fine, S, v => [v * 255, v * 255, v * 255], false), tMid = grey(mid, S, v => [v * 255, v * 255, v * 255], false), tBig = grey(big, 256, v => [v * 255, v * 255, v * 255], false), tCrack = grey(crack, S, v => { const c = 1 - Math.min(1, Math.abs(v - 0.5) * 60); return [c * 255, 0, 0]; }, false);
    const nFine = normalMap(fine, S, 2.4), nMid = normalMap(mid, S, 5);
    const tex = { tFine: { value: tFine }, tMid: { value: tMid }, tBig: { value: tBig }, tCrack: { value: tCrack }, nFine: { value: nFine }, nMid: { value: nMid } };
    const add = (geo: THREE.BufferGeometry, m: THREE.Material, cast = false) => { const o = new THREE.Mesh(geo, m); o.receiveShadow = true; o.castShadow = cast; this.group.add(o); return o; };

    // Asphalt: aggregate, patches, sealed cracks, a darker driven line, standing water.
    const road = worldMaterial({ vertexColors: true }, tex, /* glsl */ `
      float f = tx(tFine,.55).r, f2 = tx(tFine,2.1).r, m = tx(tMid,.045).r, b = tx(tBig,.0085).r, cr = tx(tCrack,.021).r*smoothstep(.45,.62,b);
      vec3 a = mix(vec3(.105,.104,.106), vec3(.162,.158,.152), clamp(m*.9+b*.7-.35,0.,1.)); a *= .72+.56*f2*f*2.; a = mix(a, a*.62, cr*.7); a *= 1.-.34*vColor.r*(.55+.45*m);
      vec3 conc = mix(vec3(.36,.345,.32), vec3(.46,.44,.41), m)*(.82+.3*f2); float jt = min(abs(fract(vW.x/5.)-.5), abs(fract(vW.z/4.5)-.5)); conc *= mix(.55,1.,smoothstep(.004,.012,.5-max(abs(fract(vW.x/5.)-.5),0.))); a = mix(a, conc, step(.75,vColor.b));
      vec3 ice = mix(vec3(.55,.68,.76), vec3(.80,.88,.92), m); float isIce = step(.25,vColor.b)*step(vColor.b,.75); a = mix(a, ice, isIce);
      float wet = vColor.g*smoothstep(.25,.55,m+.25); a *= 1.-.55*wet; gRough = mix(.93-.18*m, .06, max(wet, isIce*.75)); gAlb = a;
      vec3 n = texture2D(nFine, vW.xz*.9).xyz*2.-1., n2 = texture2D(nMid, vW.xz*.05).xyz*2.-1.; gNrm = normalize(vec3((n.xy*.55+n2.xy*.10)*(1.-.94*max(wet,isIce)), 1.)); gRough += 0.*jt;`);
    add(g.road.geometry(), road);
    const paint = worldMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, transparent: true }, tex, 'float w = smoothstep(.20,.42, tx(tFine,.7).r*.6+tx(tMid,.11).r*.55); gAlb = vColor.rgb*mix(vec3(.30),vec3(.80,.79,.75),w); gRough = .72; gNrm = vec3(0.,0.,1.); if (tx(tFine,1.3).r + tx(tMid,.09).r < .62) discard;'); add(g.paint.geometry(), paint);
    const kerb = worldMaterial({ vertexColors: true }, tex, 'gAlb = vColor.rgb*(.62+.45*tx(tMid,.2).r); gRough = .62; gNrm = vec3((tx(nFine,1.).xy*2.-1.)*.15,1.);'); add(g.kerb.geometry(), kerb);
    const concrete = worldMaterial({ vertexColors: true }, tex, 'vec2 q = abs(vWN.y)>.6 ? vW.xz : (abs(vWN.x)>.6 ? vW.zy : vW.xy); float a = texture2D(tMid,q*.21).r, b = texture2D(tFine,q*.9).r, st = texture2D(tMid, vec2(q.x*.5,q.y*.04)).r; gAlb = vColor.rgb*(.66+.4*a+.12*b)*(1.-.35*smoothstep(.5,.8,st)*(1.-abs(vWN.y))); gRough = .9; gNrm = vec3((texture2D(nFine,q*.8).xy*2.-1.)*.3,1.);');
    const bg = g.block.geometry().toNonIndexed(); bg.computeVertexNormals(); add(bg, concrete, true);

    // Terrain: mown grass, dry patches, bare earth on slopes and beside the road, gravel bed.
    const T = FIELD, tg = new THREE.BufferGeometry(), pos = new Float32Array(T.nx * T.nz * 3), idx = new Uint32Array((T.nx - 1) * (T.nz - 1) * 6);
    for (let j = 0, k = 0; j < T.nz; ++j) for (let i = 0; i < T.nx; ++i, k += 3) { pos[k] = T.x0 + i * T.cell; pos[k + 1] = g.heights[j * T.nx + i]; pos[k + 2] = T.z0 + j * T.cell; }
    for (let j = 0, k = 0; j < T.nz - 1; ++j) for (let i = 0; i < T.nx - 1; ++i, k += 6) { const a = j * T.nx + i, b = a + 1, c = a + T.nx, d = c + 1; idx.set([a, c, d, a, d, b], k); }     // same diagonal as the physics field
    tg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); tg.setIndex(new THREE.BufferAttribute(idx, 1)); tg.computeVertexNormals();
    const mask = this.groundMask(g), terrainU = { ...tex, tMask: { value: mask } };
    const terrain = worldMaterial({}, terrainU, /* glsl */ `
      float f = tx(tFine,.33).r, m = tx(tMid,.05).r, b = tx(tBig,.0065).r, b2 = tx(tBig,.0021).r; vec4 k = texture2D(tMask, (vW.xz - vec2(${T.x0}.,${T.z0}.))/vec2(${(T.nx - 1) * T.cell}.,${(T.nz - 1) * T.cell}.));
      vec3 gr = mix(vec3(.070,.098,.028), vec3(.150,.165,.050), clamp(b*1.5-.35+m*.4,0.,1.)); gr = mix(gr, vec3(.235,.205,.095), smoothstep(.42,.75,b2*.75+m*.35)); gr *= .62+.75*f;
      vec3 di = mix(vec3(.17,.125,.082), vec3(.26,.20,.14), m)*(.7+.6*f); vec3 gv = mix(vec3(.30,.28,.25), vec3(.42,.40,.36), f)*(.55+.8*tx(tFine,1.7).r);
      float slope = 1.-vWN.y; float bare = clamp(k.r*(.55+m) + smoothstep(.10,.24,slope+m*.05), 0., 1.); gAlb = mix(gr, di, bare); gAlb = mix(gAlb, gv, k.g); gRough = .95; vec3 n = tx(nMid,.16).xyz*2.-1., n2 = tx(nFine,.6).xyz*2.-1.; gNrm = normalize(vec3(n.xy*.5+n2.xy*.45,1.));`);
    add(tg, terrain); this.far(terrain);

    const md = g.mudField(), mg = new THREE.PlaneGeometry(1, 1, md.nx - 1, md.nz - 1), mp = mg.attributes.position as THREE.BufferAttribute; for (let j = 0; j < md.nz; ++j) for (let i = 0; i < md.nx; ++i) mp.setXYZ(j * md.nx + i, md.x0 + i * md.cell, md.heights[j * md.nx + i], md.z0 + j * md.cell); mg.computeVertexNormals();
    this.mud = add(mg, worldMaterial({}, tex, /* glsl */ 'float m = tx(tMid,.16).r, f = tx(tFine,.8).r; float wet = smoothstep(.40,.66, tx(tMid,.05).r + clamp((-.42-vW.y)*2.2,-.25,.35)); gAlb = mix(vec3(.135,.092,.058), vec3(.075,.052,.034), wet)*(.65+.6*f*m*2.); gRough = mix(.88,.14,wet); vec3 n = tx(nMid,.22).xyz*2.-1., n2 = tx(nFine,.9).xyz*2.-1.; gNrm = normalize(vec3((n.xy*.8+n2.xy*.4)*(1.-.75*wet),1.));'));

    this.trees(g); this.props(); this.grass = this.blades(g, quality === 'low' ? 5000 : quality === 'medium' ? 14000 : 26000); this.group.add(this.grass);
  }

  /** Red: worn earth. Green: gravel. Blue: no grass blades. */
  private groundMask(g: Ground): THREE.DataTexture {
    const w = 720, h = 660, d = new Uint8Array(w * h * 4), sx = ((FIELD.nx - 1) * FIELD.cell) / w, sz = ((FIELD.nz - 1) * FIELD.cell) / h; const put = (x: number, z: number, r: number, f: (dist: number) => [number, number, number]) => { const i0 = Math.floor((x - r - FIELD.x0) / sx), i1 = Math.ceil((x + r - FIELD.x0) / sx), j0 = Math.floor((z - r - FIELD.z0) / sz), j1 = Math.ceil((z + r - FIELD.z0) / sz); for (let j = Math.max(0, j0); j <= Math.min(h - 1, j1); ++j) for (let i = Math.max(0, i0); i <= Math.min(w - 1, i1); ++i) { const q = Math.hypot(FIELD.x0 + (i + 0.5) * sx - x, FIELD.z0 + (j + 0.5) * sz - z), c = f(q), k = 4 * (j * w + i); for (let u = 0; u < 3; ++u) d[k + u] = Math.max(d[k + u], Math.min(255, 255 * c[u])); } };
    for (let i = 0; i < d.length; i += 4) d[i + 3] = 255;
    const W = COURSE_HALF; for (const p of g.course) put(p.x, p.z, 12, q => [q < W + 1 ? 1 : Math.max(0, 1 - (q - W - 1) / 3.2), 0, q < W + 3 ? 1 : 0]);
    const rect = (x0: number, x1: number, z0: number, z1: number, e = 2.5) => { for (let j = 0; j < h; ++j) for (let i = 0; i < w; ++i) { const x = FIELD.x0 + (i + 0.5) * sx, z = FIELD.z0 + (j + 0.5) * sz, q = Math.max(x0 - x, x - x1, z0 - z, z - z1); if (q < e) { const k = 4 * (j * w + i); d[k] = Math.max(d[k], 255 * Math.min(1, 1 - q / e)); if (q < 1.2) d[k + 2] = 255; } } };
    rect(STRIP.x0, STRIP.x1 + 8, -12, 12); rect(-275, 212, 38, 52); rect(-272, 190, -49, -35); rect(-272, 212, 69, 88); rect(HILL.x - 20, HILL.top, HILL.z0, HILL.z0 + 39); rect(MUD.x - MUD.hx, MUD.x + MUD.hx, MUD.z - MUD.hz, MUD.z + MUD.hz, 5); put(SKIDPAD.x, SKIDPAD.z, SKIDPAD.r + 5, q => [q < SKIDPAD.r + 1 ? 1 : 1 - (q - SKIDPAD.r - 1) / 3, 0, q < SKIDPAD.r + 1.5 ? 1 : 0]);
    for (let j = 0; j < h; ++j) for (let i = 0; i < w; ++i) { const x = FIELD.x0 + (i + 0.5) * sx, z = FIELD.z0 + (j + 0.5) * sz; if (Math.abs(x - GRAVEL.x) < GRAVEL.hx && Math.abs(z - GRAVEL.z) < GRAVEL.hz) { d[4 * (j * w + i) + 1] = 255; d[4 * (j * w + i) + 2] = 255; } }
    const t = new THREE.DataTexture(d, w, h); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t;
  }
  /** Hills out to the horizon, seen but never driven on. */
  private far(m: THREE.Material): void {
    const n = 220, rings = 14, p: number[] = [], ix: number[] = [], cx = 0, cz = -100; for (let r = 0; r <= rings; ++r) for (let i = 0; i <= n; ++i) { const a = (2 * Math.PI * i) / n, t = r / rings, R = 640 + 2600 * t * t, sq = Math.max(Math.abs(Math.cos(a)) / 1.1, Math.abs(Math.sin(a))), q = r === 0 ? Math.min(640, 600 / sq) : R, x = cx + q * Math.cos(a), z = cz + q * Math.sin(a), h = r === 0 ? -8 : 8 + (26 + 190 * t) * fbm(x * 0.0021 + 5, z * 0.0021 + 2, 5) * (0.35 + t) + 40 * t; p.push(x, h - 6, z); }
    for (let r = 0; r < rings; ++r) for (let i = 0; i < n; ++i) { const a = r * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1; ix.push(a, d, c, a, b, d); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix); g.computeVertexNormals(); const o = new THREE.Mesh(g, m); this.group.add(o);
  }
  private trees(g: Ground): void {
    // Leaf clusters are cards with round normals, so a tree shades like a volume.
    const leaf = canvas(256, 256, c => { const r = rng(5); c.clearRect(0, 0, 256, 256); for (let i = 0; i < 420; ++i) { const a = r() * 6.283, q = Math.sqrt(r()) * 104, x = 128 + q * Math.cos(a), y = 128 + q * Math.sin(a), l = 0.45 + 0.55 * r(); c.fillStyle = `rgb(${70 * l + 24},${98 * l + 26},${36 * l + 10})`; c.save(); c.translate(x, y); c.rotate(r() * 6.283); c.beginPath(); c.ellipse(0, 0, 13, 6, 0, 0, 7); c.fill(); c.restore(); } });
    const mk = (tall: boolean, seed: number) => { const r = rng(seed), p: number[] = [], n: number[] = [], u: number[] = [], ix: number[] = []; const cards = tall ? 46 : 40; for (let i = 0; i < cards; ++i) { const t = r(), a = r() * 6.283, y = tall ? 0.14 + 0.84 * t : 0.40 + 0.52 * t, R = tall ? 0.19 * (1.05 - t) : 0.27 * Math.sqrt(Math.max(0.05, 1 - (2.1 * t - 1) ** 2)), q = R * (0.45 + 0.55 * Math.sqrt(r())), cx = q * Math.cos(a), cz = q * Math.sin(a), s = tall ? 0.10 + 0.07 * (1 - t) : 0.17; const e = new THREE.Euler((r() - 0.5) * 2, r() * 6.283, (r() - 0.5) * 2), b = p.length / 3; const o = new THREE.Vector3(cx, (y - (tall ? 0.4 : 0.62)) * 0.8 + 0.05, cz).normalize(); for (const [x, yy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const v = new THREE.Vector3(x * s, yy * s, 0).applyEuler(e); p.push(cx + v.x, y + v.y, cz + v.z); const nn = o.clone().addScaledVector(v, 2).normalize(); n.push(nn.x, nn.y, nn.z); u.push((x + 1) / 2, (yy + 1) / 2); } ix.push(b, b + 1, b + 2, b, b + 2, b + 3); } const G = new THREE.BufferGeometry(); G.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); G.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); G.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2)); G.setIndex(ix); return G; };
    const lm = new THREE.MeshStandardMaterial({ map: leaf, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.9 }); lm.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;'); };
    const tm = new THREE.MeshStandardMaterial({ color: 0x3a2c20, roughness: 1 }), trunk = new THREE.CylinderGeometry(0.012, 0.024, 0.6, 6).translate(0, 0.3, 0); const r = rng(77), spots: [number, number, number, number, number][] = [];
    for (let i = 0; i < 5200 && spots.length < 900; ++i) { const x = -690 + r() * 1380, z = -720 + r() * 1230; if (x > -500 && x < 470 && z > -84 && z < 225) continue; if (noise(x * 0.012 + 9, z * 0.012) < 0.50 + 0.12 * r()) continue; let ok = true; for (let k = 0; k < g.course.length; k += 3) if (Math.hypot(g.course[k].x - x, g.course[k].z - z) < 17) { ok = false; break; } if (ok) spots.push([x, z, 7 + 8 * r(), r() * 6.283, noise(x * 0.02, z * 0.02 + 40) > 0.5 ? 1 : 0]); }
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), Sc = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
    for (const kind of [0, 1]) { const list = spots.filter(s => s[4] === kind); const L = new THREE.InstancedMesh(mk(kind === 1, 12 + kind), lm, list.length), K = new THREE.InstancedMesh(trunk, tm, list.length); list.forEach(([x, z, h, a], i) => { M.compose(V.set(x, g.height(x, z) - 0.2, z), Q.setFromAxisAngle(Y, a), Sc.set(h, h, h)); L.setMatrixAt(i, M); K.setMatrixAt(i, M); const t = r(); L.setColorAt(i, col.setRGB(0.80 + 0.5 * t, 0.86 + 0.25 * t, 0.65 + 0.2 * r())); }); L.castShadow = K.castShadow = true; L.receiveShadow = true; L.frustumCulled = K.frustumCulled = false; this.group.add(L, K); }
  }
  /** Grass blades that follow the camera: a wrapped tile of instances placed on the terrain in the vertex shader. */
  private blades(g: Ground, count: number): THREE.InstancedMesh {
    const p: number[] = [], ix: number[] = [], up: number[] = []; const r = rng(9); for (let i = 0; i < 5; ++i) { const a = (i / 5) * 6.283 + r(), q = 0.05 * r(), l = 0.11 + 0.10 * r(), w = 0.011, c = Math.cos(a), s = Math.sin(a), x = q * c, z = q * s, b = p.length / 3, e = 0.055 * (0.4 + r()); p.push(x - w * s, 0, z + w * c, x + w * s, 0, z - w * c, x + e * c, l, z + e * s); up.push(0, 0, 1); ix.push(b, b + 1, b + 2); }
    const G = new THREE.BufferGeometry(); G.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); G.setAttribute('normal', new THREE.Float32BufferAttribute(p.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); G.setAttribute('tip', new THREE.Float32BufferAttribute(up, 1)); G.setIndex(ix);
    const T = FIELD, ht = finishTex(new THREE.DataTexture(g.heights, T.nx, T.nz, THREE.RedFormat, THREE.FloatType)); ht.generateMipmaps = false; ht.minFilter = ht.magFilter = THREE.NearestFilter; ht.wrapS = ht.wrapT = THREE.ClampToEdgeWrapping; ht.needsUpdate = true; const mask = this.groundMask(g); const L = 64;
    const m = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.85 }); m.onBeforeCompile = s => {
      Object.assign(s.uniforms, { uCam: this.grassU.cam, uTime: this.grassU.time, tH: { value: ht }, tK: { value: mask } });
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nattribute float tip; uniform vec3 uCam; uniform float uTime; uniform sampler2D tH, tK; varying vec3 vG;
        float hAt(vec2 g){ vec2 i = floor(g), f = fract(g); ivec2 q = ivec2(i); float a = texelFetch(tH,q,0).r, b = texelFetch(tH,q+ivec2(1,0),0).r, c = texelFetch(tH,q+ivec2(0,1),0).r, d = texelFetch(tH,q+ivec2(1,1),0).r; return f.x > f.y ? a+(b-a)*f.x+(d-b)*f.y : a+(d-c)*f.x+(c-a)*f.y; }`)
        .replace('#include <begin_vertex>', `vec2 o = instanceMatrix[3].xz; vec2 w = mod(o - uCam.xz, ${L}.) - ${L / 2}. + uCam.xz; vec2 g = (w - vec2(${T.x0}.,${T.z0}.))/${T.cell}.; vec4 k = texture2D(tK, g/vec2(${T.nx - 1}.,${T.nz - 1}.)); float d = length(w-uCam.xz);
          float s = (1.-smoothstep(${L / 2 - 14}.,${L / 2 - 1}.,d))*step(k.b,.4)*step(g.x,${T.nx - 2}.)*step(g.y,${T.nz - 2}.)*step(0.,g.x)*step(0.,g.y)*(1.-.75*k.r); mat3 R = mat3(instanceMatrix); vec3 q = R*position*s; q.xz += tip*vec2(.035,.02)*sin(uTime*2.1+w.x*.7+w.y*.5)*s; vec3 transformed = vec3(w.x, hAt(g), w.y) + q; vG = vec3(tip, fract(o.x*7.13), fract(o.y*3.71));`)
        .replace('#include <project_vertex>', 'vec4 mvPosition = viewMatrix*vec4(transformed,1.); gl_Position = projectionMatrix*mvPosition;').replace('#include <worldpos_vertex>', 'vec4 worldPosition = vec4(transformed,1.);').replace('#include <defaultnormal_vertex>', 'vec3 transformedNormal = normalize((viewMatrix*vec4(0.,1.,0.,0.)).xyz);');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vG;').replace('#include <color_fragment>', 'diffuseColor.rgb = mix(mix(vec3(.075,.10,.028), vec3(.17,.19,.055), vG.y), vec3(.30,.27,.12), step(.8,vG.z))*mix(.42,1.25,vG.x);').replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;');
    };
    const I = new THREE.InstancedMesh(G, m, count), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0); for (let i = 0; i < count; ++i) { const sc = 0.55 + 0.8 * r(); I.setMatrixAt(i, M.compose(new THREE.Vector3(r() * L, 0, r() * L), Q.setFromAxisAngle(Y, r() * 6.283), new THREE.Vector3(1.6 * sc, sc, 1.6 * sc))); } I.frustumCulled = false; I.receiveShadow = true; return I;
  }
  private props(): void {
    const std = (c: number, r = 0.6, m = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m }); const add = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, ry = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.rotation.y = ry; o.castShadow = o.receiveShadow = true; this.group.add(o); return o; };
    // Hazard face on the crash wall.
    const haz = canvas(512, 160, c => { c.fillStyle = '#e8b400'; c.fillRect(0, 0, 512, 160); c.fillStyle = '#15161a'; for (let x = -160; x < 560; x += 64) { c.beginPath(); c.moveTo(x, 160); c.lineTo(x + 32, 160); c.lineTo(x + 192, 0); c.lineTo(x + 160, 0); c.fill(); } }); const face = add(new THREE.PlaneGeometry(22, 0.7), new THREE.MeshStandardMaterial({ map: haz, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2 }), 439.99, 2.75, 0, -Math.PI / 2); face.castShadow = false; haz.repeat.set(4, 1); haz.wrapS = THREE.RepeatWrapping;
    // Control tower, workshop, masts.
    const white = std(0xd9d6cf, 0.7), dark = std(0x23262b, 0.5), glass = std(0x0d151b, 0.08, 0.2), red = std(0xb3261a, 0.55);
    add(new THREE.BoxGeometry(46, 7, 16), white, -120, 3.4, 118); add(new THREE.BoxGeometry(47, 0.5, 17), dark, -120, 7.1, 118); for (let i = 0; i < 5; ++i) add(new THREE.BoxGeometry(6.4, 4.6, 0.2), i % 2 ? dark : std(0x3a3f46, 0.45, 0.4), -138 + 9 * i, 2.35, 109.95);
    add(new THREE.BoxGeometry(7, 12, 7), white, -76, 6, 118); add(new THREE.BoxGeometry(9.5, 3.2, 9.5), glass, -76, 13.4, 118); add(new THREE.BoxGeometry(10.5, 0.5, 10.5), dark, -76, 15.2, 118); add(new THREE.CylinderGeometry(0.06, 0.1, 9, 6), dark, -76, 19.8, 118);
    const pole = new THREE.CylinderGeometry(0.13, 0.24, 18, 8), head = new THREE.BoxGeometry(2.8, 0.7, 0.4); for (let x = -400; x <= 400; x += 100) { add(pole, std(0x8b9096, 0.45, 0.7), x, 9, 17); add(head, dark, x, 18, 16.7).rotation.x = 0.5; }
    // Gantry over the start line and banners with the engine's name.
    const banner = canvas(1024, 128, c => { c.fillStyle = '#b3261a'; c.fillRect(0, 0, 1024, 128); c.fillStyle = '#f3efe6'; c.font = '800 96px "Barlow Condensed", "Arial Narrow", Arial, sans-serif'; c.textBaseline = 'middle'; c.textAlign = 'center'; c.fillText('SHUNT PROVING GROUND', 512, 70, 960); }); const bm = new THREE.MeshStandardMaterial({ map: banner, roughness: 0.7 });
    for (const z of [-90.6, -105.4]) add(new THREE.BoxGeometry(0.5, 7, 0.5), dark, -154, 3.5, z); add(new THREE.BoxGeometry(1, 1.9, 15.4), red, -154, 6.6, -98); for (const s of [-1, 1]) add(new THREE.PlaneGeometry(15, 1.8), bm, -154 + 0.52 * s, 6.6, -98, (s * Math.PI) / 2); add(new THREE.PlaneGeometry(26, 3.2), bm, -120, 5.6, 109.8, Math.PI);
  }
  update(cam: THREE.Vector3, time: number): void { this.grassU.cam.value.copy(cam); this.grassU.time.value = time; }
}
