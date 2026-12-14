// 3D figures for the CCTV feeds: people and cleaning robots built as real
// geometry (rounded tapering hulls, six-sided limbs and rings), posed every frame and handed back as
// world-space faces for the feed renderer to cull, sort, light and draw with
// the same camera projection as the building.
//
// People are articulated: hips, knees, shoulders, elbows and a leaning torso.
// The pose comes from what the camera can see: walking, running, sneaking
// low, kneeling at a vault or a cage, reaching up to a reader or a camera,
// carrying duffel bags, pointing a torch. Outfits follow the person's look.
// Everything is built in the figure's own frame (u forward, v left, z up),
// then turned to its facing and dropped so the lowest point touches the floor.

export type V3 = [number, number, number];
export type RGB = [number, number, number];

export interface FigurePart {
  pts: V3[];
  rgb: RGB;
  /** thermal signature 0..1 */
  heat: number;
  /** centre of the solid this face belongs to, to orient its normal outwards */
  c?: V3;
  /** explicit normal (flat decals and caps), in the frame the part was built in */
  nrm?: V3;
  /** outward unit normal in world space, filled in by the builder */
  n: V3;
  /** self-lit */
  emit?: RGB;
  /** blinking emissive, phase 0..1 */
  blink?: number;
  /** a decal sits on this face: drawn right after it, culled with it */
  on?: FigurePart;
  /** something carried (a bag of loot): the 3D engine draws it beside a rigged character too */
  carried?: boolean;
}

export interface FigureSpec {
  id: string;
  kind: "person" | "robot" | "police";
  look: string;
  x: number;
  y: number;
  facing: number;
  moving: boolean;
  running: boolean;
  crouch?: boolean;
  busy: string | null;
  loot?: number;
  flashlight: boolean;
}

export interface Figure {
  parts: FigurePart[];
  /** torch lens in world space and the direction it points (unit, horizontal) */
  torch: { at: V3; dir: [number, number] } | null;
  /** height of the posed figure, for labels and hit boxes */
  height: number;
}

interface Outfit {
  top: RGB;
  arms: RGB;
  legs: RGB;
  shoes: RGB;
  skin: RGB;
  hair: RGB;
  hands: RGB;
  /** belt / lower torso */
  waist: RGB;
  balaclava?: boolean;
  cap?: RGB;
}

const SKIN: RGB[] = [
  [176, 136, 112],
  [150, 112, 90],
  [120, 86, 64],
  [96, 68, 52],
  [190, 150, 126],
];
const HAIR: RGB[] = [
  [40, 32, 28],
  [70, 52, 38],
  [24, 22, 22],
  [110, 100, 92],
  [120, 88, 52],
];

function outfitFor(look: string, h: number): Outfit {
  const skin = SKIN[Math.floor(h * SKIN.length) % SKIN.length];
  const hair = HAIR[Math.floor(h * 7.3 * HAIR.length) % HAIR.length];
  switch (look) {
    case "staff_cleaner":
      return { top: [52, 112, 128], arms: [52, 112, 128], legs: [44, 96, 110], shoes: [36, 36, 38], skin, hair, hands: [70, 130, 190], waist: [44, 96, 110] };
    case "staff_it":
      return { top: [140, 146, 150], arms: [140, 146, 150], legs: [52, 58, 74], shoes: [30, 28, 26], skin, hair, hands: skin, waist: [36, 34, 32] };
    case "staff_manager":
      return { top: [44, 52, 80], arms: [44, 52, 80], legs: [38, 44, 62], shoes: [22, 20, 20], skin, hair: [110, 104, 98], hands: skin, waist: [40, 46, 66] };
    case "police":
      return { top: [196, 206, 70], arms: [30, 40, 72], legs: [26, 30, 46], shoes: [18, 18, 20], skin, hair, hands: skin, waist: [20, 20, 22], cap: [22, 28, 52] };
    default: {
      // dark, but not uniform: black, navy, olive and charcoal kit tells one intruder from another
      const top = CREW_TOPS[Math.floor(h * 13.7 * CREW_TOPS.length) % CREW_TOPS.length];
      const legs: RGB = [top[0] * 0.78, top[1] * 0.78, top[2] * 0.8];
      return { top, arms: top, legs, shoes: [24, 24, 26], skin: [150, 116, 96], hair: [34, 34, 38], hands: [30, 30, 33], waist: legs, balaclava: true };
    }
  }
}

// dark kit, but lifted off black: a camera at night still separates a jacket from the shadow behind it
const CREW_TOPS: RGB[] = [
  [52, 55, 61],
  [50, 59, 80],
  [68, 74, 56],
  [76, 76, 80],
  [46, 46, 50],
];
const PACK: RGB = [62, 68, 54];

const KNEEL = new Set(["crackVault", "crackSafe", "grabLoot", "disableRobot", "forceHatch", "sabotageGen"]);
const REACH = new Set(["hack", "badge", "tap", "loopCam", "cutPhone", "download", "pullFire", "sabotagePanel", "cutPower", "breach", "door"]);
const OVERHEAD = new Set(["sprayCam", "noise"]);

function hashId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

// ------------------------------------------------------------------ vector bits
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function norm(a: V3): V3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

/** Builds faces in the figure's frame; groups of faces can be transformed together. */
class Mesh {
  parts: FigurePart[] = [];
  /** sides of a limb: six close up, four when the figure is a few pixels tall */
  round = 6;

  face(pts: V3[], rgb: RGB, heat: number, c?: V3, nrm?: V3): FigurePart {
    const f: FigurePart = { pts, rgb, heat, c, nrm, n: [0, 0, 1] };
    this.parts.push(f);
    return f;
  }

  /**
   * A prism whose long axis runs from a to b, w wide and d deep (across its
   * flats) at each end: an arm, a shin, a torch.
   */
  limb(a: V3, b: V3, w0: number, d0: number, w1: number, d1: number, rgb: RGB, heat: number, caps = true, sides = this.round) {
    const t = norm(sub(b, a));
    let ref: V3 = [0, 1, 0];
    if (Math.abs(dot(ref, t)) > 0.95) ref = [1, 0, 0];
    const s = norm(sub(ref, mul(t, dot(ref, t))));
    const q = cross(t, s);
    // corners pushed out so the flats sit at the stated width
    const k = 0.5 / Math.cos(Math.PI / sides);
    const ring = (o: V3, w: number, d: number): V3[] => {
      const out: V3[] = [];
      for (let i = 0; i < sides; i++) {
        const ang = ((i + 0.5) / sides) * Math.PI * 2;
        out.push(add(add(o, mul(s, Math.cos(ang) * w * k)), mul(q, Math.sin(ang) * d * k)));
      }
      return out;
    };
    const A = ring(a, w0, d0);
    const B = ring(b, w1, d1);
    const c = mul(add(a, b), 0.5);
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      this.face([A[i], A[j], B[j], B[i]], rgb, heat, c);
    }
    if (caps) {
      this.face([...A].reverse(), rgb, heat, c);
      this.face(B, rgb, heat, c);
    }
  }

  /**
   * A body built from rounded-rectangle sections stacked up z: each has a
   * half-width w (across), half-depth d (front to back), a corner cut c and
   * may sit forward by u. Tier i joins section i to i + 1 in colours[i].
   * Returns each tier's front and rear face, for decals.
   */
  hull(secs: { z: number; w: number; d: number; c: number; u?: number }[], colours: RGB[], heat: number, rear?: RGB) {
    const outline = (q: { z: number; w: number; d: number; c: number; u?: number }): V3[] => {
      const u = q.u ?? 0;
      return [
        [u + q.d, -q.w + q.c, q.z],
        [u + q.d, q.w - q.c, q.z],
        [u + q.d - q.c, q.w, q.z],
        [u - q.d + q.c, q.w, q.z],
        [u - q.d, q.w - q.c, q.z],
        [u - q.d, -q.w + q.c, q.z],
        [u - q.d + q.c, -q.w, q.z],
        [u + q.d - q.c, -q.w, q.z],
      ];
    };
    const tiers: { front: FigurePart; rear: FigurePart }[] = [];
    let A = outline(secs[0]);
    const mid = (i: number): V3 => [((secs[i].u ?? 0) + (secs[i + 1].u ?? 0)) / 2, 0, (secs[i].z + secs[i + 1].z) / 2];
    this.face([...A].reverse(), colours[0], heat, mid(0));
    for (let i = 0; i + 1 < secs.length; i++) {
      const B = outline(secs[i + 1]);
      const c = mid(i);
      let front: FigurePart | null = null;
      let back: FigurePart | null = null;
      for (let k = 0; k < 8; k++) {
        const j = (k + 1) % 8;
        const f = this.face([A[k], A[j], B[j], B[k]], k === 4 && rear ? rear : colours[i], heat, c);
        if (k === 0) front = f;
        if (k === 4) back = f;
      }
      tiers.push({ front: front!, rear: back! });
      A = B;
    }
    this.face(A, colours[colours.length - 1], heat, mid(secs.length - 2));
    return tiers;
  }

  /**
   * An upright ring of `sides` faces (a prism or frustum) around (cu, cv), with
   * radii ru/rv along u and v. `color(i, a)` colours each side by its angle
   * (0 = facing forward).
   */
  ring(cu: number, cv: number, z0: number, z1: number, ru0: number, rv0: number, ru1: number, rv1: number, sides: number, color: (a: number) => RGB, heat: number, top?: RGB) {
    const c: V3 = [cu, cv, (z0 + z1) / 2];
    const pt = (k: number, z: number, ru: number, rv: number): V3 => {
      const a = (k / sides) * Math.PI * 2;
      return [cu + Math.cos(a) * ru, cv + Math.sin(a) * rv, z];
    };
    for (let k = 0; k < sides; k++) {
      const mid = ((k + 0.5) / sides) * Math.PI * 2;
      this.face([pt(k, z0, ru0, rv0), pt(k + 1, z0, ru0, rv0), pt(k + 1, z1, ru1, rv1), pt(k, z1, ru1, rv1)], color(mid > Math.PI ? mid - Math.PI * 2 : mid), heat, c);
    }
    if (top) {
      const cap: V3[] = [];
      for (let k = sides - 1; k >= 0; k--) cap.push(pt(k, z1, ru1, rv1));
      cap.reverse();
      return this.face(cap, top, heat, undefined, [0, 0, 1]);
    }
    return null;
  }

  /** A flat decal on a face, offset a hair along that face's outward normal. */
  decal(on: FigurePart, pts: V3[], rgb: RGB, nrm: V3, heat: number, emit?: RGB) {
    const lift = mul(nrm, 0.006);
    const f = this.face(
      pts.map((q) => add(q, lift)),
      rgb,
      heat,
      undefined,
      nrm,
    );
    f.on = on;
    if (emit) f.emit = emit;
    return f;
  }

  /** Rotate faces [from, end) about the v axis through `pivot` by `lean` (forward is positive). */
  lean(from: number, pivot: V3, lean: number) {
    if (Math.abs(lean) < 1e-4) return;
    const cs = Math.cos(lean);
    const sn = Math.sin(lean);
    const rot = (q: V3): V3 => {
      const du = q[0] - pivot[0];
      const dz = q[2] - pivot[2];
      return [pivot[0] + du * cs + dz * sn, q[1], pivot[2] + dz * cs - du * sn];
    };
    const rotN = (q: V3): V3 => [q[0] * cs + q[2] * sn, q[1], q[2] * cs - q[0] * sn];
    for (let i = from; i < this.parts.length; i++) {
      const f = this.parts[i];
      f.pts = f.pts.map(rot);
      if (f.c) f.c = rot(f.c);
      if (f.nrm) f.nrm = rotN(f.nrm);
    }
  }
}

interface LegPose {
  thigh: number;
  knee: number;
}
interface ArmPose {
  /** forward swing of the upper arm from hanging straight down */
  pitch: number;
  /** elbow bend */
  elbow: number;
  /** out to the side */
  out: number;
}

const L_THIGH = 0.44;
const L_SHIN = 0.42;
const ANKLE = 0.075;
const L_UPPER = 0.3;
const L_FORE = 0.26;

export function buildFigure(a: FigureSpec, time: number, lod: number): Figure {
  if (a.kind === "robot") return robot(a, time, lod);
  const m = new Mesh();
  m.round = lod > 0 ? 6 : 4;
  const h = hashId(a.id);
  const o = outfitFor(a.look, h);
  const busy = a.busy ?? "";
  const kneel = KNEEL.has(busy);
  const reach = REACH.has(busy);
  const overhead = OVERHEAD.has(busy);
  const hiding = busy === "hide";
  const crouch = !kneel && !reach && (hiding || !!a.crouch);
  const bags = Math.min(2, Math.max(0, Math.round(a.loot ?? 0)));
  const torchy = a.flashlight && bags < 1;

  // ---- the walk cycle
  const gait = a.running ? 9.5 : crouch ? 4.6 : 6.4;
  const phi = time * (a.moving ? gait : 0) + h * Math.PI * 2;
  const amp = !a.moving ? 0 : a.running ? 0.56 : crouch ? 0.34 : 0.42;
  const kneeAmp = a.running ? 1.7 : crouch ? 0.6 : 0.78;

  let lean = a.running ? 0.2 : 0;
  const legs: [LegPose, LegPose] = [
    { thigh: 0, knee: 0.06 },
    { thigh: 0, knee: 0.06 },
  ];
  const arms: [ArmPose, ArmPose] = [
    { pitch: 0.04, elbow: 0.16, out: 0.07 },
    { pitch: 0.04, elbow: 0.16, out: 0.07 },
  ];
  for (let s = 0; s < 2; s++) {
    const ph = phi + (s === 0 ? 0 : Math.PI);
    if (a.moving) {
      legs[s].thigh = amp * Math.sin(ph);
      legs[s].knee = 0.06 + kneeAmp * Math.max(0, Math.cos(ph)) * (0.55 + 0.45 * Math.max(0, Math.sin(ph + 0.6)));
      arms[s].pitch = -amp * (a.running ? 1.1 : 0.85) * Math.sin(ph);
      arms[s].elbow = a.running ? 1.35 : crouch ? 0.9 : 0.28 + 0.12 * Math.max(0, -Math.sin(ph));
      arms[s].out = a.running ? 0.12 : 0.08;
    } else {
      // standing still: a slow sway so nobody looks frozen
      arms[s].pitch = 0.04 + 0.02 * Math.sin(time * 1.3 + h * 9 + s);
    }
  }
  if (crouch) {
    lean = hiding ? 0.55 : 0.42;
    for (const l of legs) {
      l.thigh += hiding ? 1.15 : 0.5;
      l.knee += hiding ? 1.9 : 0.75;
    }
    for (const ar of arms) {
      ar.pitch += 0.45;
      ar.elbow = Math.max(ar.elbow, 1.0);
    }
  }
  if (kneel) {
    lean = 0.22;
    legs[0] = { thigh: 1.5, knee: 1.55 };
    legs[1] = { thigh: -0.18, knee: 1.6 };
    for (let s = 0; s < 2; s++) arms[s] = { pitch: 1.05 + 0.1 * Math.sin(time * 7 + s * 2), elbow: 0.55 + 0.1 * Math.sin(time * 5 + s), out: 0.12 };
  }
  if (reach || overhead) {
    lean = -0.04;
    // working with both hands at chest height
    for (let s = 0; s < 2; s++) arms[s] = { pitch: 1.0 + 0.07 * Math.sin(time * 6 + s * 2.4), elbow: 0.55 + 0.12 * Math.sin(time * 4.5 + s), out: 0.05 };
    if (overhead) arms[1] = { pitch: 2.5, elbow: 0.25, out: 0.1 };
  }
  // bags hang from straight arms; the torch hand points ahead
  for (let k = 0; k < bags; k++) {
    const s = k === 0 ? 1 : 0;
    arms[s] = { pitch: arms[s].pitch * 0.25, elbow: 0.06, out: 0.2 };
  }
  if (torchy && !kneel && !reach && !overhead) arms[1] = { pitch: 0.95, elbow: 0.25, out: 0.05 };

  // ---- legs (built from a nominal hip height; the whole figure is grounded after)
  const hipZ = L_THIGH + L_SHIN + ANKLE;
  const hipW = 0.095;
  for (let s = 0; s < 2; s++) {
    const v = s === 0 ? hipW : -hipW;
    const hip: V3 = [0, v, hipZ];
    const th = legs[s].thigh;
    const knee: V3 = add(hip, [Math.sin(th) * L_THIGH, 0, -Math.cos(th) * L_THIGH]);
    const sh = th - legs[s].knee;
    const ankle: V3 = add(knee, [Math.sin(sh) * L_SHIN, 0, -Math.cos(sh) * L_SHIN]);
    m.limb(hip, knee, 0.165, 0.175, 0.125, 0.135, o.legs, 0.72);
    m.limb(knee, ankle, 0.125, 0.135, 0.09, 0.1, o.legs, 0.7);
    // shoe: heel to a lower toe, sole on the ground
    const fz = ankle[2] - ANKLE;
    m.limb([ankle[0] - 0.07, v, fz + 0.05], [ankle[0] + 0.2, v, fz + 0.032], 0.1, 0.1, 0.09, 0.064, o.shoes, 0.55, true, 4);
  }

  // ---- upper body, built upright, then leaned about the hips
  const upper = m.parts.length;
  const chestZ0 = hipZ + 0.27;
  const chestZ1 = hipZ + 0.53;
  // hips, a narrower waist, the chest widening to the shoulders, then the slope up to the neck.
  // Police wear the hi-vis vest over a navy shirt.
  const belly = a.look === "police" ? o.arms : o.top;
  const torso = m.hull(
    [
      { z: hipZ - 0.06, w: 0.15, d: 0.095, c: 0.05 },
      { z: hipZ + 0.1, w: 0.172, d: 0.105, c: 0.05 },
      { z: chestZ0, w: 0.158, d: 0.113, c: 0.045, u: 0.002 },
      { z: chestZ1 - 0.04, w: 0.208, d: 0.113, c: 0.05, u: 0.002 },
      { z: chestZ1, w: 0.2, d: 0.113, c: 0.06, u: 0.002 },
      { z: chestZ1 + 0.045, w: 0.085, d: 0.07, c: 0.03, u: 0.005 },
    ],
    [o.waist, belly, o.top, o.top, o.top],
    0.8,
  );
  // chest details ride on the broad tier between waist and shoulders
  const chest = torso[2];
  const fz = 0.115;
  const nF: V3 = [1, 0, 0];
  const nB: V3 = [-1, 0, 0];
  const quadF = (v0: number, v1: number, z0: number, z1: number): V3[] => [
    [fz, -v0, z0],
    [fz, -v1, z0],
    [fz, -v1, z1],
    [fz, -v0, z1],
  ];
  const quadB = (v0: number, v1: number, z0: number, z1: number): V3[] => [
    [-0.111, v0, z0],
    [-0.111, v1, z0],
    [-0.111, v1, z1],
    [-0.111, v0, z1],
  ];
  if (lod > 0) {
    switch (a.look) {
      case "staff_manager": {
        // open jacket: shirt and tie
        m.decal(chest.front, [[fz, -0.075, chestZ1 - 0.04], [fz, 0.075, chestZ1 - 0.04], [fz, 0.0, chestZ1 - 0.22]], [222, 222, 216], nF, 0.85);
        m.decal(chest.front, quadF(-0.018, 0.018, chestZ1 - 0.23, chestZ1 - 0.05), [120, 30, 40], nF, 0.85);
        break;
      }
      case "staff_it": {
        // lanyard and badge
        m.decal(chest.front, [[fz, -0.07, chestZ1 - 0.04], [fz, -0.05, chestZ1 - 0.04], [fz, 0.01, chestZ1 - 0.17], [fz, -0.01, chestZ1 - 0.17]], [60, 120, 200], nF, 0.8);
        m.decal(chest.front, [[fz, 0.07, chestZ1 - 0.04], [fz, 0.05, chestZ1 - 0.04], [fz, -0.01, chestZ1 - 0.17], [fz, 0.01, chestZ1 - 0.17]], [60, 120, 200], nF, 0.8);
        m.decal(chest.front, quadF(-0.035, 0.035, chestZ1 - 0.25, chestZ1 - 0.16), [230, 232, 226], nF, 0.6);
        break;
      }
      case "staff_cleaner": {
        m.decal(chest.front, quadF(-0.12, 0.12, chestZ0 + 0.08, chestZ0 + 0.115), [220, 220, 210], nF, 0.7);
        m.decal(chest.rear, quadB(-0.12, 0.12, chestZ0 + 0.08, chestZ0 + 0.115), [220, 220, 210], nB, 0.7);
        break;
      }
      case "police": {
        // reflective band and a radio on the chest
        m.decal(chest.front, quadF(-0.125, 0.125, chestZ0 + 0.06, chestZ0 + 0.095), [214, 218, 222], nF, 0.7);
        m.decal(chest.rear, quadB(-0.125, 0.125, chestZ0 + 0.06, chestZ0 + 0.095), [214, 218, 222], nB, 0.7);
        m.decal(chest.rear, quadB(-0.1, 0.1, chestZ0 + 0.12, chestZ0 + 0.19), [30, 40, 72], nB, 0.7);
        m.decal(chest.front, quadF(0.05, 0.11, chestZ1 - 0.15, chestZ1 - 0.07), [22, 22, 24], nF, 0.6);
        break;
      }
      default: {
        // pack straps
        if (o.balaclava) {
          m.decal(chest.front, quadF(-0.115, -0.075, chestZ0 + 0.02, chestZ1 - 0.04), [18, 19, 21], nF, 0.7);
          m.decal(chest.front, quadF(0.075, 0.115, chestZ0 + 0.02, chestZ1 - 0.04), [18, 19, 21], nF, 0.7);
        }
      }
    }
  }
  // crew rucksack
  if (o.balaclava)
    m.hull(
      [
        { z: chestZ0 - 0.07, w: 0.12, d: 0.075, c: 0.04, u: -0.19 },
        { z: chestZ0 + 0.02, w: 0.14, d: 0.095, c: 0.04, u: -0.2 },
        { z: chestZ1 - 0.1, w: 0.14, d: 0.09, c: 0.04, u: -0.2 },
        { z: chestZ1 - 0.02, w: 0.11, d: 0.06, c: 0.035, u: -0.175 },
      ],
      [PACK, PACK, PACK],
      0.35,
    );
  // neck and head
  const neckZ = chestZ1;
  m.limb([0.008, 0, neckZ + 0.02], [0.015, 0, neckZ + 0.085], 0.105, 0.105, 0.09, 0.09, o.balaclava ? o.hair : o.skin, 1, false);
  const sides = lod > 0 ? 8 : 6;
  const hz = neckZ + 0.06;
  const front = (ang: number, half: number) => Math.abs(ang) < half;
  const skinOr = (base: RGB) => (ang: number) => (front(ang, 1.35) ? o.skin : base);
  if (o.balaclava) {
    const eyes = (ang: number) => (front(ang, 0.75) ? o.skin : o.hair);
    m.ring(0.012, 0, hz, hz + 0.08, 0.085, 0.075, 0.105, 0.092, sides, () => o.hair, 0.95);
    m.ring(0.012, 0, hz + 0.08, hz + 0.135, 0.105, 0.092, 0.107, 0.094, sides, eyes, 1);
    m.ring(0.012, 0, hz + 0.135, hz + 0.24, 0.107, 0.094, 0.075, 0.066, sides, () => o.hair, 0.95, o.hair);
  } else {
    m.ring(0.012, 0, hz, hz + 0.08, 0.085, 0.075, 0.105, 0.092, sides, skinOr(o.hair), 1);
    m.ring(0.012, 0, hz + 0.08, hz + 0.15, 0.105, 0.092, 0.108, 0.095, sides, skinOr(o.hair), 1);
    if (o.cap) {
      m.ring(0.012, 0, hz + 0.15, hz + 0.205, 0.112, 0.1, 0.118, 0.105, sides, () => o.cap!, 0.6, o.cap);
      // peak
      const pz = hz + 0.152;
      m.face([[0.1, -0.085, pz], [0.1, 0.085, pz], [0.19, 0.07, pz - 0.015], [0.19, -0.07, pz - 0.015]], [14, 16, 26], 0.5, undefined, [0.16, 0, 0.99]);
      m.decal(m.parts[m.parts.length - 2], [[0.13, -0.02, hz + 0.205], [0.13, 0.02, hz + 0.205], [0.07, 0.02, hz + 0.205], [0.07, -0.02, hz + 0.205]], [210, 200, 120], [0, 0, 1], 0.5);
    } else m.ring(0.0, 0, hz + 0.15, hz + 0.235, 0.112, 0.098, 0.08, 0.07, sides, () => o.hair, 0.85, o.hair);
  }

  // arms from the shoulders
  const shZ = chestZ1 - 0.05;
  const hands: V3[] = [];
  for (let s = 0; s < 2; s++) {
    const sv = s === 0 ? 1 : -1;
    const sh: V3 = [0.0, sv * 0.215, shZ];
    const ar = arms[s];
    const dir = (pitch: number): V3 => [Math.sin(pitch) * Math.cos(ar.out), sv * Math.sin(ar.out), -Math.cos(pitch) * Math.cos(ar.out)];
    const elbow = add(sh, mul(dir(ar.pitch), L_UPPER));
    const wrist = add(elbow, mul(dir(ar.pitch + ar.elbow), L_FORE));
    const hand = add(wrist, mul(dir(ar.pitch + ar.elbow * 1.1), 0.09));
    m.limb(sh, elbow, 0.108, 0.112, 0.088, 0.092, o.arms, 0.78);
    m.limb(elbow, wrist, 0.088, 0.092, 0.068, 0.07, o.arms, 0.78);
    m.limb(wrist, hand, 0.075, 0.045, 0.07, 0.04, o.hands, o.balaclava ? 0.6 : 1, true, 4);
    hands.push(hand);
  }
  // shoulders: a cap over each joint so the arm meets the chest cleanly
  for (const sv of [1, -1]) m.limb([0, sv * 0.16, shZ - 0.02], [0, sv * 0.235, shZ + 0.012], 0.12, 0.13, 0.09, 0.1, o.top, 0.8);

  // duffel bags and the torch go in the hands
  let torch: Figure["torch"] = null;
  const beforeBags = m.parts.length;
  for (let k = 0; k < bags; k++) {
    const hand = hands[k === 0 ? 1 : 0];
    const c: V3 = [hand[0], hand[1] + (k === 0 ? -0.04 : 0.04), hand[2] - 0.15];
    const duffel: RGB = k === 0 ? [58, 62, 52] : [92, 52, 44];
    // a soft bag slung fore and aft, with a pale zip along the top
    m.limb([c[0] - 0.27, c[1], c[2]], [c[0] + 0.27, c[1], c[2]], 0.21, 0.23, 0.21, 0.23, duffel, 0.32, true, 6);
    m.face([[c[0] - 0.22, c[1] - 0.012, c[2] + 0.118], [c[0] + 0.22, c[1] - 0.012, c[2] + 0.118], [c[0] + 0.22, c[1] + 0.012, c[2] + 0.118], [c[0] - 0.22, c[1] + 0.012, c[2] + 0.118]], [150, 150, 140], 0.3, undefined, [0, 0, 1]);
  }
  for (let k = beforeBags; k < m.parts.length; k++) m.parts[k].carried = true;
  let torchTip: V3 | null = null;
  if (torchy) {
    const hand = hands[1];
    const tip: V3 = [hand[0] + 0.17, hand[1], hand[2] + 0.01];
    m.limb([hand[0] - 0.03, hand[1], hand[2]], tip, 0.04, 0.04, 0.05, 0.05, [30, 30, 32], 0.5, true, 4);
    torchTip = tip;
  }

  // lean the upper body about the hips
  const pivot: V3 = [0, 0, hipZ];
  m.lean(upper, pivot, lean);
  if (torchTip) {
    const du = torchTip[0] - pivot[0];
    const dz = torchTip[2] - pivot[2];
    torchTip = [pivot[0] + du * Math.cos(lean) + dz * Math.sin(lean), torchTip[1], pivot[2] + dz * Math.cos(lean) - du * Math.sin(lean)];
  }

  // ground the figure: the lowest point rests on the floor
  let zmin = Infinity;
  let zmax = -Infinity;
  for (const f of m.parts)
    for (const q of f.pts) {
      if (q[2] < zmin) zmin = q[2];
      if (q[2] > zmax) zmax = q[2];
    }
  const drop = zmin;
  const cs = Math.cos(a.facing);
  const sn = Math.sin(a.facing);
  const toWorld = (q: V3): V3 => [a.x + q[0] * cs - q[1] * sn, a.y + q[0] * sn + q[1] * cs, q[2] - drop];
  finish(m.parts, toWorld, cs, sn);
  if (torchTip) torch = { at: toWorld(torchTip), dir: [cs, sn] };
  return { parts: m.parts, torch, height: zmax - drop };
}

function finish(parts: FigurePart[], toWorld: (q: V3) => V3, cs: number, sn: number) {
  for (const f of parts) {
    f.pts = f.pts.map(toWorld);
    if (f.nrm) {
      const q = f.nrm;
      f.n = norm([q[0] * cs - q[1] * sn, q[0] * sn + q[1] * cs, q[2]]);
    } else {
      const p = f.pts;
      const d1 = sub(p[2], p[0]);
      const d2 = sub(p[p.length - 1], p[1]);
      let n = norm(cross(d1, d2));
      if (f.c) {
        const c = toWorld(f.c);
        let cx = 0;
        let cy = 0;
        let cz = 0;
        for (const q of p) {
          cx += q[0];
          cy += q[1];
          cz += q[2];
        }
        const k = 1 / p.length;
        if (dot(n, [cx * k - c[0], cy * k - c[1], cz * k - c[2]]) < 0) n = mul(n, -1);
      }
      f.n = n;
    }
  }
}

// ------------------------------------------------------------------ robots
const ROBOT_BODY: RGB = [206, 203, 190];
const ROBOT_DARK: RGB = [38, 40, 44];
const ROBOT_GLASS: RGB = [26, 30, 38];

function robot(a: FigureSpec, time: number, lod: number): Figure {
  const m = new Mesh();
  const sides = lod > 0 ? 14 : 8;
  // bumper, shell, shoulder, top
  m.ring(0, 0, 0.02, 0.12, 0.3, 0.3, 0.31, 0.31, sides, () => ROBOT_DARK, 0.5);
  m.ring(0, 0, 0.12, 0.33, 0.31, 0.31, 0.3, 0.3, sides, (ang) => (Math.abs(ang) < 0.55 ? ROBOT_GLASS : ROBOT_BODY), 0.42);
  const top = m.ring(0, 0, 0.33, 0.41, 0.3, 0.3, 0.245, 0.245, sides, () => [188, 186, 174], 0.4, [196, 194, 182]);
  // lidar turret on top
  m.ring(-0.04, 0, 0.41, 0.49, 0.075, 0.075, 0.07, 0.07, lod > 0 ? 8 : 6, () => ROBOT_DARK, 0.7, [50, 52, 58]);
  // status light on the top plate and the camera eye in the window
  if (top) {
    const blink = Math.floor(time * 2 + a.x) % 2 === 0;
    const z = 0.412;
    m.decal(top, [[0.13, -0.03, z], [0.13, 0.03, z], [0.19, 0.03, z], [0.19, -0.03, z]], [255, 181, 71], [0, 0, 1], 0.6, blink ? [255, 181, 71] : [120, 84, 34]);
  }
  const eye = m.face(
    [
      [0.312, -0.035, 0.2],
      [0.312, 0.035, 0.2],
      [0.312, 0.035, 0.25],
      [0.312, -0.035, 0.25],
    ],
    [90, 200, 230],
    0.5,
    undefined,
    [1, 0, 0],
  );
  eye.emit = [90, 200, 230];
  const cs = Math.cos(a.facing);
  const sn = Math.sin(a.facing);
  const toWorld = (q: V3): V3 => [a.x + q[0] * cs - q[1] * sn, a.y + q[0] * sn + q[1] * cs, q[2]];
  finish(m.parts, toWorld, cs, sn);
  return { parts: m.parts, torch: null, height: 0.49 };
}
