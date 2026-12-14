// The first-pass placeholder scenery, kept only as a safety net: structures.js falls back to this
// buildStructure for a structure type or landmark variant the real builders (nestkit.js, town.js,
// landmarks.js) do not know, so a new world entry still shows something instead of throwing.
// Its buildProp is superseded by scatter.js and is not exported from index.js.
// Origin is ground level; +z is the piece's front.
import * as THREE from 'three';
import { part, merge, propMaterial, toonMaterial } from '../materials.js';
import { GANGS } from '../../../../shared/nests.js';
import { rgbToHexNum } from '../../../../shared/colors.js';

export const PROP_TYPES = ['pine', 'oak', 'cactus', 'rock', 'bush', 'scrub', 'deadtree', 'stump', 'bones', 'reeds'];

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt, rb, h, seg = 7) => new THREE.CylinderGeometry(rt, rb, h, seg);
const cone = (r, h, seg = 7) => new THREE.ConeGeometry(r, h, seg);
const ico = (r, d = 1) => new THREE.IcosahedronGeometry(r, d);
/** Deterministic lumpiness for rocks and foliage blobs. */
function lump(geo, amt, seed) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = Math.sin(x * 3.1 + seed) * Math.cos(y * 2.7 + seed * 1.3) * Math.sin(z * 3.7 + seed * 0.7);
    const k = 1 + n * amt;
    p.setXYZ(i, x * k, y * k, z * k);
  }
  geo.computeVertexNormals();
  return geo;
}

export function buildProp(type, v = 0) {
  const P = [];
  let sway = 0;
  switch (type) {
    case 'pine': {
      const h = 7 + v * 1.1;
      P.push(part(cyl(0.16, 0.3, h * 0.45, 6), 0x5c4130, [0, h * 0.22, 0]));
      for (let i = 0; i < 4; i++) P.push(part(cone(2.0 - i * 0.38, h * 0.32, 7), 0x2f5a38, [0, h * (0.36 + i * 0.17), 0, 0, i * 0.7, 0], 0x4f8a4a));
      sway = 0.5; break;
    }
    case 'oak': {
      P.push(part(cyl(0.3, 0.45, 3.2, 7), 0x5a4030, [0, 1.6, 0]));
      const blobs = [[0, 4.6, 0, 2.3], [1.4, 4.0, 0.5, 1.6], [-1.3, 4.1, -0.4, 1.7], [0.2, 5.6, -0.6, 1.5]];
      blobs.forEach(([x, y, z, r], i) => P.push(part(lump(ico(r, 1), 0.12, v + i), 0x587a34, [x, y, z], 0x7ea04a)));
      sway = 0.35; break;
    }
    case 'cactus': {
      const h = 2.6 + v * 0.5;
      P.push(part(cyl(0.3, 0.34, h, 8), 0x4f8a52, [0, h / 2, 0], 0x6aa860), part(ico(0.3, 1), 0x6aa860, [0, h, 0]));
      const arm = (side, y, len) => { P.push(part(cyl(0.18, 0.18, 0.8, 6), 0x4f8a52, [side * 0.55, y, 0, 0, 0, Math.PI / 2]), part(cyl(0.18, 0.18, len, 6), 0x5a9a58, [side * 0.92, y + len / 2, 0]), part(ico(0.18, 0), 0x6aa860, [side * 0.92, y + len, 0])); };
      arm(1, h * 0.45, 1.0); if (v !== 1) arm(-1, h * 0.6, 0.7);
      break;
    }
    case 'rock': {
      const g = lump(ico(1, 1), 0.22, v * 2.3 + 1);
      P.push(part(g, 0xffffff, [0, 0.35, 0, 0, v, 0, 1.15, 0.8, 1]));
      if (v > 1) P.push(part(lump(ico(0.5, 0), 0.2, v), 0xf0f0f0, [0.9, 0.15, 0.4]));
      break;
    }
    case 'bush': {
      P.push(part(lump(ico(0.75, 1), 0.15, v), 0xffffff, [0, 0.45, 0, 0, 0, 0, 1.2, 0.8, 1.1]));
      if (v % 2) P.push(part(lump(ico(0.5, 0), 0.15, v + 2), 0xf2f2f2, [0.7, 0.32, 0.2]));
      sway = 0.25; break;
    }
    case 'scrub': {
      for (let i = 0; i < 6; i++) { const a = i * 1.05 + v; P.push(part(cone(0.1, 0.75, 4), 0xffffff, [Math.sin(a) * 0.22, 0.3, Math.cos(a) * 0.22, Math.cos(a) * 0.5, 0, -Math.sin(a) * 0.5])); }
      sway = 0.4; break;
    }
    case 'deadtree': {
      P.push(part(cyl(0.12, 0.26, 3.6, 6), 0x7a6a5a, [0, 1.8, 0, 0, 0, 0.06]));
      [[0.7, 2.6, 0.7, 1.6], [-0.6, 3.1, -0.9, 1.3], [0.2, 3.6, 0.5, 1.0]].forEach(([x, y, rz, len]) => P.push(part(cyl(0.05, 0.1, len, 5), 0x7a6a5a, [x, y, 0, 0, v, rz])));
      break;
    }
    case 'stump': P.push(part(cyl(0.42, 0.52, 0.6, 8), 0x6a5040, [0, 0.3, 0]), part(cyl(0.4, 0.4, 0.03, 8), 0xc9a878, [0, 0.61, 0])); break;
    case 'bones': {
      for (let i = 0; i < 4; i++) P.push(part(new THREE.TorusGeometry(0.5, 0.045, 5, 8, Math.PI), 0xe9e2d0, [0, 0.02, i * 0.32 - 0.5]));
      P.push(part(ico(0.26, 0), 0xe9e2d0, [0, 0.2, 1.0, 0, 0, 0, 0.9, 0.8, 1.3]));
      break;
    }
    case 'reeds': {
      for (let i = 0; i < 9; i++) { const a = i * 2.4 + v, r = 0.15 + (i % 3) * 0.22, h = 1.5 + (i % 4) * 0.3; P.push(part(cone(0.035, h, 4), 0x7d9a4a, [Math.sin(a) * r, h / 2, Math.cos(a) * r]), part(cyl(0.05, 0.05, 0.28, 5), 0x6b4a2c, [Math.sin(a) * r, h * 0.92, Math.cos(a) * r])); }
      sway = 0.8; break;
    }
    default: P.push(part(box(1, 1, 1), 0xff00ff, [0, 0.5, 0]));
  }
  return { geo: merge(P), sway };
}

// ------------------------------------------------------------------------------------
const WOOD = 0x9a6b40, WOOD_D = 0x6b4630, WOOD_L = 0xc49a62, IRON = 0x4a4644, CANVAS = 0xe2d3aa;
const solid = (parts) => { const m = new THREE.Mesh(merge(parts), propMaterial()); m.castShadow = true; m.receiveShadow = true; return m; };

function sign(text, w = 4, color = '#3a2414', bg = '#e9d7a8') {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = bg; x.fillRect(0, 0, 512, 128);
  x.strokeStyle = color; x.lineWidth = 8; x.strokeRect(8, 8, 496, 112);
  x.fillStyle = color; x.font = '700 72px Rye, Georgia, serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(text, 256, 68, 470);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return new THREE.Mesh(new THREE.PlaneGeometry(w, w / 4), new THREE.MeshLambertMaterial({ map: t }));
}

const BUILDING_STYLE = {
  saloon: { wall: 0xb5553a, trim: 0xf0deb0, roof: 0x5a3a2c, label: 'SALOON' },
  store: { wall: 0x7f9a6a, trim: 0xf0deb0, roof: 0x5c4634, label: 'GENERAL STORE' },
  sheriff: { wall: 0xc9a66b, trim: 0x4a3526, roof: 0x4a3a30, label: 'SHERIFF' },
  bank: { wall: 0xd8cdb4, trim: 0x39506b, roof: 0x4f4642, label: 'BANK' },
  stable: { wall: 0x9a6b40, trim: 0x6b4630, roof: 0x6b4034, label: 'LIVERY' },
  barn: { wall: 0xa3382c, trim: 0xf0deb0, roof: 0x4a3a34, label: '' },
  hotel: { wall: 0x5f8a94, trim: 0xf0deb0, roof: 0x4a3a30, label: 'HOTEL' },
  smithy: { wall: 0x6a5a50, trim: 0x2f2a28, roof: 0x3a302c, label: 'SMITHY' },
  hangar: { wall: 0x8a8f94, trim: 0xb5412f, roof: 0x6a6f74, label: 'AIR MAIL' },
};
function building(p) {
  const st = BUILDING_STYLE[p.v] || BUILDING_STYLE.store;
  const { w, d, h } = p;
  const g = new THREE.Group();
  const wallH = h * 0.72;
  const P = [
    part(box(w, wallH, d), st.wall, [0, wallH / 2, 0]),
    part(box(w + 0.3, h - wallH + 1.2, 0.3), st.wall, [0, wallH + (h - wallH + 1.2) / 2 - 0.6, d / 2 - 0.05]), // false front
    part(box(w + 0.6, 0.25, 0.5), st.trim, [0, h + 0.55, d / 2 - 0.05]),
    part(box(w * 0.52, 0.2, d + 0.6), st.roof, [-w * 0.25, wallH + 0.55, 0, 0, 0, 0.32]), part(box(w * 0.52, 0.2, d + 0.6), st.roof, [w * 0.25, wallH + 0.55, 0, 0, 0, -0.32]),
    part(box(w + 0.8, 0.14, 2.6), st.roof, [0, 2.9, d / 2 + 1.3, 0.12]), // porch roof
    part(box(w + 0.8, 0.2, 2.6), WOOD, [0, 0.1, d / 2 + 1.3]), // boardwalk
    part(box(1.2, 2.2, 0.12), WOOD_D, [0, 1.3, d / 2 + 0.03]), // door
  ];
  for (const sx of [-1, 1]) {
    P.push(part(box(0.18, 2.8, 0.18), st.trim, [sx * (w / 2 + 0.2), 1.5, d / 2 + 2.4]));
    P.push(part(box(1.3, 1.3, 0.1), 0x2c3e50, [sx * w * 0.3, 1.7, d / 2 + 0.03]), part(box(1.5, 0.12, 0.16), st.trim, [sx * w * 0.3, 2.42, d / 2 + 0.05]), part(box(1.5, 0.12, 0.16), st.trim, [sx * w * 0.3, 0.98, d / 2 + 0.05]));
    if (h > 7) P.push(part(box(1.1, 1.2, 0.1), 0x2c3e50, [sx * w * 0.3, wallH - 1.1, d / 2 + 0.03]));
  }
  if (p.v === 'hangar') P.push(part(box(w * 0.8, wallH * 0.85, 0.2), 0x3a3f44, [0, wallH * 0.42, d / 2 + 0.06]));
  if (p.v === 'saloon') P.push(part(box(0.5, 1.0, 0.08), 0xc49a62, [-0.3, 1.2, d / 2 + 0.12]), part(box(0.5, 1.0, 0.08), 0xc49a62, [0.3, 1.2, d / 2 + 0.12]));
  g.add(solid(P));
  if (st.label) { const s = sign(st.label, Math.min(w * 0.8, 7)); s.position.set(0, wallH + (h - wallH) / 2 + 0.2, d / 2 + 0.12); g.add(s); }
  return { object: g };
}

function watertower() {
  const P = [part(cyl(2.0, 2.0, 2.6, 12), 0x8a5a3a, [0, 8.2, 0]), part(cone(2.3, 1.2, 12), 0x5a3a2c, [0, 10.1, 0]), part(cyl(2.06, 2.06, 0.12, 12), IRON, [0, 7.6, 0]), part(cyl(2.06, 2.06, 0.12, 12), IRON, [0, 8.8, 0])];
  for (const [x, z] of [[1.4, 1.4], [-1.4, 1.4], [1.4, -1.4], [-1.4, -1.4]]) P.push(part(cyl(0.1, 0.13, 7, 5), WOOD_D, [x * 1.1, 3.5, z * 1.1, z * 0.04, 0, -x * 0.04]));
  P.push(part(box(3.6, 0.1, 0.1), WOOD_D, [0, 3.5, 1.6]), part(box(3.6, 0.1, 0.1), WOOD_D, [0, 3.5, -1.6]), part(box(0.1, 0.1, 3.6), WOOD_D, [1.6, 3.5, 0]), part(box(0.1, 0.1, 3.6), WOOD_D, [-1.6, 3.5, 0]));
  return { object: solid(P) };
}

function landmark(p) {
  const g = new THREE.Group();
  let update = null;
  const RED = 0xa94f2e, RED_L = 0xc8754a;
  switch (p.v) {
    case 'windmill': {
      const P = [];
      for (const [x, z] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) P.push(part(cyl(0.08, 0.12, 11, 5), WOOD_D, [x * 0.9, 5.4, z * 0.9, -z * 0.11, 0, x * 0.11]));
      for (let y = 2; y < 10; y += 2.4) P.push(part(box(2.4 - y * 0.13, 0.08, 0.08), WOOD_D, [0, y, 1.2 - y * 0.085]), part(box(2.4 - y * 0.13, 0.08, 0.08), WOOD_D, [0, y, -1.2 + y * 0.085]), part(box(0.08, 0.08, 2.4 - y * 0.13), WOOD_D, [1.2 - y * 0.085, y, 0]), part(box(0.08, 0.08, 2.4 - y * 0.13), WOOD_D, [-1.2 + y * 0.085, y, 0]));
      P.push(part(box(0.9, 0.5, 0.9), WOOD, [0, 11, 0]), part(box(0.06, 1.2, 2.2), 0xb5412f, [0, 11.2, -1.7]));
      g.add(solid(P));
      const fan = new THREE.Group(); fan.position.set(0, 11.1, 0.6);
      const B = [part(cyl(0.2, 0.2, 0.2, 8), IRON, [0, 0, 0, Math.PI / 2])];
      for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; B.push(part(box(0.42, 2.3, 0.04), 0xd9d2c0, [Math.sin(a) * 1.5, Math.cos(a) * 1.5, 0, 0.25, 0, -a])); }
      fan.add(solid(B)); g.add(fan);
      update = (dt, t) => { fan.rotation.z = t * 0.9 + Math.sin(t * 0.3) * 0.5; };
      break;
    }
    case 'arch': {
      g.add(solid([part(lump(cyl(3.0, 3.6, 12, 8), 0.1, 1), RED, [-7, 6, 0], RED_L), part(lump(cyl(2.8, 3.4, 12, 8), 0.1, 2), RED, [7, 6, 0], RED_L), part(lump(box(19, 3.2, 5), 0.06, 3), RED_L, [0, 12.6, 0]), part(cyl(0.05, 0.05, 3.2, 4), 0xc9b98a, [1.5, 9.5, 0]), part(new THREE.TorusGeometry(0.4, 0.05, 4, 10), 0xc9b98a, [1.5, 7.6, 0])]));
      break;
    }
    case 'sisters': {
      g.add(solid([part(lump(cyl(1.6, 3.2, 26, 7), 0.09, 1), RED, [-6, 13, 2], RED_L), part(lump(cyl(1.8, 3.8, 34, 7), 0.09, 2), RED, [1, 17, -4], RED_L), part(lump(cyl(1.3, 2.8, 22, 7), 0.09, 3), RED, [7, 11, 3], RED_L),
        part(lump(ico(1.9, 1), 0.2, 4), RED_L, [-6, 26.4, 2]), part(lump(ico(2.2, 1), 0.2, 5), RED_L, [1, 34.5, -4]), part(lump(ico(1.6, 1), 0.2, 6), RED_L, [7, 22.3, 3])]));
      break;
    }
    case 'steamboat': {
      const P = [part(box(5.5, 2.2, 15), 0xe6dcc6, [0, 0.4, 0, 0.1, 0, 0.16]), part(box(4.6, 1.8, 9), 0xd9cdb4, [0.3, 2.2, -0.5, 0.1, 0, 0.16]), part(box(3.4, 1.4, 4), 0xcbbfa6, [0.55, 3.7, -1.5, 0.1, 0, 0.16]),
        part(cyl(0.45, 0.45, 4.5, 8), 0x33282a, [0.9, 5.4, 1.2, 0.1, 0, 0.2]), part(cyl(0.45, 0.45, 4.2, 8), 0x33282a, [0.5, 5.2, -0.6, 0.1, 0, 0.2]), part(cyl(0.55, 0.55, 0.3, 8), 0xb5412f, [1.3, 7.4, 1.4, 0.1, 0, 0.2]),
        part(cyl(2.4, 2.4, 4.6, 12), 0xb5412f, [0, 0.9, -8, 0, 0, Math.PI / 2 + 0.16])];
      g.add(solid(P)); const s = sign('THE BELLE', 5); s.position.set(-2.4, 2.4, 2); s.rotation.set(0, -Math.PI / 2, 0.16); g.add(s);
      break;
    }
    case 'prickly': {
      const P = [part(cyl(0.95, 1.2, 8.5, 10), 0x4f8a52, [0, 4.2, 0], 0x74b068), part(ico(0.95, 1), 0x74b068, [0, 8.5, 0])];
      const arm = (side, y, len, z) => P.push(part(cyl(0.5, 0.5, 2.2, 8), 0x4f8a52, [side * 1.5, y, z, 0, 0, Math.PI / 2]), part(cyl(0.48, 0.5, len, 8), 0x5a9a58, [side * 2.5, y + len / 2, z], 0x74b068), part(ico(0.5, 1), 0x74b068, [side * 2.5, y + len, z]));
      arm(1, 3.6, 3.4, 0); arm(-1, 4.8, 2.6, 0.2); arm(1, 6.2, 1.6, -0.3);
      P.push(part(cone(0.5, 0.6, 6), 0xe8476a, [0, 9.6, 0]), part(cone(0.3, 0.4, 6), 0xe8476a, [2.5, 7.6, 0]));
      g.add(solid(P)); break;
    }
    case 'mine': {
      const P = [part(lump(ico(7, 1), 0.14, 3), 0x8b8077, [0, 1.2, -6, 0, 0, 0, 1.3, 0.8, 1]), part(box(0.5, 4.2, 0.5), WOOD_D, [-2, 2.1, -1]), part(box(0.5, 4.2, 0.5), WOOD_D, [2, 2.1, -1]), part(box(5.2, 0.5, 0.6), WOOD_D, [0, 4.3, -1]),
        part(box(3.4, 3.8, 0.3), 0x14100e, [0, 1.9, -1.4]), part(box(0.12, 0.08, 9), IRON, [-0.6, 0.06, 3]), part(box(0.12, 0.08, 9), IRON, [0.6, 0.06, 3])];
      for (let i = 0; i < 7; i++) P.push(part(box(1.8, 0.07, 0.22), WOOD_D, [0, 0.03, -0.8 + i * 1.3]));
      P.push(part(box(1.5, 0.9, 2.0), 0x5a4a44, [0, 0.85, 5]), part(cyl(0.3, 0.3, 0.12, 8), IRON, [0.75, 0.32, 4.4, 0, 0, Math.PI / 2]), part(cyl(0.3, 0.3, 0.12, 8), IRON, [-0.75, 0.32, 4.4, 0, 0, Math.PI / 2]), part(cyl(0.3, 0.3, 0.12, 8), IRON, [0.75, 0.32, 5.6, 0, 0, Math.PI / 2]), part(cyl(0.3, 0.3, 0.12, 8), IRON, [-0.75, 0.32, 5.6, 0, 0, Math.PI / 2]));
      g.add(solid(P)); const s = sign('LUCKY EGG MINE', 4.5, '#e9d7a8', '#3a2414'); s.position.set(0, 5.1, -0.6); g.add(s);
      break;
    }
    case 'hollow': {
      const P = [part(lump(cyl(2.2, 3.4, 12, 9), 0.1, 2), 0x6a5a4c, [0, 6, 0], 0x8a7a66), part(box(1.9, 3.2, 1.2), 0x1a1412, [0, 1.6, 3.0]),
        part(cyl(0.4, 0.8, 6, 6), 0x6a5a4c, [2.6, 11.5, 0, 0, 0, -0.8]), part(cyl(0.35, 0.7, 5, 6), 0x6a5a4c, [-2.4, 12.5, 0.5, 0.2, 0, 0.7]), part(cyl(0.3, 0.6, 4, 6), 0x6a5a4c, [0.4, 13.5, -1.8, -0.6, 0, 0.1])];
      g.add(solid(P)); break;
    }
    case 'lookout': {
      const P = [];
      for (const [x, z] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) P.push(part(cyl(0.12, 0.15, 9, 5), WOOD_D, [x * 1.7, 4.5, z * 1.7]));
      P.push(part(box(4.4, 0.2, 4.4), WOOD, [0, 9, 0]), part(box(4.4, 0.9, 0.1), WOOD, [0, 9.6, 2.15]), part(box(4.4, 0.9, 0.1), WOOD, [0, 9.6, -2.15]), part(box(0.1, 0.9, 4.4), WOOD, [2.15, 9.6, 0]), part(box(0.1, 0.9, 4.4), WOOD, [-2.15, 9.6, 0]),
        part(cone(3.6, 1.6, 4), 0x6b4034, [0, 12.2, 0, 0, Math.PI / 4]));
      for (const [x, z] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) P.push(part(cyl(0.07, 0.07, 2.4, 5), WOOD_D, [x * 2, 10.3, z * 2]));
      for (let i = 0; i < 14; i++) P.push(part(box(0.9, 0.07, 0.18), WOOD_L, [0, 0.4 + i * 0.62, 1.82]));
      P.push(part(box(0.08, 9, 0.08), WOOD_D, [0.45, 4.5, 1.82]), part(box(0.08, 9, 0.08), WOOD_D, [-0.45, 4.5, 1.82]));
      g.add(solid(P)); break;
    }
    default: g.add(solid([part(box(2, 4, 2), 0xff00ff, [0, 2, 0])]));
  }
  return { object: g, update };
}

function cover(p) {
  const acc = rgbToHexNum((GANGS[p.gang] || GANGS.magpie).accent);
  const P = [];
  switch (p.v) {
    case 'scrap': P.push(part(lump(ico(1.6, 1), 0.3, 4), 0x7a6a5e, [0, 0.9, 0, 0, 0, 0, 1.1, 0.75, 1.1]), part(box(1.6, 0.08, 1.1), 0x3f6fa8, [0.3, 1.75, 0.1, 0.3, 0.4, 0.2]), part(cyl(0.5, 0.5, 0.12, 10), 0xc9c2b0, [-0.9, 1.2, 0.9, 1.1, 0, 0.3]), part(box(0.2, 2.2, 0.2), IRON, [1.0, 1.1, -0.8, 0.2, 0, -0.3]), part(ico(0.22, 0), acc, [0.2, 2.0, 0.5])); break;
    case 'wagon': P.push(part(box(4.4, 1.0, 2.2), WOOD, [0, 1.3, 0]), part(box(4.5, 0.12, 2.3), WOOD_D, [0, 0.8, 0]), part(new THREE.CylinderGeometry(1.15, 1.15, 4.2, 10, 1, false, 0, Math.PI), CANVAS, [0, 1.8, 0, 0, 0, Math.PI / 2])); for (const [x, z] of [[1.5, 1.2], [-1.5, 1.2], [1.5, -1.2], [-1.5, -1.2]]) P.push(part(cyl(0.7, 0.7, 0.14, 12), WOOD_D, [x, 0.7, z, Math.PI / 2])); break;
    case 'crates': P.push(part(box(1.3, 1.1, 1.3), WOOD, [-0.6, 0.55, -0.5]), part(box(1.2, 1.0, 1.2), WOOD_L, [0.65, 0.5, 0.5, 0, 0.3]), part(box(1.1, 1.0, 1.1), WOOD, [-0.3, 1.6, -0.2, 0, 0.5]), part(box(1.34, 0.12, 0.12), WOOD_D, [-0.6, 1.0, 0.16])); break;
    case 'barrels': for (const [x, z, h] of [[0, 0, 1.5], [0.85, 0.4, 1.3], [-0.5, 0.8, 1.4]]) P.push(part(cyl(0.48, 0.42, h, 10), WOOD, [x, h / 2, z]), part(cyl(0.5, 0.5, 0.08, 10), IRON, [x, h * 0.3, z]), part(cyl(0.5, 0.5, 0.08, 10), IRON, [x, h * 0.75, z])); break;
    case 'fence': P.push(part(box(6.4, 0.14, 0.1), WOOD_L, [0, 0.95, 0]), part(box(6.4, 0.14, 0.1), WOOD_L, [0, 0.5, 0])); for (let i = -3; i <= 3; i += 1.5) P.push(part(box(0.16, 1.2, 0.16), WOOD_D, [i, 0.6, 0])); break;
    case 'boulder': P.push(part(lump(ico(2.0, 1), 0.2, 7), 0x8a6a5e, [0, 1.2, 0, 0, 0, 0, 1.05, 1.25, 1], 0xb08a70)); break;
    case 'ribcage': for (let i = 0; i < 5; i++) P.push(part(new THREE.TorusGeometry(1.4 - Math.abs(i - 2) * 0.15, 0.1, 5, 10, Math.PI), 0xe9e2d0, [0, 0.05, (i - 2) * 0.7])); P.push(part(cyl(0.12, 0.12, 3.6, 6), 0xe9e2d0, [0, 1.45, 0, Math.PI / 2])); break;
    case 'tent': P.push(part(new THREE.CylinderGeometry(0.02, 2.0, 2.6, 4, 1), CANVAS, [0, 1.3, 0, 0, Math.PI / 4, 0, 1, 1, 0.8]), part(box(0.5, 1.3, 0.05), 0x2a2018, [0, 0.65, 1.15]), part(ico(0.16, 0), acc, [0, 2.7, 0])); break;
    case 'cart': P.push(part(box(3.6, 0.8, 1.9), WOOD, [0, 1.0, 0]), part(box(1.8, 0.1, 0.1), WOOD_D, [2.6, 0.7, 0.5, 0, 0, -0.25]), part(box(1.8, 0.1, 0.1), WOOD_D, [2.6, 0.7, -0.5, 0, 0, -0.25])); for (const z of [1.05, -1.05]) P.push(part(cyl(0.6, 0.6, 0.12, 12), WOOD_D, [-0.3, 0.6, z, Math.PI / 2])); break;
    case 'reedbed': for (let i = 0; i < 26; i++) { const a = i * 2.4, r = 0.3 + (i % 7) * 0.33, h = 1.9 + (i % 4) * 0.25; P.push(part(cone(0.06, h, 4), 0x77984a, [Math.sin(a) * r, h / 2, Math.cos(a) * r], 0x9ab860)); if (i % 3 === 0) P.push(part(cyl(0.07, 0.07, 0.35, 5), 0x6b4a2c, [Math.sin(a) * r, h * 0.9, Math.cos(a) * r])); } break;
    case 'boat': P.push(part(box(4.6, 0.7, 1.6), WOOD, [0, 0.55, 0, 0, 0, 0.12]), part(box(4.2, 0.1, 1.2), WOOD_D, [0, 0.95, 0, 0, 0, 0.12]), part(cone(0.8, 1.2, 4), WOOD, [2.7, 0.9, 0, 0, Math.PI / 4, -Math.PI / 2 + 0.12]), part(box(0.1, 1.6, 0.1), WOOD_L, [-0.4, 1.4, 0.5, 0.4])); break;
    case 'logs': for (const [y, z] of [[0.45, -0.5], [0.45, 0.5], [1.2, 0]]) P.push(part(cyl(0.45, 0.45, 4.4, 8), 0x7a5a40, [0, y, z, 0, 0, Math.PI / 2]), part(cyl(0.38, 0.38, 4.44, 8), 0xc9a878, [0, y, z, 0, 0, Math.PI / 2])); break;
    case 'hut': P.push(part(box(4.2, 2.2, 3.8), WOOD, [0, 1.1, 0]), part(cone(3.6, 1.6, 4), 0x9a8a4a, [0, 3.0, 0, 0, Math.PI / 4]), part(box(1.0, 1.7, 0.1), 0x2a2018, [0, 0.85, 1.92])); for (const [x, z] of [[1.9, 1.7], [-1.9, 1.7], [1.9, -1.7], [-1.9, -1.7]]) P.push(part(cyl(0.1, 0.1, 0.5, 5), WOOD_D, [x, -0.1, z])); break;
    case 'pillar': P.push(part(lump(cyl(1.3, 1.6, 6, 8), 0.08, 2), 0x4a4648, [0, 3, 0], 0x6a6466), part(cyl(1.5, 1.5, 0.3, 8), 0xd9b24a, [0, 6.1, 0]), part(cone(0.5, 0.9, 5), 0xd3312b, [0, 6.7, 0])); break;
    default: P.push(part(box(2, 2, 2), 0xff00ff, [0, 1, 0]));
  }
  return { object: solid(P) };
}

function nestBowl(r, h, col, lining) {
  const P = [part(new THREE.TorusGeometry(r, h * 0.55, 6, 14), col, [0, h * 0.5, 0, Math.PI / 2]), part(cyl(r, r * 0.9, 0.12, 14), lining, [0, 0.08, 0])];
  for (let i = 0; i < 16; i++) { const a = i * 1.9; P.push(part(cyl(0.03, 0.03, r * 0.9, 4), 0x5a4030, [Math.sin(a) * r, h * 0.6 + (i % 3) * 0.06, Math.cos(a) * r, 0.3 * Math.sin(i), a, Math.PI / 2])); }
  return P;
}

export function buildStructure(p) {
  const gang = GANGS[p.gang] || GANGS.magpie;
  const acc = rgbToHexNum(gang.accent);
  switch (p.t) {
    case 'building': return building(p);
    case 'watertower': return watertower();
    case 'landmark': return landmark(p);
    case 'cover': return cover(p);
    case 'perch': return { object: solid([part(cyl(0.12, 0.16, 2.1, 6), WOOD_D, [0, 1.05, 0]), part(box(1.3, 0.12, 0.14), WOOD_D, [0, 2.1, 0]), part(box(0.5, 0.3, 0.04), acc, [0, 1.6, 0.12])]) };
    case 'hoard': {
      if (p.final) return { object: solid([part(cyl(2.6, 3.0, 0.5, 12), 0x4a4648, [0, 0.25, 0]), part(cyl(1.6, 2.0, 0.5, 12), 0x6a6466, [0, 0.75, 0]), part(cyl(0.7, 0.9, 0.5, 10), 0xd9b24a, [0, 1.2, 0]), ...nestBowl(0.6, 0.3, 0xd9b24a, 0xe9cf7a).map((g) => g.translate(0, 1.2, 0))]) };
      const P = nestBowl(1.75, 0.6, 0x7a5a3a, 0xc9b070);
      P.push(part(ico(0.14, 0), acc, [1.5, 0.95, 0.4]), part(ico(0.1, 0), acc, [-1.3, 0.9, -0.9]));
      return { object: solid(P) };
    }
    case 'clutch': return { object: solid(nestBowl(0.75, 0.3, 0x7a5a3a, 0xc9b070)) };
    case 'hitch': return { object: solid([part(box(0.16, 1.2, 0.16), WOOD_D, [-1.4, 0.6, 3.2]), part(box(0.16, 1.2, 0.16), WOOD_D, [1.4, 0.6, 3.2]), part(box(3.2, 0.14, 0.14), WOOD, [0, 1.1, 3.2])]) };
    case 'camp': {
      const g = new THREE.Group();
      const P = [];
      for (let i = 0; i < 9; i++) { const a = (i / 9) * Math.PI * 2; P.push(part(lump(ico(0.26, 0), 0.2, i), 0x8b8077, [Math.sin(a) * 0.95, 0.14, Math.cos(a) * 0.95])); }
      for (let i = 0; i < 4; i++) P.push(part(cyl(0.09, 0.09, 1.2, 6), 0x4a3526, [0, 0.3, 0, 1.0, i * 0.8, 0]));
      for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2 + 0.4; P.push(part(cyl(0.28, 0.28, 2.6, 8), 0x7a5a40, [Math.sin(a) * 4.4, 0.28, Math.cos(a) * 4.4, 0, a, Math.PI / 2])); }
      g.add(solid(P));
      // the fire itself: three flickering tongues and a light, lit only while the posse camps here
      const fire = new THREE.Group(); fire.visible = false;
      const fm = new THREE.MeshBasicMaterial({ color: 0xffa530, transparent: true, opacity: 0.92, fog: false });
      const fm2 = new THREE.MeshBasicMaterial({ color: 0xffe27a, transparent: true, opacity: 0.95, fog: false });
      const flames = [0, 1, 2].map((i) => { const f = new THREE.Mesh(cone(0.36 - i * 0.07, 1.1 - i * 0.15, 6), i === 2 ? fm2 : fm); f.position.set(Math.sin(i * 2.1) * 0.16, 0.6, Math.cos(i * 2.1) * 0.16); fire.add(f); return f; });
      const light = new THREE.PointLight(0xff9a40, 0, 34, 1.6); light.position.set(0, 1.3, 0); fire.add(light);
      g.add(fire);
      g.userData.setLit = (on) => { fire.visible = on; };
      return {
        object: g,
        update: (dt, t) => {
          if (!fire.visible) return;
          flames.forEach((f, i) => { const k = 0.85 + Math.sin(t * (9 + i * 2.3) + i) * 0.16 + Math.sin(t * 23 + i * 5) * 0.07; f.scale.set(1, k, 1); f.position.y = 0.2 + 0.5 * k; f.rotation.y = t * (1 + i); });
          light.intensity = 46 + Math.sin(t * 11) * 6 + Math.sin(t * 27) * 4;
        },
      };
    }
    default: return { object: solid([part(box(1, 1, 1), 0xff00ff, [0, 0.5, 0])]) };
  }
}
export { toonMaterial };
