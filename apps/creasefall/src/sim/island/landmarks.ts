import { hypot } from '../../core/math.ts';
import type { LevelBuilder } from '../builder.ts';
import { islandHeight } from './ground.ts';
import { CORRUGATE, HARBOR, HILLS, INDEX, LANTERNS, LIGHTHOUSE, MARSH, ORCHARD, QUARRY, TERRACES } from './plan.ts';
import { crates, house, pencil, shed } from './parts.ts';

const PI = Math.PI;

/** Ground height under a point of the builder's current frame, measured from the frame itself. */
const under = (b: LevelBuilder, x: number, z: number): number => { const [wx, wz] = b.world(x, z); return islandHeight(wx, wz) - b.height; };

/** The lamp everyone is thrown from. Smooth sides and a steep cap: nobody camps up here. */
export function lighthouse(b: LevelBuilder): void {
  const y = LIGHTHOUSE.rock;
  b.at(LIGHTHOUSE.x, y, LIGHTHOUSE.z, 0, () => {
    b.cylinder('base', 0, -1.6, 0, 19, 2.1, { tint: 0 });
    b.cylinder('base', 0, 0.5, 0, 15.5, 0.7, { tint: 1 });
    const rings: Array<[number, number]> = [[11, 20], [10, 20], [9, 19], [8.1, 18], [7.3, 16]];
    let at = 1.2;
    rings.forEach(([d, h], i) => { b.cylinder('tower', 0, at, 0, d, h, { tint: i % 2 }); at += h; });
    b.cylinder('tower', 0, at, 0, 10.4, 1.1, { tint: 2 });
    b.cylinder('lantern', 0, at + 1.1, 0, 6.4, 7.6, { tint: 0 });
    b.cylinder('tower', 0, at + 8.7, 0, 9.2, 0.8, { tint: 2 });
    // The keeper left something at the foot of the stairs.
    b.at(0, 0, 11.6, 0, () => { b.box('floor', 0, -1.4, 0, 6, 1.5, 5, { tint: 1 }); shed(b, 5, 4, 1); b.loot(-1, 0.12, -1, true); b.loot(1.2, 0.12, 0.4); });
    crates(b, -9.5, 5, 3, 2);
    b.loot(10.8, 0.1, -4); b.loot(-7.5, 0.1, -9.5);
  });
}

/** Quirk: pleated roofs are springs. */
export function harbor(b: LevelBuilder): void {
  const y = HARBOR.quay;
  b.at(HARBOR.x, y, HARBOR.z, HARBOR.ry, () => {
    // Three long warehouses stand with their gates to the water.
    for (const [i, x] of [-46, -20, 24].entries()) {
      b.at(x, 0, 6 + (i % 2) * 3, 0, () => {
        const w = 13, d = 22, h = 5.4, open = [{ from: w / 2 - 2.2, to: w / 2 + 2.2, bottom: 0, top: 3.6 }];
        b.box('floor', 0, -1.2, 0, w + 0.6, 1.26, d + 0.6, { tint: 2 });
        b.wall('flute', -w / 2, d / 2, w / 2, d / 2, 0, h, 0.3, open, { tint: i });
        b.wall('flute', -w / 2, -d / 2, w / 2, -d / 2, 0, h, 0.3, [{ from: 2, to: 4.4, bottom: 0, top: 2.5 }], { tint: i });
        for (const s of [-1, 1]) b.wall('flute', (s * w) / 2, -d / 2, (s * w) / 2, d / 2, 0, h, 0.3, [{ from: 4, to: 7, bottom: 2.8, top: 4 }, { from: 14, to: 17, bottom: 2.8, top: 4 }], { tint: i });
        b.box('pleat', 0, h, 0, w + 1.4, 0.4, d + 1.4, { tint: i });
        // A loading floor inside, one hop up from the crates.
        b.box('plank', -3.6, 2.5, -6.6, 5.4, 0.2, 8.2, { tint: 0 });
        b.wedge('plank', 1.2, 0, -8.6, 1.8, 2.7, 4.2, { ry: PI / 2, tint: 0 });
        crates(b, 3.6, 4, 4, i * 3 + 1);
        b.box('stack', -4, 0, 3.5, 2.4, 1.3, 1.8, { tint: i });
        b.loot(-4.2, 2.72, -9, true, 0.3); b.loot(-2, 0.08, -3); b.loot(4, 0.08, -8.5); b.loot(-1.4, 0.08, 8);
      });
    }
    // The harbour master's house looks over all of it.
    b.at(2, 0, -2, 0, () => house(b, { w: 8, d: 8, storeys: 3, roof: 'pleat', roofTint: 1, tint: 1, loot: 1, envelope: true, back: true }));
    b.at(50, 0, 2, -0.1, () => house(b, { w: 8, d: 7.5, storeys: 2, roof: 'pleat', roofTint: 2, tint: 2, loot: 1, envelope: true }));
    b.at(-22, 0, -30, 0.2, () => house(b, { w: 9, d: 7.5, roof: 'pitch', roofTint: 0, tint: 0, loot: 2, back: true }));
    b.at(20, 0, -32, -0.15, () => house(b, { w: 8, d: 7.5, storeys: 2, roof: 'pleat', roofTint: 0, tint: 1, loot: 1, envelope: true }));
    b.at(-56, 0, -26, 0.4, () => house(b, { w: 7.5, d: 7, roof: 'pleat', roofTint: 2, tint: 2, loot: 1 }));
    // Jetties with boats between them.
    for (const [i, x] of [-34, 2, 38].entries()) {
      const l = 30 + i * 5;
      b.box('plank', x, -0.45, 44 + l / 2, 3.4, 0.4, l, { tint: 0 });
      for (let k = 0; k < 4; k++) for (const s of [-1, 1]) b.cylinder('pencil', x + s * 1.6, -9, 48 + (k * (l - 6)) / 3, 0.42, 9.6, { tint: (k + i) % 3 });
      crates(b, x - 0.4, 44 + l - 3, 2, i + 4);
      b.loot(x + 0.8, 0.02, 44 + l - 6, i === 1);
    }
    for (const [i, [x, z, ry]] of ([[-17, 62, 0.2], [19, 66, -0.3], [56, 58, 0.5], [-52, 60, -0.2]] as const).entries()) {
      b.prop('boat', x, -y - 0.35, z, ry, 1.5, i);
      b.at(x, -y - 0.35, z, ry, () => { b.box('hidden', 0, 0, 0, 3.4, 1.25, 9.2, { surface: 'paper' }); b.loot(0, 1.3, 2.6); });
    }
    // The crane: a mast, an arm out over the water, and a load to stand on.
    b.box('post', 33, 0, 36, 1.2, 13, 1.2, { tint: 1 });
    b.box('ruler', 33, 12.6, 46, 1, 0.8, 24, { tint: 0 });
    b.box('crate', 33, 5, 55, 2.4, 2.2, 2.4, { tint: 1 });
    b.box('post', 33, 7.2, 55, 0.12, 5.6, 0.12, { tint: 0 });
    for (const [x, z, n] of [[-34, 34, 3], [-8, 30, 4], [12, 36, 2], [48, 30, 3], [-60, 28, 3], [6, -20, 2], [40, -18, 3]] as const) crates(b, x, z, n, Math.abs(x));
    for (const [x, z] of [[-2, 38], [44, 38], [-44, 38], [-36, -14]] as const) b.box('stack', x, 0, z, 2.6, 1.15, 1.7, { tint: Math.abs(z) % 6, ry: x * 0.07 });
  });
}

/** Quirk: two rims look down on one floor, and the drawers are the ladders. */
export function theIndex(b: LevelBuilder): void {
  const { floor, half, rim } = INDEX;
  b.at(INDEX.x, floor, INDEX.z, INDEX.ry, () => {
    const lift = rim - floor;
    for (const side of [-1, 1]) {
      const gully = side > 0 ? -22 : 24;
      let n = 0;
      for (let v = -62; v <= 62; v += 12.4) {
        n++;
        if (Math.abs(v - gully) < 9) continue;
        const tall = lift + [0.6, 4.4, 1.6, 7.2, 2.8, 5.2][(n + (side > 0 ? 0 : 3)) % 6]!, w = 10.6, deep = 9;
        b.at(side * (half + deep / 2), 0, v, (side * -PI) / 2, () => {
          // Here local +Z faces the canyon.
          b.box('cabinet', 0, -1, 0, w, tall + 1, deep, { tint: (n + side + 1) % 3 });
          const rows = Math.floor((tall - 0.8) / 2.15);
          for (let r = 0; r < rows; r++) {
            const out = [2.6, 1.7, 3.2, 1.9][(r + n) % 4]!, x = (((r + n) % 2 ? 1 : -1) * w) / 4;
            // Every other drawer stands open, always within reach of the one below.
            b.box('drawer', x, 0.6 + r * 2.1, deep / 2 + out / 2, w / 2 - 0.7, 1.5, out, { tint: (r + n) % 3 });
            if ((r * 3 + n) % 4 === 1) b.loot(x, 2.14 + r * 2.1, deep / 2 + out / 2, (r + n) % 2 === 0);
          }
          if (n % 3 === 0) b.loot(0, tall + 0.02, 0.8, true);
          if (n % 3 === 1) b.box('stack', -2.2, tall, -1.6, 2.4, 1.2, 1.8, { tint: n % 6 });
        });
      }
    }
    // Rulers laid from rim to rim.
    for (const [v, y] of [[-3, lift + 1.7], [44, lift + 3], [-46, lift + 2.6]] as const) { b.box('ruler', 0, y, v, 2.6, 0.24, half * 2 + 9, { ry: PI / 2, tint: 0 }); b.box('eraser', 4, y + 0.24, v - 0.5, 1.4, 0.9, 1, { tint: 0 }); }
    // The floor: fallen cards, boxes, and an archive in the middle.
    b.at(0, 0, 6, PI / 2, () => house(b, { w: 9, d: 8, storeys: 2, roof: 'flat', up: true, wall: 'card', tint: 1, loot: 2, envelope: true, back: true }));
    for (const [x, z, ry] of [[-7, -34, 0.3], [6.5, -44, -0.4], [-6, 34, 0.8], [7, 40, 0.1], [2, -58, 0.5], [-3, 60, -0.3]] as const) { b.box('stack', x, 0, z, 3.4, 1.35, 2.1, { ry, tint: Math.abs(z) % 6 }); b.loot(x + 2.4, 0.05, z + 0.8); }
    for (const [x, z] of [[-4, -20], [4, 22], [-8, 52], [8, -10]] as const) crates(b, x, z, 3, Math.abs(z));
    // Reading huts on the tables behind the cabinets.
    for (const [x, z, ry] of [[40, 30, -PI / 2], [-40, -34, PI / 2]] as const) b.at(x, under(b, x, z), z, ry, () => house(b, { w: 8, d: 7.5, storeys: 2, roof: 'pitch', roofTint: 1, tint: 0, loot: 1, envelope: true, back: true, deep: 3 }));
    for (const [x, z] of [[34, -48], [-36, 12], [44, -6], [-46, 46]] as const) { const h = under(b, x, z); b.box('envelope', x, h - 0.4, z, 5, 2, 0.45, { ry: x * 0.1, tint: 1 }); b.loot(x + 1, h + 0.05, z + 1.6); }
  });
}

/** Quirk: dry grass under paper blossom. The whole orchard is a fuse. */
export function orchard(b: LevelBuilder): void {
  b.at(ORCHARD.x, 0, ORCHARD.z, ORCHARD.ry, () => {
    let n = 0;
    for (let row = 0; row < 6; row++) for (let col = 0; col < 7; col++) {
      const x = -42 + col * 14, z = -44 + row * 17.4 + (col % 2) * 3;
      if ((row === 2 && col > 1 && col < 5) || (row === 4 && col === 1) || (row === 0 && col === 5)) continue;
      const s = 1.25 + ((n * 37) % 10) * 0.05, y = under(b, x, z);
      b.prop('blossom', x, y - 0.1, z, n * 1.7, s, n % 3);
      b.cylinder('hidden', x, y - 1, z, 0.62 * s, 4.4 * s, {});
      if (n % 5 === 2) b.loot(x + 1.4, y + 0.03, z + 1.2);
      n++;
    }
    // The barn, two pickers' huts, and baskets under the trees.
    const put = (x: number, z: number, ry: number, go: () => void): void => b.at(x, under(b, x, z) + 0.12, z, ry, go);
    put(0, -9, 0, () => {
      const w = 18, d = 12, h = 5.2;
      b.box('floor', 0, -1.6, 0, w + 0.5, 1.6, d + 0.5, { tint: 1 });
      b.wall('wall', -w / 2, d / 2, w / 2, d / 2, 0, h, 0.3, [{ from: 6.6, to: 11.4, bottom: 0, top: 3.8 }], { tint: 1 });
      b.wall('wall', -w / 2, -d / 2, w / 2, -d / 2, 0, h, 0.3, [{ from: 2, to: 4.4, bottom: 0, top: 2.5 }, { from: 12, to: 14.4, bottom: 0, top: 2.5 }], { tint: 1 });
      for (const s of [-1, 1]) b.wall('wall', (s * w) / 2, -d / 2, (s * w) / 2, d / 2, 0, h, 0.3, [{ from: 4.8, to: 7.2, bottom: 3.4, top: 4.7 }], { tint: 1 });
      b.at(0, h, 0, 0, () => { for (const s of [-1, 1]) { const half = d / 2 + 0.6, rise = half * 0.62; b.box('roof', 0, rise / 2 - 0.18, (s * half) / 2, w + 1, 0.18, hypot(half, rise) + 0.1, { rx: s * Math.atan2(rise, half), tint: 0 }); for (const e of [-1, 1]) b.wedge('wall', e * (w / 2 - 0.12), 0, (s * d) / 4, 0.24, (rise * d) / 2 / half - 0.12, d / 2, { ry: s < 0 ? PI : 0, tint: 1 }); } });
      // The hayloft along the back.
      b.box('plank', 0, 2.7, -4, w - 0.6, 0.2, 3.6, { tint: 0 });
      b.wedge('plank', -6.8, 0, 0.35, 1.8, 2.9, 5.1, { tint: 0 });
      b.loot(6.6, 2.92, -4.4, true); b.loot(1, 2.92, -4.2); b.loot(5, 0.03, 2.5); b.loot(-3, 0.03, -3); b.loot(7.4, 0.03, -4);
      crates(b, 6, -1, 3, 5);
    });
    put(-28, 27, 0.5, () => house(b, { w: 7.5, d: 7, tint: 2, roofTint: 2, loot: 2, back: true, deep: 2 }));
    put(28, -36, -0.3, () => house(b, { w: 8, d: 7.5, storeys: 2, tint: 0, roofTint: 0, loot: 1, envelope: true, deep: 2 }));
    put(36, 32, 0.9, () => { shed(b, 6, 4.5, 2); b.loot(0, 0.05, -1, true); b.loot(1.7, 0.05, 0.4); });
    for (const [x, z] of [[-14, 6], [18, 8], [-36, -30], [4, 40], [44, 4], [-8, -40]] as const) put(x, z, x, () => { crates(b, 0, 0, 3, Math.abs(x)); b.loot(-1.6, 0, 0.6); });
  });
}

/** Quirk: thick pads drink the ink around them, so the marsh keeps dry spots long after it floods. */
export function marsh(b: LevelBuilder): void {
  b.at(MARSH.x, 0, MARSH.z, 0, () => {
    const pads: Array<[number, number, number]> = [[0, 0, 14], [-24, -20, 11], [22, -26, 10], [34, 6, 11], [20, 34, 12], [-14, 32, 10], [-38, 12, 11], [2, -46, 10], [-46, -14, 8]];
    pads.forEach(([x, z, d], i) => {
      b.cylinder('pad', x, -1.4, z, d, 3.1, { tint: i % 3 });
      if (i % 2) b.loot(x + 1.5, 1.72, z - 1); else if (i) b.loot(x - 1, 1.72, z + 1, i % 4 === 0);
    });
    // Boardwalks from pad to pad.
    const walk = (i: number, j: number): void => {
      const [ax, az, ad] = pads[i]!, [bx, bz, bd] = pads[j]!, l = hypot(bx - ax, bz - az), ry = Math.atan2(bx - ax, bz - az);
      const gap = l - ad / 2 - bd / 2 + 1.4, k = (ad / 2 - 0.7 + gap / 2) / l;
      b.box('plank', ax + (bx - ax) * k, 1.42, az + (bz - az) * k, 2.2, 0.2, gap, { ry, tint: 0 });
    };
    for (const [i, j] of [[0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [1, 8], [5, 6], [2, 7], [1, 7], [6, 8]] as const) walk(i, j);
    // Huts on stilts, with a ramp each.
    for (const [x, z, ry, e] of [[0, 0, 0.4, 1], [-24, 58, 2.6, 0], [46, -34, -0.8, 1], [-40, 40, 1.9, 1], [50, 34, -1.8, 0]] as const) {
      b.at(x, x === 0 ? 1.7 : 1.1, z, ry, () => {
        if (x !== 0) { b.box('plank', 0, 1.6, 0, 10, 0.24, 9.4, { tint: 1 }); for (const [px, pz] of [[-4.4, -4], [4.4, -4], [-4.4, 4], [4.4, 4]] as const) b.cylinder('pencil', px, -4, pz, 0.5, 5.7, { tint: 1 }); b.wedge('plank', 0, -0.6, 7.2, 2.4, 2.42, 5.2, { tint: 1 }); }
        b.at(0, x === 0 ? 0 : 1.86, -0.6, 0, () => house(b, { w: 7, d: 7, roof: x === 0 ? 'flat' : 'pitch', roofTint: 2, tint: 2, loot: 2, envelope: e === 1, deep: 0.1, back: x === 0 }));
      });
    }
    for (let i = 0; i < 96; i++) {
      const a = i * 2.399, r = 8 + Math.sqrt(i) * 5.9, x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (pads.some(([px, pz, d]) => hypot(px - x, pz - z) < d / 2 + 0.8)) continue;
      const y = under(b, x, z);
      if (y > -1.6 && y < 2.2) b.prop('reed', x, y - 0.1, z, i, 0.9 + (i % 5) * 0.12, i % 3);
    }
    for (const [x, z] of [[12, 14], [-12, -34], [-30, -2], [30, -14]] as const) { const y = Math.max(0.2, under(b, x, z)); b.box('eraser', x, y - 0.8, z, 3, 2.1, 1.5, { ry: x * 0.2, tint: x > 0 ? 0 : 1 }); b.loot(x + 1.6, y + 0.1, z + 1.8); }
  });
}

/** Quirk: the great lanterns warm the air, and warm air carries a plane. */
export function lanternRow(b: LevelBuilder): void {
  b.at(LANTERNS.x, LANTERNS.street, LANTERNS.z, LANTERNS.ry, () => {
    const lots: Array<[number, number, number]> = [[-1, -33, 2], [-1, -12, 3], [-1, 10, 2], [-1, 32, 3], [1, -28, 3], [1, -6, 2], [1, 17, 3], [1, 37, 2]];
    lots.forEach(([side, z, storeys], i) => b.at(side * 13, 0.1, z, (side * -PI) / 2, () => house(b, { w: 9, d: 8.5, storeys, roof: 'flat', up: true, wall: 'lantern', tint: i % 3, loot: 1, envelope: i % 2 === 0, back: i % 3 === 0 })));
    for (const [z, d] of [[-22, 3.4], [2, 4.4], [26, 3.4]] as const) {
      b.cylinder('lantern', 0, -0.4, z, d, d * 0.95, { tint: 1 });
      b.heat(0, d * 0.9, z, 5.5, 34);
      b.loot(d / 2 + 1.2, 0.05, z + 0.6); b.loot(-d / 2 - 1.2, 0.05, z - 0.8);
    }
    // Strings of small lanterns from house to house.
    for (const [z, y] of [[-30, 5.6], [-10, 6], [13, 6.2], [34, 5.8]] as const) b.prop('string', 0, y, z, 0, 1, Math.abs(z) % 3);
    b.at(0, 0, -44, 0, () => { b.box('post', -6, 0, 0, 0.7, 7, 0.7, { tint: 1 }); b.box('post', 6, 0, 0, 0.7, 7, 0.7, { tint: 1 }); b.box('roof', 0, 6.4, 0, 16, 0.5, 2.2, { tint: 1 }); b.box('roof', 0, 5.2, 0, 13, 0.4, 0.8, { tint: 0 }); });
    for (const [x, z] of [[6, -40], [-6, 0], [6.5, 6], [-6, 22], [6, 44]] as const) { b.box('counter', x, 0, z, 2.6, 1.05, 1, { ry: PI / 2, tint: Math.round(Math.abs(x)) % 3 }); b.loot(x, 1.08, z); }
    for (const [x, z] of [[-24, -22], [25, 6], [-25, 22]] as const) b.at(x, under(b, x, z), z, 0, () => { crates(b, 0, 0, 3, Math.abs(z)); b.loot(1.8, 0.1, 1.8); });
  });
}

/** Quirk: foil does not burn, and the pit is the first place the ink comes up. */
export function quarry(b: LevelBuilder): void {
  const Q = QUARRY;
  /** A staple driven into the rock: two legs and a crown, `span` wide. */
  const staple = (x: number, y: number, z: number, span: number, h: number, ry: number, t = 1.5): void => b.at(x, y, z, ry, () => {
    for (const s of [-1, 1]) b.box('staple', s * (span / 2 - t / 2), -3, 0, t, h + 3, t, { tint: 0 });
    b.box('staple', 0, h, 0, span, t, t, { tint: 0 });
  });
  b.at(Q.x, 0, Q.z, 0, () => {
    staple(0, Q.floor, 0, 24, 15.5, 0.5, 2.1);
    staple(-30, Q.ledge, 20, 15, 8.5, -0.8);
    staple(24, Q.ledge, -30, 15, 8.8, 0.9);
    staple(10, Q.ledge - 1, 40, 13, 9.4, 1.4, 1.3);
    staple(-48, Q.rim, -32, 14, 10, 0.5);
    // One that came loose lies from the ledge to the floor.
    b.box('staple', 21, 5.6, 12, 1.7, 1.2, 21, { rx: 0.36, ry: -1.0, tint: 0 });
    for (const [x, z, ry] of [[-10, 14, 0.4], [12, -12, 1.2], [-14, -10, 2.1]] as const) { b.box('staple', x, Q.floor, z, 7, 1.15, 1.15, { ry, tint: 0 }); b.box('staple', x + Math.cos(ry) * 3.2, Q.floor, z - Math.sin(ry) * 3.2, 1.15, 2.6, 1.15, { ry, tint: 0 }); b.loot(x + 1, Q.floor + 0.05, z + 1.8, Math.abs(ry - 1.2) < 0.1); }
    b.at(-2, Q.floor, -17, 0.2, () => { shed(b, 6, 4.5, 0); b.loot(-1.4, 0.05, -0.8, true); b.loot(1.5, 0.05, 0); });
    // Miners' huts on the ledge and the rim.
    b.at(-35, Q.ledge, -6, PI / 2 + 0.1, () => house(b, { w: 7.5, d: 7, roof: 'flat', wall: 'foil', loot: 2, back: true, deep: 2.6 }));
    b.at(34, Q.ledge, 15, -PI / 2 + 0.35, () => house(b, { w: 7.5, d: 7, roof: 'flat', wall: 'foil', loot: 1, envelope: true, deep: 2.6 }));
    b.at(-6, Q.rim, -61, 0, () => house(b, { w: 9, d: 8, storeys: 2, roof: 'flat', up: true, wall: 'card', tint: 2, loot: 1, envelope: true, deep: 3 }));
    b.at(-58, Q.rim, 18, PI / 2, () => house(b, { w: 8, d: 7.5, storeys: 2, roof: 'pitch', roofTint: 1, tint: 1, loot: 1, envelope: true, deep: 3 }));
    for (const [x, z, y] of [[8, 34, Q.ledge], [-22, -28, Q.ledge], [30, -12, Q.ledge], [-54, -8, Q.rim], [40, 44, Q.rim], [52, -20, Q.rim]] as const) { b.at(x, y, z, x, () => { b.box('foil', 0, -0.4, 0, 3.2, 1.6, 1.1, {}); b.loot(0, 0.05, 1.6); }); }
    for (const [x, z] of [[-4, 10], [15, 3]] as const) b.at(x, Q.floor, z, 0, () => { crates(b, 0, 0, 3, x + 20); b.loot(-1.6, 0.05, 0); });
  });
}

/** Quirk: a town made of card. Folding here costs half. */
export function corrugate(b: LevelBuilder): void {
  b.at(CORRUGATE.x, CORRUGATE.floor, CORRUGATE.z, CORRUGATE.ry, () => {
    // The works: one long hall with a gallery round the inside.
    b.at(-10, 0, -20, 0, () => {
      const w = 40, d = 20, h = 8.4, big = 4.4;
      b.box('floor', 0, -1.2, 0, w + 0.8, 1.3, d + 0.8, { tint: 2 });
      b.wall('flute', -w / 2, d / 2, w / 2, d / 2, 0.1, h, 0.4, [{ from: 8, to: 8 + big, bottom: 0, top: 4 }, { from: 27, to: 27 + big, bottom: 0, top: 4 }], { tint: 0 });
      b.wall('flute', -w / 2, -d / 2, w / 2, -d / 2, 0.1, h, 0.4, [{ from: 18, to: 20.4, bottom: 0, top: 2.6 }, { from: 4, to: 9, bottom: 4.6, top: 6.4 }, { from: 30, to: 35, bottom: 4.6, top: 6.4 }], { tint: 0 });
      for (const s of [-1, 1]) b.wall('flute', (s * w) / 2, -d / 2, (s * w) / 2, d / 2, 0.1, h, 0.4, [{ from: 8, to: 12, bottom: 0, top: 3.6 }], { tint: 0 });
      // Sawtooth roof.
      for (let i = 0; i < 4; i++) { b.box('roof', -15 + i * 10, h + 1.1, 0, 10.6, 0.2, d + 0.8, { rz: 0.25, tint: 2 }); b.box('vellum', -10.1 + i * 10, h, 0, 0.16, 2.4, d + 0.4, {}); }
      // Gallery, two ramps, and the belt.
      for (const z of [-7.8, 7.8]) b.box('plank', 0, 4.3, z, w - 1, 0.22, 3.6, { tint: 1 });
      b.wedge('plank', -13.2, 0.1, -4.6, 2, 4.4, 7, { ry: -PI / 2, tint: 1 });
      b.wedge('plank', 13.2, 0.1, 4.6, 2, 4.4, 7, { ry: PI / 2, tint: 1 });
      b.box('counter', 0, 0.1, 0, 24, 1, 2.2, { tint: 2 });
      for (let i = 0; i < 4; i++) b.box('crate', -9 + i * 6, 1.1, 0, 1.3, 1.3, 1.3, { ry: i * 0.2, tint: i % 3 });
      b.loot(-6, 1.12, 0); b.loot(6, 1.12, 0.2); b.loot(17, 4.54, 8, true); b.loot(-17, 4.54, -8, true); b.loot(0, 4.54, -7.8); b.loot(16, 0.12, -6); b.loot(-17, 0.12, 6); b.loot(8, 0.12, -6.4, true);
    });
    for (const [i, [x, z, hgt]] of ([[-34, -31, 25], [-26, -34, 21], [17, -33, 23]] as const).entries()) { b.cylinder('tower', x, -1, z, 3.6, hgt, { tint: i % 2 }); b.cylinder('tower', x, hgt - 1, z, 4.3, 1, { tint: 2 }); b.prop('smoke', x, hgt, z, 0, 1, i); }
    // Shipping cartons big enough to live in.
    for (const [i, [x, z, ry]] of ([[-36, 10, 0.1], [-22, 22, PI / 2], [4, 14, -0.12], [27, -2, PI / 2 + 0.1], [38, -26, 0]] as const).entries()) b.at(x, 0, z, ry, () => {
      const w = 7.2, d = 11, h = 4;
      b.box('floor', 0, -0.9, 0, w, 1, d, { tint: 1 });
      b.wall('crate', -w / 2, -d / 2, -w / 2, d / 2, 0, h, 0.24, i % 2 ? [{ from: 4, to: 6.4, bottom: 0, top: 2.5 }] : [], { tint: i % 3 });
      b.wall('crate', w / 2, -d / 2, w / 2, d / 2, 0, h, 0.24, [], { tint: i % 3 });
      b.wall('crate', -w / 2, -d / 2, w / 2, -d / 2, 0, h, 0.24, i === 2 ? [{ from: 2.4, to: 4.8, bottom: 0, top: 2.5 }] : [], { tint: i % 3 });
      b.box('card', 0, h, -0.8, w + 0.2, 0.2, d - 1.6, { tint: i % 3 });
      for (const s of [-1, 1]) b.box('card', s * (w / 2 + 1), 0.1, d / 2 + 0.7, 0.14, h - 0.3, 2.6, { ry: s * 0.9, tint: i % 3 });
      crates(b, -1.4, -3.4, 2 + (i % 2), i + 2);
      b.loot(1.8, 0.12, -3.6, i % 2 === 0); b.loot(1.2, 0.12, 1.6); if (i % 2) b.loot(0, h + 0.22, -2);
    });
    b.at(30, 0, 28, PI, () => house(b, { w: 9, d: 8, storeys: 2, roof: 'flat', up: true, wall: 'card', tint: 0, loot: 1, envelope: true, back: true }));
    b.at(-42, 0, 34, 2.4, () => house(b, { w: 8, d: 7.5, storeys: 3, roof: 'pitch', roofTint: 2, wall: 'card', tint: 2, loot: 1, envelope: true }));
    b.at(6, 0, 34, PI, () => house(b, { w: 8, d: 7, roof: 'pleat', roofTint: 0, wall: 'card', tint: 1, loot: 2 }));
    for (const [x, z] of [[-6, 4], [14, 2], [-14, 34], [20, 14], [42, 12], [-44, -12], [30, -40]] as const) { b.box('stack', x, 0, z, 3.8, 0.9 + (Math.abs(x) % 3) * 0.4, 2.6, { ry: z * 0.1, tint: Math.abs(x) % 6 }); b.loot(x + 2.6, 0.05, z); }
    for (const [x, z] of [[-24, 4], [16, 24], [44, -8], [-8, 42]] as const) crates(b, x, z, 4, Math.abs(x + z));
  });
}

/** Quirk: the wind against the slope lifts planes, and everything can see you. */
export function roost(b: LevelBuilder): void {
  const top = HILLS[0]!;
  b.at(top.x, top.height, top.z, 0, () => {
    // The bird sits on a nest of pencils. Its back and wings are a roof you can stand on.
    b.prop('crane', 0, 2.2, 0, 0.5, 1, 0);
    b.prop('nest', 0, 0, 0, 0, 1, 0);
    b.at(0, 0, 0, 0.5, () => {
      b.cylinder('hidden', 0, -0.5, 0, 11, 3.6, { surface: 'card' });
      b.wedge('hidden', 0, 3, 1.6, 3.4, 4.2, 6.4, { surface: 'paper' });
      b.wedge('hidden', 0, 3, -3.2, 3.4, 4.2, 3.2, { ry: PI, surface: 'paper' });
      for (const s of [-1, 1]) b.box('hidden', s * 8.6, 9.2, -0.4, 15, 0.3, 6.4, { rz: s * 0.36, surface: 'paper' });
    });
    b.wedge('plank', -7.6, -0.3, 2, 2.2, 3.4, 7, { ry: 0.5 - PI / 2, tint: 0 });
    b.loot(3.2, 3.15, 3.4, true); b.loot(-4.4, 3.15, -1.4, true); b.loot(4.3, 3.15, -1.2); b.loot(-9, 0.1, -6); b.loot(8.6, 0.1, 7.4);
    b.heat(0, 6, 0, 13, 22);
    pencil(b, 9.6, 0, -6, 6, 0.8, 0); b.box('eraser', -8.5, 0, 7.4, 2.6, 1.2, 1.3, { ry: 0.6, tint: 0 });
  });
  TERRACES.forEach((t, i) => {
    const x = top.x + Math.cos(t.angle) * t.r, z = top.z + Math.sin(t.angle) * t.r;
    // Doors look down the slope.
    b.at(x, t.h, z, PI / 2 - t.angle, () => {
      house(b, { w: 8, d: 7.5, storeys: i % 2 ? 2 : 1, roof: 'pitch', roofTint: i % 3, tint: i % 2, loot: 1, envelope: true, back: true, deep: 3 });
      b.box('envelope', -6.8, -0.3, 5, 3.6, 1.7, 0.4, { ry: 0.3, tint: 1 }); b.loot(6, 0.05, 4.6); b.loot(-6.4, 0.05, 6.4);
      crates(b, 6.4, -2, 2, i);
    });
  });
}
