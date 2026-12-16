/**
 * Hands for skinned assets whose skeleton stops at the wrist.
 *
 * Generated characters come with one hand bone per side: the fingers are in the mesh but
 * nothing can bend them, so every grip and fist is a flat open hand. At load time this module
 *   1. measures each hand from its own vertices: where the fingers point, which way the palm
 *      faces, which side the thumb is on and where the fingers join the palm. The rig keeps
 *      the frame as `rig.hands`, so the hold layer turns the real palm to the grip whatever
 *      pose the asset was modelled in;
 *   2. adds joints the mesh can bend at: three across the four fingers (the knuckles and the
 *      two finger joints, closing the fingers together like a mitten) and one at the base of
 *      the thumb, and re-weights the hand's vertices to them.
 *
 * One number per hand then closes it (Pose.curl): 0 is the flat bind pose, 1 a fist.
 *
 * How a hand is read. Its longest axis runs along the fingers and its shortest through the
 * palm. Cutting the mesh across the fingers and counting the separate pieces beyond the cut
 * finds the landmarks: near the tips there are three or four pieces (the fingers), and where
 * they join into one the fingers meet the palm; a piece that never reaches the fingertips is
 * the thumb, and where it joins is its base. The knuckles and finger joints sit at fixed
 * shares of the free finger length from there, which does not depend on where the asset's
 * rigger put the wrist bone (it varies by centimetres between the two hands of one model).
 *
 * Everything is measured in character space (rig.ts) from the bind pose. A hand that cannot
 * be measured keeps its single bone and gets a frame estimated from the arm, so nothing
 * downstream has to care.
 */
import * as THREE from 'three';
import type { HandFrame, V3 } from './rig';

/**
 * Finger joints measured from the line where the fingers join the palm, as shares of the
 * free finger length (that line to the longest fingertip): the knuckles lie inside the palm,
 * the middle and end joints along the finger.
 */
const JOINT_AT = [-0.23, 0.32, 0.68] as const;
/** Half-width of the weight blend around each joint, as a share of the free finger length. */
const JOINT_BAND = [0.14, 0.1, 0.085] as const;
/** The joint lines slant: the little finger's joints sit nearer the wrist (rad). */
export const KNUCKLE_SLANT = 0.16;
/** Joint angles at a full fist (rad): knuckles, middle, end. */
const FIST = [1.5, 1.85, 1.25] as const;
/**
 * Where the thumb points at a full fist, as (along the fingers, out of the palm, toward the
 * thumb's side): diagonally across the side of the closed index finger. The thumb is one
 * rigid piece, so it lies on the fist instead of wrapping under it.
 */
const THUMB_FIST = [0.76, 0.64, 0.03] as const;
/** The thumb's joint sits this far inside the hand from where the thumb leaves it (share of the free finger length). */
const THUMB_INSET = 0.15;
/** Skin within this distance of the thumb follows it, less with distance (share of the free finger length). */
const THUMB_REACH = 0.34;
/** The middle of the palm (where a grip is held) lies this far behind the knuckles (share of the free finger length). */
const GRIP_BEHIND = 0.39;
/** A free finger is about 43 % of an adult hand, and a hand about 10.5 % of the height. */
const HAND_PER_HEIGHT = 0.105;
const FINGER_PER_HAND = 0.43;

/** The joints added to one hand; indices into the skinned mesh's skeleton.bones. */
export interface HandBones {
  /** Knuckles, middle joints, end joints. */
  finger: [number, number, number];
  /** Base of the thumb, or -1 when the thumb is not a separate piece of the mesh. */
  thumb: number;
  /** The axis the finger joints close about, in the joints' own space. */
  curlAxis: THREE.Vector3;
  /** The thumb joint's rotation at a full fist, in its own space. */
  thumbFist: THREE.Quaternion;
}

export interface HandBuild {
  frame: HandFrame;
  /** Null when the hand kept its single bone. */
  bones: HandBones | null;
  /** How the hand was read, for tests and debugging. */
  report: {
    vertices: number;
    measured: boolean;
    /** The pose and the thumb's side agree on which way the palm faces (null: only one was available). */
    agree: boolean | null;
    /** Free finger length found in the mesh (m), or 0 when the standard proportion was used. */
    fingers: number;
    /** Most separate fingers seen beyond one cut. */
    pieces: number;
    /** The pose rule's score for the palm side: far from zero when the pose is plain. */
    pose?: number;
    /** Vertices in the piece read as the thumb (0: none found). */
    thumbVertices?: number;
    reason?: string;
  };
}

export interface HandSource {
  id: string;
  /** 0 left, 1 right. */
  side: 0 | 1;
  /** Meshes skinned to one shared skeleton. */
  meshes: THREE.SkinnedMesh[];
  hand: THREE.Bone;
  forearm: THREE.Bone;
  /** Asset space → character space. */
  frame: THREE.Matrix4;
  /** The rotation part of `frame`. */
  rotation: THREE.Quaternion;
  /** Character height (m). */
  height: number;
}

/** One vertex of a mesh that the hand bone moves. */
interface Sample {
  mesh: number;
  index: number;
  /** Weight on the hand bone and its children. */
  w: number;
  /** Welded point this vertex sits on. */
  point: number;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Value at quantile q (0..1) of a list; the list is sorted in place. */
function quantile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  values.sort((a, b) => a - b);
  return values[Math.min(values.length - 1, Math.max(0, Math.round(q * (values.length - 1))))]!;
}

/**
 * Eigenvectors of a symmetric 3×3 matrix (xx, xy, xz, yy, yz, zz) by Jacobi rotations,
 * returned with the largest eigenvalue first.
 */
export function principalAxes(c: readonly number[]): { value: number; axis: THREE.Vector3 }[] {
  const a = [[c[0]!, c[1]!, c[2]!], [c[1]!, c[3]!, c[4]!], [c[2]!, c[4]!, c[5]!]];
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 24; sweep++) {
    const off = Math.abs(a[0]![1]!) + Math.abs(a[0]![2]!) + Math.abs(a[1]![2]!);
    if (off < 1e-14) break;
    for (let p = 0; p < 2; p++) {
      for (let q = p + 1; q < 3; q++) {
        const apq = a[p]![q]!;
        if (Math.abs(apq) < 1e-18) continue;
        const theta = (a[q]![q]! - a[p]![p]!) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const cs = 1 / Math.sqrt(t * t + 1), sn = t * cs;
        for (let k = 0; k < 3; k++) {
          const akp = a[k]![p]!, akq = a[k]![q]!;
          a[k]![p] = cs * akp - sn * akq;
          a[k]![q] = sn * akp + cs * akq;
        }
        for (let k = 0; k < 3; k++) {
          const apk = a[p]![k]!, aqk = a[q]![k]!;
          a[p]![k] = cs * apk - sn * aqk;
          a[q]![k] = sn * apk + cs * aqk;
        }
        for (let k = 0; k < 3; k++) {
          const vkp = v[k]![p]!, vkq = v[k]![q]!;
          v[k]![p] = cs * vkp - sn * vkq;
          v[k]![q] = sn * vkp + cs * vkq;
        }
      }
    }
  }
  return [0, 1, 2]
    .map((i) => ({ value: a[i]![i]!, axis: new THREE.Vector3(v[0]![i]!, v[1]![i]!, v[2]![i]!).normalize() }))
    .sort((x, y) => y.value - x.value);
}

/** Principal axes of a point cloud about its centroid. */
function cloudAxes(points: THREE.Vector3[]): { centre: THREE.Vector3; axes: { value: number; axis: THREE.Vector3 }[] } {
  const centre = new THREE.Vector3();
  for (const p of points) centre.add(p);
  centre.multiplyScalar(1 / Math.max(1, points.length));
  const cov = [0, 0, 0, 0, 0, 0];
  for (const p of points) {
    const x = p.x - centre.x, y = p.y - centre.y, z = p.z - centre.z;
    cov[0] += x * x; cov[1] += x * y; cov[2] += x * z; cov[3] += y * y; cov[4] += y * z; cov[5] += z * z;
  }
  return { centre, axes: principalAxes(cov) };
}

const v3 = (p: THREE.Vector3): V3 => [p.x, p.y, p.z];

/** The frame of a hand that could not be measured: along the forearm, palm toward the body. */
function estimateFrame(wrist: THREE.Vector3, elbow: THREE.Vector3, side: 0 | 1, height: number): HandFrame {
  const dir = wrist.clone().sub(elbow).normalize();
  const medial = new THREE.Vector3(side === 0 ? 1 : -1, 0, 0);
  let palm = medial.clone().addScaledVector(dir, -medial.dot(dir));
  // Arms straight out to the side: the palm faces down.
  if (palm.lengthSq() < 0.09) palm = new THREE.Vector3(0, -1, 0).addScaledVector(dir, dir.y);
  palm.normalize();
  const back = palm.clone().negate();
  const thumb = side === 1 ? new THREE.Vector3().crossVectors(back, dir) : new THREE.Vector3().crossVectors(dir, back);
  const length = HAND_PER_HEIGHT * height;
  const centre = wrist.clone().addScaledVector(dir, 0.33 * length).addScaledVector(palm, 0.012);
  return {
    wrist: v3(wrist), dir: v3(dir), palm: v3(palm), thumb: v3(thumb.normalize()), length, centre: v3(centre),
    halfThickness: 0.007 * height, toKnuckles: GRIP_BEHIND * FINGER_PER_HAND * length, thumbFound: false,
  };
}

/** A piece of the hand beyond a cut: its points and how far toward the fingertips it reaches. */
/** A thumb's middle lies at least this far from the middle of the fingers, in half finger-block widths. */
const THUMB_OUT = 0.5;
/** At least this share of a thumb's points lies on its own side of the fingers' middle. */
const THUMB_ONE_SIDED = 0.85;

interface Piece {
  members: number[];
  reach: number;
}

/** Connected pieces of the points whose `s` exceeds `cut`. */
function piecesBeyond(cut: number, s: Float32Array, links: number[][], minSize: number, seen: Int32Array, stamp: number): Piece[] {
  const out: Piece[] = [];
  const stack: number[] = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i]! <= cut || seen[i] === stamp) continue;
    const members: number[] = [];
    let reach = -Infinity;
    stack.push(i);
    seen[i] = stamp;
    while (stack.length) {
      const x = stack.pop()!;
      members.push(x);
      if (s[x]! > reach) reach = s[x]!;
      for (const y of links[x]!) {
        if (s[y]! > cut && seen[y] !== stamp) {
          seen[y] = stamp;
          stack.push(y);
        }
      }
    }
    if (members.length >= minSize) out.push({ members, reach });
  }
  return out;
}

/** Distance over the mesh from a set of points to every other point (m); Infinity where unreached. */
function surfaceDistance(from: Iterable<number>, points: THREE.Vector3[], links: number[][], limit: number): Float32Array {
  const d = new Float32Array(points.length).fill(Infinity);
  const done = new Uint8Array(points.length);
  for (const i of from) d[i] = 0;
  // Plain Dijkstra: a hand has under two thousand points.
  for (;;) {
    let best = -1, bestD = limit;
    for (let i = 0; i < d.length; i++) {
      if (!done[i] && d[i]! < bestD) {
        bestD = d[i]!;
        best = i;
      }
    }
    if (best < 0) break;
    done[best] = 1;
    for (const y of links[best]!) {
      const nd = bestD + points[best]!.distanceTo(points[y]!);
      if (nd < d[y]!) d[y] = nd;
    }
  }
  return d;
}

/**
 * Measure one hand, add its finger joints under the hand bone (the meshes get a new skeleton
 * that includes them) and re-weight its vertices.
 */
export function buildHand(src: HandSource): HandBuild {
  const { meshes, hand, forearm, side, height } = src;
  const bones = meshes[0]!.skeleton.bones;
  const handIdx = new Set<number>();
  hand.traverse((o) => {
    const i = bones.indexOf(o as THREE.Bone);
    if (i >= 0) handIdx.add(i);
  });
  const handBone = bones.indexOf(hand);
  const wrist = hand.getWorldPosition(new THREE.Vector3()).applyMatrix4(src.frame);
  const elbow = forearm.getWorldPosition(new THREE.Vector3()).applyMatrix4(src.frame);
  const fallback = (reason: string, vertices = 0): HandBuild => ({
    frame: estimateFrame(wrist, elbow, side, height),
    bones: null,
    report: { vertices, measured: false, agree: null, fingers: 0, pieces: 0, reason },
  });
  if (handBone < 0) return fallback('hand bone not in the skeleton');

  // --- the hand's vertices, welded into points ---------------------------------------------
  // Exporters split a vertex wherever its texture coordinates differ; welding by position
  // makes the mesh one surface again, and gives the copies of a vertex the same weights.
  const samples: Sample[] = [];
  const points: THREE.Vector3[] = [];
  const weight: number[] = [];
  const pointOf = new Map<string, number>();
  const sampleOf: Map<number, number>[] = meshes.map(() => new Map());
  const tmp = new THREE.Vector3();
  meshes.forEach((m, mi) => {
    const si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight;
    if (!si || !sw) return;
    for (let i = 0; i < si.count; i++) {
      let w = 0;
      for (let c = 0; c < 4; c++) if (handIdx.has(si.getComponent(i, c))) w += sw.getComponent(i, c);
      if (w < 0.02) continue;
      m.getVertexPosition(i, tmp).applyMatrix4(m.matrixWorld).applyMatrix4(src.frame);
      const key = `${Math.round(tmp.x * 2e4)},${Math.round(tmp.y * 2e4)},${Math.round(tmp.z * 2e4)}`;
      let point = pointOf.get(key);
      if (point === undefined) {
        point = points.length;
        pointOf.set(key, point);
        points.push(tmp.clone());
        weight.push(w);
      } else if (w > weight[point]!) weight[point] = w;
      sampleOf[mi]!.set(i, samples.length);
      samples.push({ mesh: mi, index: i, w, point });
    }
  });
  const solid = points.filter((_, i) => weight[i]! >= 0.5);
  if (solid.length < 60) return fallback('too few hand vertices', samples.length);

  // Edges between points, from the triangles that lie wholly in the hand.
  const linkSets: Set<number>[] = points.map(() => new Set());
  meshes.forEach((m, mi) => {
    const index = m.geometry.index, map = sampleOf[mi]!;
    const count = index ? index.count : m.geometry.attributes.position!.count;
    for (let t = 0; t + 2 < count; t += 3) {
      const a = map.get(index ? index.getX(t) : t), b = map.get(index ? index.getX(t + 1) : t + 1), c = map.get(index ? index.getX(t + 2) : t + 2);
      if (a === undefined || b === undefined || c === undefined) continue;
      const pa = samples[a]!.point, pb = samples[b]!.point, pc = samples[c]!.point;
      if (pa !== pb) { linkSets[pa]!.add(pb); linkSets[pb]!.add(pa); }
      if (pb !== pc) { linkSets[pb]!.add(pc); linkSets[pc]!.add(pb); }
      if (pa !== pc) { linkSets[pa]!.add(pc); linkSets[pc]!.add(pa); }
    }
  });
  const links = linkSets.map((s) => [...s]);

  // --- axes: the longest runs along the fingers, the shortest through the palm ---------------
  const dir = new THREE.Vector3(), through = new THREE.Vector3(), across = new THREE.Vector3();
  const s = new Float32Array(points.length);
  let tip = 0;
  /** Fit the axes to a set of points; false when it is not hand-shaped. */
  const fit = (cloud: THREE.Vector3[]): boolean => {
    const { centre, axes } = cloudAxes(cloud);
    // A hand is clearly longer than wide and clearly wider than thick.
    if (!(axes[0]!.value > axes[1]!.value * 1.35) || !(axes[1]!.value > axes[2]!.value * 1.6)) return false;
    dir.copy(axes[0]!.axis);
    if (dir.dot(tmp.subVectors(centre, wrist)) < 0) dir.negate();
    through.copy(axes[2]!.axis).addScaledVector(dir, -axes[2]!.axis.dot(dir)).normalize();
    across.crossVectors(dir, through).normalize();
    for (let i = 0; i < points.length; i++) s[i] = tmp.subVectors(points[i]!, wrist).dot(dir);
    tip = quantile(Array.from(s).filter((_, i) => weight[i]! >= 0.5), 0.997);
    return true;
  };
  if (!fit(solid)) return fallback('no clear hand axes', samples.length);
  if (!(tip > 0.07 * height && tip < 0.15 * height)) return fallback(`implausible hand length ${tip.toFixed(3)} m`, samples.length);

  // --- pieces beyond cuts across the fingers --------------------------------------------------
  const nominal = HAND_PER_HEIGHT * height;
  const seen = new Int32Array(points.length);
  let stamp = 0;
  /**
   * Walk back from the fingertips. `web` is the deepest cut that still has three fingers
   * apart; `thumbPiece` the piece that never reaches the fingertips and sticks out to one side
   * of the fingers, at the deepest cut where it is still apart from the rest.
   */
  const read = () => {
    let web = -1, most = 0;
    let fingersSeen = false;
    // Every piece that stays short of the fingertips, as it was at its deepest cut. A piece
    // keeps its far end while the cut moves back, so that names it.
    const short = new Map<number, { piece: Piece; cut: number }>();
    const step = 0.0125 * nominal;
    for (let back = step; back < 0.8 * tip; back += step) {
      const cut = tip - back;
      const pieces = piecesBeyond(cut, s, links, 5, seen, ++stamp);
      // A finger reaches (nearly) to the fingertips; the little finger ends about a fifth of
      // a hand short of the middle one, the thumb much shorter.
      const fingers = pieces.filter((p) => p.reach > tip - 0.27 * nominal);
      const others = pieces.filter((p) => p.reach <= tip - 0.27 * nominal && p.members.length >= 10);
      if (fingers.length > most) most = fingers.length;
      if (fingers.length >= 3) {
        fingersSeen = true;
        web = back;
      }
      // Once the fingers have joined, a separate piece on its own may be the thumb.
      if (fingersSeen && fingers.length <= 2) for (const p of others) short.set(Math.round(p.reach * 1e5), { piece: p, cut });
    }
    // The thumb lies wholly to one side of the fingers. A cuff, a watch or a bracelet also ends
    // short of the fingertips, but it wraps the hand: its points sit on both sides of the
    // middle (street-f's jacket cuff was once taken for her thumb, on both hands).
    let thumbPiece: Piece | null = null;
    let thumbCut = 0;
    if (short.size > 0) {
      const off = (i: number) => tmp.subVectors(points[i]!, wrist).dot(across);
      // The fingers alone: beyond the reach of any thumb.
      const fingerSide: number[] = [];
      for (let i = 0; i < points.length; i++) if (weight[i]! >= 0.5 && s[i]! > 0.75 * tip) fingerSide.push(off(i));
      if (fingerSide.length >= 12) {
        const lo = quantile(fingerSide, 0.02), hi = quantile(fingerSide, 0.98);
        const mid = (lo + hi) / 2, half = Math.max((hi - lo) / 2, 1e-4);
        let bestOut = THUMB_OUT;
        for (const { piece, cut } of short.values()) {
          let mean = 0;
          for (const i of piece.members) mean += off(i);
          mean = mean / piece.members.length - mid;
          let same = 0;
          for (const i of piece.members) if ((off(i) - mid) * mean > 0) same++;
          const out = Math.abs(mean) / half;
          if (same < THUMB_ONE_SIDED * piece.members.length || out <= bestOut) continue;
          bestOut = out;
          thumbPiece = piece;
          thumbCut = cut;
        }
      }
    }
    return { web, most, thumbPiece, thumbCut };
  };
  let found = read();
  if (found.thumbPiece) {
    // A thumb held away from the hand pulls the long axis toward itself: fit again without it.
    const inThumb = new Set(found.thumbPiece.members);
    const rest = points.filter((_, i) => weight[i]! >= 0.5 && !inThumb.has(i));
    const before = { dir: dir.clone(), through: through.clone(), across: across.clone(), s: s.slice(), tip };
    if (rest.length >= 60 && fit(rest)) {
      const again = read();
      if (again.web > 0) found = { ...again, thumbPiece: again.thumbPiece ?? found.thumbPiece, thumbCut: again.thumbPiece ? again.thumbCut : found.thumbCut };
    } else {
      dir.copy(before.dir);
      through.copy(before.through);
      across.copy(before.across);
      s.set(before.s);
      tip = before.tip;
    }
  }
  // Free finger length: as found, when it is a believable share of a hand.
  const measuredFingers = found.web > 0.3 * nominal && found.web < 0.56 * nominal ? found.web : 0;
  const fingerLen = measuredFingers || FINGER_PER_HAND * nominal;
  const webAt = tip - fingerLen;

  // --- the thumb's side and which way the palm faces -----------------------------------------
  const lateral = (p: THREE.Vector3) => (p.x - wrist.x) * across.x + (p.y - wrist.y) * across.y + (p.z - wrist.z) * across.z;
  const fingerSide = points.filter((_, i) => weight[i]! >= 0.5 && s[i]! > webAt + 0.1 * fingerLen).map(lateral);
  if (fingerSide.length < 12) return fallback('no fingers found', samples.length);
  const fingerMid = (quantile(fingerSide, 0.02) + quantile(fingerSide, 0.98)) / 2;
  let thumbSign = 0;
  const thumbSet = new Set<number>(found.thumbPiece?.members ?? []);
  if (found.thumbPiece) {
    let m = 0;
    for (const i of found.thumbPiece.members) m += lateral(points[i]!);
    thumbSign = Math.sign(m / found.thumbPiece.members.length - fingerMid) || 1;
  }
  // By the pose: arms out or down with the palms down or toward the body, so the back of the
  // hand faces up and away from the body.
  const outward = wrist.x >= 0 ? 1 : -1;
  const poseScore = through.y + 0.5 * outward * through.x;
  const poseSign = Math.abs(poseScore) > 0.15 ? Math.sign(poseScore) : 0;
  // By the thumb: on a right hand the back is at fingers × thumb, on a left at thumb × fingers.
  let thumbBackSign = 0;
  if (thumbSign !== 0) {
    const t = across.clone().multiplyScalar(thumbSign);
    const b = side === 1 ? new THREE.Vector3().crossVectors(dir, t) : new THREE.Vector3().crossVectors(t, dir);
    thumbBackSign = Math.sign(b.dot(through)) || 1;
  }
  const agree = poseSign !== 0 && thumbBackSign !== 0 ? poseSign === thumbBackSign : null;
  const backSign = thumbBackSign !== 0 ? thumbBackSign : poseSign !== 0 ? poseSign : 1;
  const back = through.clone().multiplyScalar(backSign);
  const palm = back.clone().negate();
  const thumb = side === 1 ? new THREE.Vector3().crossVectors(back, dir) : new THREE.Vector3().crossVectors(dir, back);
  thumb.normalize();
  const frame: HandFrame = {
    wrist: v3(wrist), dir: v3(dir), palm: v3(palm), thumb: v3(thumb), length: tip,
    centre: v3(wrist.clone().addScaledVector(dir, 0.33 * tip).addScaledVector(palm, 0.012)), halfThickness: 0.007 * height,
    toKnuckles: GRIP_BEHIND * fingerLen, thumbFound: thumbSet.size > 0,
  };
  const report: HandBuild['report'] = { vertices: samples.length, measured: true, agree, fingers: measuredFingers, pieces: found.most, pose: poseScore, thumbVertices: thumbSet.size };

  // --- how much of each point is the thumb ----------------------------------------------------
  const tOf = (p: THREE.Vector3) => (p.x - wrist.x) * thumb.x + (p.y - wrist.y) * thumb.y + (p.z - wrist.z) * thumb.z;
  const dOf = (p: THREE.Vector3) => (p.x - wrist.x) * back.x + (p.y - wrist.y) * back.y + (p.z - wrist.z) * back.z;
  const thumbShare = new Float32Array(points.length);
  let thumbCentre: THREE.Vector3 | null = null;
  const thumbAxis = new THREE.Vector3();
  if (thumbSet.size > 0) {
    const members = found.thumbPiece!.members;
    // Where the thumb leaves the hand: its points nearest the cut.
    const base = new THREE.Vector3();
    let n = 0;
    for (const i of members) {
      if (s[i]! > found.thumbCut + 0.06 * fingerLen) continue;
      base.add(points[i]!);
      n++;
    }
    if (n === 0) for (const i of members) base.add(points[i]!);
    base.multiplyScalar(1 / (n || members.length));
    // Its direction: from there to its far end (the mean of its farthest points, which holds
    // for a short stub as well as a long thumb).
    const far = members.map((i) => points[i]!.distanceTo(base));
    const cutoff = quantile(far.slice(), 0.85);
    const end = new THREE.Vector3();
    n = 0;
    members.forEach((i, k) => {
      if (far[k]! < cutoff) return;
      end.add(points[i]!);
      n++;
    });
    thumbAxis.copy(end.multiplyScalar(1 / Math.max(1, n))).sub(base);
    if (thumbAxis.lengthSq() < 1e-8) thumbAxis.copy(dir);
    thumbAxis.normalize();
    // The joint lies just inside the hand, behind where the thumb leaves it.
    thumbCentre = base.clone().addScaledVector(thumbAxis, -THUMB_INSET * fingerLen);
    const along = tmp.subVectors(thumbCentre, wrist).dot(dir);
    if (along < 0.03 * tip) thumbCentre.addScaledVector(dir, 0.03 * tip - along);
    // The thumb itself moves whole; the ball of the thumb follows less the farther over the
    // skin it is from the thumb, and the fingers' side of the cut not at all.
    const reach = THUMB_REACH * fingerLen;
    const d = surfaceDistance(thumbSet, points, links, reach);
    for (let i = 0; i < points.length; i++) {
      if (thumbSet.has(i)) thumbShare[i] = 1;
      else if (d[i]! < reach) thumbShare[i] = (1 - smooth(0, reach, d[i]!)) * (1 - smooth(found.thumbCut - 0.06 * fingerLen, found.thumbCut + 0.12 * fingerLen, s[i]!));
    }
  }

  // --- the middle of the palm ----------------------------------------------------------------
  {
    const station = webAt + (JOINT_AT[0] - GRIP_BEHIND) * fingerLen;
    const depths: number[] = [], sides: number[] = [];
    for (let i = 0; i < points.length; i++) {
      if (weight[i]! < 0.5 || thumbShare[i]! > 0.3 || Math.abs(s[i]! - station) > 0.12 * fingerLen) continue;
      depths.push(dOf(points[i]!));
      sides.push(tOf(points[i]!));
    }
    if (depths.length >= 8) {
      const lo = quantile(depths, 0.05), hi = quantile(depths, 0.95);
      const side = (quantile(sides, 0.03) + quantile(sides, 0.97)) / 2;
      frame.centre = v3(wrist.clone().addScaledVector(dir, station).addScaledVector(thumb, side).addScaledVector(back, (lo + hi) / 2));
      frame.halfThickness = Math.min(0.012 * height, Math.max(0.004 * height, (hi - lo) / 2));
    }
  }

  // --- finger joints -------------------------------------------------------------------------
  // Each joint is a line across the fingers, slanted so the little finger bends nearer the
  // wrist; `beyond` is the unit vector square to it, toward the fingertips.
  const tFingers = points.filter((_, i) => weight[i]! >= 0.5 && s[i]! > webAt + 0.1 * fingerLen && thumbShare[i]! < 0.3).map(tOf);
  const tMid = (quantile(tFingers, 0.02) + quantile(tFingers, 0.98)) / 2;
  const cosS = Math.cos(KNUCKLE_SLANT), sinS = Math.sin(KNUCKLE_SLANT);
  const beyond = dir.clone().multiplyScalar(cosS).addScaledVector(thumb, -sinS);
  /** How far a point lies past joint k (m), measured square to the joint line. */
  const past = (i: number, k: number) => (s[i]! - (webAt + JOINT_AT[k]! * fingerLen)) * cosS - (tOf(points[i]!) - tMid) * sinS;
  const centres: THREE.Vector3[] = [];
  for (let k = 0; k < 3; k++) {
    let depth = 0, n = 0;
    for (let i = 0; i < points.length; i++) {
      if (weight[i]! < 0.5 || thumbShare[i]! > 0.3 || Math.abs(past(i, k)) > 0.12 * fingerLen) continue;
      depth += dOf(points[i]!);
      n++;
    }
    if (n < 6) return { frame, bones: null, report: { ...report, reason: 'no vertices at a finger joint' } };
    centres.push(wrist.clone().addScaledVector(dir, webAt + JOINT_AT[k]! * fingerLen).addScaledVector(thumb, tMid).addScaledVector(back, depth / n));
  }

  // --- bones -----------------------------------------------------------------------------------
  // New bones hang under the hand with no rotation of their own, so one axis in the hand
  // bone's space serves the whole chain.
  const toAsset = src.frame.clone().invert();
  const prefix = side === 0 ? 'Left' : 'Right';
  const added: THREE.Bone[] = [];
  const make = (name: string, parent: THREE.Bone, at: THREE.Vector3): THREE.Bone => {
    const b = new THREE.Bone();
    b.name = name;
    parent.add(b);
    b.position.copy(parent.worldToLocal(at.clone().applyMatrix4(toAsset)));
    b.updateMatrixWorld(true);
    added.push(b);
    return b;
  };
  const first = bones.length;
  const f1 = make(`${prefix}Fingers1`, hand, centres[0]!);
  const f2 = make(`${prefix}Fingers2`, f1, centres[1]!);
  make(`${prefix}Fingers3`, f2, centres[2]!);
  const thumbIndex = thumbCentre ? first + 3 : -1;
  if (thumbCentre) make(`${prefix}Thumb`, hand, thumbCentre);
  rebindWithBones(meshes, added, hand);

  const handWorld = src.rotation.clone().multiply(hand.getWorldQuaternion(new THREE.Quaternion()));
  const toLocal = handWorld.clone().invert();
  // Closing turns `beyond` toward the palm.
  const curlAxis = new THREE.Vector3().crossVectors(beyond, palm).normalize().applyQuaternion(toLocal);
  // The thumb turns the short way from where it points now to where it lies on a fist.
  const thumbFist = new THREE.Quaternion();
  if (thumbCentre) {
    const target = dir.clone().multiplyScalar(THUMB_FIST[0]).addScaledVector(palm, THUMB_FIST[1]).addScaledVector(thumb, THUMB_FIST[2]).normalize();
    thumbFist.setFromUnitVectors(thumbAxis, target);
    thumbFist.premultiply(toLocal).multiply(handWorld);
  }

  // --- weights ---------------------------------------------------------------------------------
  // Only the hand bone's share of each vertex is handed on; what the forearm holds stays.
  const slots: { bone: number; w: number }[] = [];
  const band = (i: number, k: number) => smooth(-JOINT_BAND[k]!, JOINT_BAND[k]!, past(i, k) / fingerLen);
  for (const sm of samples) {
    const m = meshes[sm.mesh]!;
    const si = m.geometry.attributes.skinIndex as THREE.BufferAttribute, sw = m.geometry.attributes.skinWeight as THREE.BufferAttribute;
    slots.length = 0;
    let share = 0;
    for (let c = 0; c < 4; c++) {
      const b = si.getComponent(sm.index, c), w = sw.getComponent(sm.index, c);
      if (w <= 0) continue;
      if (handIdx.has(b)) share += w;
      else slots.push({ bone: b, w });
    }
    const i = sm.point;
    const th = thumbIndex >= 0 ? thumbShare[i]! : 0;
    const u1 = band(i, 0), u2 = band(i, 1), u3 = band(i, 2);
    const rest = share * (1 - th);
    slots.push({ bone: handBone, w: rest * (1 - u1) });
    slots.push({ bone: first, w: rest * u1 * (1 - u2) });
    slots.push({ bone: first + 1, w: rest * u1 * u2 * (1 - u3) });
    slots.push({ bone: first + 2, w: rest * u1 * u2 * u3 });
    if (thumbIndex >= 0) slots.push({ bone: thumbIndex, w: share * th });
    writeWeights(si, sw, sm.index, slots);
  }
  for (const m of meshes) {
    (m.geometry.attributes.skinIndex as THREE.BufferAttribute).needsUpdate = true;
    (m.geometry.attributes.skinWeight as THREE.BufferAttribute).needsUpdate = true;
  }

  return { frame, bones: { finger: [first, first + 1, first + 2], thumb: thumbIndex, curlAxis, thumbFist }, report };
}

/** Keep the four largest influences, summing to exactly one in the attribute's own precision. */
function writeWeights(si: THREE.BufferAttribute, sw: THREE.BufferAttribute, index: number, slots: { bone: number; w: number }[]): void {
  slots.sort((a, b) => b.w - a.w);
  const kept = slots.slice(0, 4).filter((x) => x.w > 0.003);
  let sum = 0;
  for (const x of kept) sum += x.w;
  if (!(sum > 0)) return;
  // Normalised integer attributes: whole steps that add up to the full range.
  const array = sw.array as ArrayLike<number>;
  const steps = sw.normalized ? (array instanceof Uint8Array ? 255 : array instanceof Uint16Array ? 65535 : 0) : 0;
  const out = [0, 0, 0, 0];
  if (steps > 0) {
    let used = 0;
    for (let i = 0; i < kept.length; i++) {
      out[i] = Math.round((kept[i]!.w / sum) * steps);
      used += out[i]!;
    }
    out[0]! += steps - used;
    for (let i = 0; i < 4; i++) out[i] = out[i]! / steps;
  } else {
    for (let i = 0; i < kept.length; i++) out[i] = kept[i]!.w / sum;
  }
  si.setXYZW(index, kept[0]?.bone ?? 0, kept[1]?.bone ?? 0, kept[2]?.bone ?? 0, kept[3]?.bone ?? 0);
  sw.setXYZW(index, out[0]!, out[1]!, out[2]!, out[3]!);
}

/**
 * Give the meshes a skeleton that includes `added` (bones already parented, in bind pose).
 * Their inverse bind matrices are taken in the same space as the existing bones', so the bind
 * pose is unchanged.
 */
function rebindWithBones(meshes: THREE.SkinnedMesh[], added: THREE.Bone[], reference: THREE.Bone): void {
  if (added.length === 0) return;
  const old = meshes[0]!.skeleton;
  const ref = old.bones.indexOf(reference);
  // Mesh space → bind space, as the existing skin defines it (the stored vertices may be
  // quantised, with the scale folded into the inverse bind matrices).
  const space = new THREE.Matrix4().multiplyMatrices(reference.matrixWorld, old.boneInverses[ref]!);
  const inverses = old.boneInverses.map((m) => m.clone());
  for (const b of added) inverses.push(new THREE.Matrix4().copy(b.matrixWorld).invert().multiply(space));
  const skeleton = new THREE.Skeleton([...old.bones, ...added], inverses);
  for (const m of meshes) m.bind(skeleton, m.bindMatrix);
  old.dispose();
}

/** Close a hand's joints by `curl` (0 flat .. 1 fist). */
export function poseHand(bones: THREE.Bone[], hand: HandBones, curl: number): void {
  const c = Math.min(1, Math.max(0, curl));
  for (let k = 0; k < 3; k++) bones[hand.finger[k]!]!.quaternion.setFromAxisAngle(hand.curlAxis, FIST[k]! * c);
  if (hand.thumb >= 0) bones[hand.thumb]!.quaternion.identity().slerp(hand.thumbFist, c);
}
