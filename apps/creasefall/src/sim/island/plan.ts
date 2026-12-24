import type { PlaceId } from '../../config/balance.ts';

/**
 * Where everything on the island lies. East is +X, south is +Z. Eight landmarks stand in a ring
 * around a lagoon with the lighthouse in its middle, so each is about the same flight away.
 */
export const EXTENT = 540;

export interface Landmark { id: PlaceId; x: number; z: number; radius: number }
export const LANDMARKS: readonly Landmark[] = [
  { id: 'roost', x: -18, z: -300, radius: 118 },
  { id: 'index', x: 258, z: -258, radius: 86 },
  { id: 'quarry', x: 366, z: 22, radius: 78 },
  { id: 'corrugate', x: 282, z: 268, radius: 82 },
  { id: 'lanterns', x: 8, z: 322, radius: 70 },
  { id: 'harbor', x: -262, z: 292, radius: 80 },
  { id: 'marsh', x: -338, z: 26, radius: 82 },
  { id: 'orchard', x: -262, z: -246, radius: 82 },
];

/** The ink closes on one of these. `radius` is where the hill meets the land around it. */
export interface Hill { name: string; near: PlaceId; x: number; z: number; height: number; radius: number; flat: number }
export const HILLS: readonly Hill[] = [
  { name: 'Crane Roost', near: 'roost', x: -18, z: -300, height: 64, radius: 128, flat: 15 },
  { name: 'Cabinet Head', near: 'index', x: 338, z: -322, height: 37, radius: 74, flat: 14 },
  { name: 'Quarry Rim', near: 'quarry', x: 424, z: 104, height: 33, radius: 64, flat: 13 },
  { name: 'Stack Hill', near: 'corrugate', x: 196, z: 352, height: 29, radius: 68, flat: 13 },
  { name: 'Lamp Hill', near: 'lanterns', x: 32, z: 420, height: 27, radius: 62, flat: 13 },
  { name: 'Breakwater Hill', near: 'harbor', x: -344, z: 214, height: 29, radius: 66, flat: 13 },
  { name: 'Reed Knoll', near: 'marsh', x: -420, z: -42, height: 27, radius: 60, flat: 13 },
  { name: 'Blossom Rise', near: 'orchard', x: -346, z: -196, height: 34, radius: 70, flat: 14 },
];

/** Shallow straits that cut the ring into five islands. */
export const CHANNELS: ReadonlyArray<{ half: number; path: ReadonlyArray<readonly [number, number]> }> = [
  { half: 10, path: [[-58, -34], [-180, -108], [-300, -118], [-520, -128]] },
  { half: 10, path: [[-58, 36], [-160, 128], [-270, 146], [-520, 156]] },
  { half: 12, path: [[-28, 66], [-104, 200], [-122, 340], [-150, 520]] },
  { half: 12, path: [[34, 62], [100, 200], [112, 330], [122, 520]] },
  { half: 11, path: [[66, -22], [190, -74], [320, -94], [520, -122]] },
];

/** Tracks between the places. They cross the straits on bridges. */
export const ROADS: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  // Round the ring.
  [[-18, -190], [92, -196], [176, -214], [226, -226]],
  [[262, -196], [268, -122], [272, -58], [304, -8]],
  [[352, 92], [336, 150], [306, 204]],
  [[214, 262], [140, 262], [78, 292], [34, 304]],
  [[-34, 306], [-78, 276], [-148, 266], [-206, 262]],
  [[-272, 232], [-276, 178], [-286, 112], [-306, 74]],
  [[-300, -34], [-270, -88], [-250, -152], [-250, -186]],
  [[-212, -272], [-150, -246], [-96, -206], [-18, -190]],
  // Spokes to the lagoon.
  [[-18, -190], [2, -150], [22, -114]],
  [[196, -8], [120, 4], [84, 6]],
  [[8, 262], [6, 170], [4, 90]],
  [[-246, 12], [-160, 4], [-86, 4]],
];

/** Bridges: from bank to bank. The last three lead out to the lighthouse rock. */
export const BRIDGES: ReadonlyArray<{ a: readonly [number, number]; b: readonly [number, number]; width: number }> = [
  { a: [-280, -92], b: [-262, -140], width: 4.4 },
  { a: [-277, 170], b: [-282, 122], width: 4.4 },
  { a: [-90, 270], b: [-138, 266], width: 4.4 },
  { a: [132, 262], b: [84, 288], width: 4.4 },
  { a: [270, -110], b: [269, -62], width: 4.4 },
  { a: [20, -110], b: [0, -20], width: 4 },
  { a: [88, 6], b: [20, 2], width: 4 },
  { a: [4, 92], b: [1, 20], width: 4 },
  { a: [-90, 4], b: [-20, 1], width: 4 },
];

export type SiteKind = 'cottage' | 'camp' | 'depot' | 'watch' | 'ruin' | 'desk' | 'farm';
/** Stops between the landmarks: always some cover, something to take and a reason to look. */
export const SITES: ReadonlyArray<{ kind: SiteKind; x: number; z: number; turn: number }> = [
  { kind: 'farm', x: 104, z: -168, turn: 0.4 }, { kind: 'watch', x: 158, z: -258, turn: 0 }, { kind: 'desk', x: 112, z: -92, turn: 1.1 },
  { kind: 'cottage', x: 302, z: -148, turn: -0.5 }, { kind: 'depot', x: 214, z: -34, turn: 0.2 }, { kind: 'ruin', x: 146, z: 40, turn: 0.8 },
  { kind: 'camp', x: 232, z: 96, turn: -0.6 }, { kind: 'cottage', x: 338, z: 164, turn: 0.3 }, { kind: 'desk', x: 194, z: 176, turn: 2.2 },
  { kind: 'farm', x: 172, z: 252, turn: 0.1 }, { kind: 'ruin', x: 40, z: 232, turn: 0.4 }, { kind: 'camp', x: -44, z: 176, turn: 1.3 },
  { kind: 'cottage', x: -176, z: 304, turn: 0.9 }, { kind: 'depot', x: -176, z: 214, turn: -0.3 }, { kind: 'watch', x: -262, z: 186, turn: 0.5 },
  { kind: 'desk', x: -196, z: 92, turn: -0.7 }, { kind: 'ruin', x: -214, z: -36, turn: 0.2 }, { kind: 'farm', x: -334, z: -78, turn: 1.4 },
  { kind: 'camp', x: -150, z: -142, turn: 0.1 }, { kind: 'watch', x: -172, z: -330, turn: 0.8 }, { kind: 'depot', x: -118, z: -224, turn: 1.9 },
  { kind: 'cottage', x: 72, z: -262, turn: -0.9 }, { kind: 'ruin', x: 44, z: -146, turn: 1.7 }, { kind: 'desk', x: -76, z: -120, turn: 0.4 },
  { kind: 'camp', x: 420, z: -70, turn: 0.4 }, { kind: 'cottage', x: 238, z: 392, turn: 0.4 }, { kind: 'depot', x: -30, z: 398, turn: -0.4 },
];

/** Terraces cut into the flanks of the peak, each with a hut. Angle, distance from the top, height. */
export const TERRACES: ReadonlyArray<{ angle: number; r: number; h: number; size: number }> = [
  { angle: 0.9, r: 84, h: 24, size: 12 }, { angle: 2.5, r: 66, h: 34, size: 11 }, { angle: 4.3, r: 78, h: 27, size: 12 }, { angle: 5.6, r: 50, h: 44, size: 10 },
];

/** The canyon of cabinets runs outwards from the lagoon. Local +Z points back to it. */
export const INDEX = { x: 258, z: -258, ry: -Math.PI / 4, floor: 8, rim: 19, half: 12, length: 72 } as const;
export const QUARRY = { x: 366, z: 22, floor: 2.6, ledge: 9.5, rim: 17, r0: 26, r1: 44, r2: 58 } as const;
/** Local +Z faces the open sea. */
export const HARBOR = { x: -262, z: 292, ry: -Math.PI / 4, quay: 3.1 } as const;
export const LANTERNS = { x: 8, z: 322, ry: 0.12, street: 5.4 } as const;
export const CORRUGATE = { x: 282, z: 268, ry: -0.35, floor: 8.2 } as const;
export const MARSH = { x: -338, z: 26, floor: 0.75 } as const;
export const ORCHARD = { x: -262, z: -246, ry: 0.32, floor: 11 } as const;
/** `cap` is the tip you stand on, `lamp` the height the plane opens at. */
export const LIGHTHOUSE = { x: 0, z: 0, rock: 4.6, radius: 17, cap: 110.75, lamp: 112 } as const;

/** Turns a point by `ry` around the vertical, the way three.js and Rapier do. */
export const turn = (x: number, z: number, ry: number): [number, number] => {
  const c = Math.cos(ry), s = Math.sin(ry);
  return [x * c + z * s, z * c - x * s];
};

/** Distance from a point to a polyline, and how far along it the nearest point lies, 0-1 per segment index. */
export function pathDistance(path: ReadonlyArray<readonly [number, number]>, x: number, z: number): number {
  let best = Infinity;
  for (let i = 1; i < path.length; i++) {
    const [ax, az] = path[i - 1]!, [bx, bz] = path[i]!;
    const dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    const ex = x - ax - dx * t, ez = z - az - dz * t, d = ex * ex + ez * ez;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

/** The landmark a point belongs to, or the wilds between them. */
export function placeAt(x: number, z: number): PlaceId {
  for (const l of LANDMARKS) if ((l.x - x) ** 2 + (l.z - z) ** 2 < l.radius * l.radius) return l.id;
  return 'wilds';
}
