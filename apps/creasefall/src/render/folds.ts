import {
  DoubleSide, DynamicDrawUsage, Group, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, MeshBasicNodeMaterial,
} from 'three/webgpu';
import type { BufferAttribute } from 'three/webgpu';
import {
  Fn, attribute, cameraPosition, exp, float, max, min, mix, normalLocal, normalWorld, positionLocal, positionWorld, select, smoothstep, texture, uniform, uv, varying, vec3, vec4,
} from 'three/tsl';
import { BALANCE, DT, STOCKS } from '../config/balance.ts';
import type { Stock } from '../config/balance.ts';
import type { Vec3 } from '../core/math.ts';
import type { FoldTarget, Piece } from '../sim/build.ts';
import { DIRS } from '../sim/build.ts';
import { BRIDGE, DOME, PANEL, cutOutline } from '../sim/pieceShapes.ts';
import type { Fighter } from '../sim/fighter.ts';
import type { Sim } from '../sim/sim.ts';
import type { PieceKind, SimEvent } from '../sim/types.ts';
import { FRAMES, VARIANTS, ghostGeometry, pieceGeometry, variantOf } from './foldModels.ts';
import { PAPER, hex, mixRgb } from './palette.ts';
import type { AccentSet, Rgb } from './palette.ts';
import { paperMaterial } from './paper.ts';
import type { Node, PaperWorld } from './paper.ts';
import type { Streaks } from './particles.ts';

const STRIDE = 12;
const lin = (c: Rgb): Node => vec3(c[0] ** 2.2, c[1] ** 2.2, c[2] ** 2.2) as Node;

/** Sheet, turned-over hem and cut-away flap of each paper stock. */
export const STOCK_TONES: readonly [Rgb, Rgb, Rgb][] = [
  [mixRgb(PAPER.kraft, PAPER.cream, 0.42), PAPER.milk, PAPER.coral],
  [PAPER.foil, mixRgb(PAPER.foil, PAPER.dusk, 0.5), PAPER.milk],
  [PAPER.vellum, PAPER.milk, PAPER.mist],
];
/** What flies off each stock when it is hit. */
export const STOCK_SCRAPS: readonly (readonly Rgb[])[] = [
  [mixRgb(PAPER.kraft, PAPER.cream, 0.42), PAPER.kraft, PAPER.milk], [PAPER.foil, PAPER.milk, PAPER.dusk], [PAPER.vellum, PAPER.milk, PAPER.mist],
];

/** How long a piece takes to open, and how long the remains of one stay in the air. */
const OPEN = 0.2, CRUMPLE = 0.42, TUMBLE = 1.3;

/**
 * Everything that moves is a function of when it happened, so a standing piece costs no work at all:
 * the simulation's own clock is the only thing that changes from frame to frame.
 */
function motion(kind: PieceKind, now: Node): { position: Node; when: Node; wear: Node } {
  const at = attribute('iAt', 'vec4') as Node, when = attribute('iWhen', 'vec4') as Node, how = attribute('iHow', 'vec4') as Node;
  const position = Fn(() => {
    const p = vec3(positionLocal as Node).toVar() as Node, n = vec3(normalLocal as Node).toVar() as Node;
    const since = (x: Node): Node => max((now as Node).sub(x), 0);
    const seed = how.w;

    // Flaps swing from over the opening to lying back against the sheet.
    const swing = attribute('swing', 'vec4') as Node;
    const swings = swing.w.greaterThan(0.01);
    const f3 = kind === DOME ? [0, 0.06, -1] : FRAMES[kind as 0 | 1 | 2].out.map((v) => (kind === PANEL ? v : -v));
    const out = vec3(f3[0]!, f3[1]!, f3[2]!) as Node;
    const l = swing.xyz.length(), full = swing.w;
    const c = since(when.w).div(0.2).clamp(0, 1), turn = full.mul(float(1).sub(float(1).sub(c).pow(3)));
    const arm = (a: Node): Node => swing.xyz.mul(a.cos()).add(out.mul(l.mul(a.sin())));
    p.assign(select(swings, p.sub(arm(full)).add(arm(turn)), p));

    // Opening out: an accordion pulled flat, or for a dome a lantern pushed up.
    const t = since(when.y).div(OPEN).clamp(0, 1), u = t.sub(1);
    const k = u.mul(u).mul(u.mul(2.5).add(1.5)).add(1);
    const shut = float(1).sub(min(k, 1).mul(min(k, 1))).max(0).sqrt();
    if (kind === DOME) {
      const a = float(1).sub(min(k, 1)).mul(1.5), ca = a.cos() as Node, sa = a.sin() as Node, r = mix(0.3, 1, k as Node) as Node;
      p.assign(vec3((p.x.mul(ca) as Node).add(p.z.mul(sa)).mul(r), p.y.mul(k), (p.z.mul(ca) as Node).sub(p.x.mul(sa)).mul(r)));
    } else {
      const f = FRAMES[kind as 0 | 1 | 2], along = vec3(...f.along) as Node;
      const s = p.sub(vec3(...f.from)).dot(along), q = s.div(f.strip), zig = q.mul(0.5).fract().sub(0.5).abs().mul(2);
      p.addAssign(along.mul(s.mul(k.sub(1))));
      p.addAssign(vec3(...f.out).mul(float(1).sub(zig).mul(shut).mul(f.strip * 0.62)));
    }

    // A hit travels through the sheet; a worn one never lies quite flat again.
    const h = since(when.z), knock = exp(h.mul(-10)).mul(h.mul(52).sin()).mul(0.085);
    const mid = kind === DOME ? float(0.8) : float(1).sub(p.x.mul(0.5).pow(2)).max(0);
    const warp = p.x.mul(2.3).add(p.y.mul(3.1)).add(p.z.mul(2.7)).add(seed.mul(9)).sin().mul(how.x).mul(0.11);
    const face = kind === DOME ? vec3(p.x, 0.2, p.z).normalize() : vec3(...FRAMES[kind as 0 | 1 | 2].out);
    p.addAssign(face.mul(knock.mul(mid).add(warp)));

    // Nothing holds it up any more: it trembles, then goes.
    const loose = (now as Node).greaterThan(how.y).select(1, 0).mul(how.y.greaterThan(0).select(1, 0));
    p.x.addAssign(p.y.mul(0.02).add(0.012).mul((now as Node).mul(70).add(seed.mul(20)).sin()).mul(loose));

    const centre = vec3(0, kind === BRIDGE ? 0 : 1.6, 0);
    const gone = how.z.greaterThan(0).select(1, 0), g = since(how.z).mul(gone);
    const broke = seed.lessThan(0), life = select(broke, float(CRUMPLE), float(TUMBLE));
    const age = g.div(life).clamp(0, 1);
    const size = select(broke, float(1).sub(age.mul(age.mul(0.4).add(0.6))), float(1).sub(smoothstep(0.35, 1, age).mul(0.92)));
    const rough = p.x.mul(5).add(p.y.mul(4)).add(p.z.mul(6)).add(seed.mul(17)).sin().mul(age).mul(0.55);
    const spin = g.mul(select(broke, float(2.2), seed.mul(2.4).add(1.6)));
    const axis = vec3(seed.mul(40).sin(), 0, seed.mul(40).cos()) as Node;
    const roll = (v: Node): Node => v.mul(spin.cos()).add(axis.cross(v).mul(spin.sin())).add(axis.mul(axis.dot(v).mul(float(1).sub(spin.cos()))));
    const away = roll(p.sub(centre).add(face.mul(rough)).mul(size)).add(centre);
    p.assign(mix(p, away, gone));
    n.assign(select(gone.greaterThan(0.5), roll(n), n));

    const cs = at.w.cos(), sn = at.w.sin();
    const yaw = (v: Node): Node => vec3(v.x.mul(cs).add(v.z.mul(sn)), v.y, v.z.mul(cs).sub(v.x.mul(sn)));
    normalLocal.assign(yaw(n));
    const w = yaw(p).add(at.xyz).toVar();
    w.y.subAssign(g.mul(g).mul(select(broke, float(2.5), float(8))));
    return w;
  })();
  return { position, when, wear: how.x };
}

/** Instances of one shape in one kind of paper. */
class Batch {
  readonly mesh: Mesh;
  private readonly data: Float32Array;
  private readonly buffer: InstancedInterleavedBuffer;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly capacity: number;
  count = 0;

  constructor(base: { attributes: Record<string, unknown> }, material: Node, capacity: number, name: string) {
    this.capacity = capacity;
    for (const [k, a] of Object.entries(base.attributes)) this.geometry.setAttribute(k, a as BufferAttribute);
    this.data = new Float32Array(capacity * STRIDE);
    this.buffer = new InstancedInterleavedBuffer(this.data, STRIDE);
    this.buffer.setUsage(DynamicDrawUsage);
    ['iAt', 'iWhen', 'iHow'].forEach((n, i) => this.geometry.setAttribute(n, new InterleavedBufferAttribute(this.buffer, 4, i * 4)));
    this.geometry.instanceCount = 0;
    this.mesh = new Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.visible = false;
    this.mesh.name = name;
  }

  add(p: Piece, turns: number, gone: number, seed: number, whole = false): void {
    if (this.count >= this.capacity) return;
    const j = this.count++ * STRIDE, D = this.data, s = STOCKS[p.stock];
    D[j] = p.x; D[j + 1] = p.y; D[j + 2] = p.z; D[j + 3] = p.yaw + (turns * Math.PI) / 2;
    D[j + 4] = p.stock; D[j + 5] = whole ? -99 : p.born * DT; D[j + 6] = p.hitTick * DT; D[j + 7] = p.cutTick * DT;
    D[j + 8] = Math.min(1, p.hurt / s.max); D[j + 9] = p.fallAt >= 0 ? 0.001 : 0; D[j + 10] = gone; D[j + 11] = seed;
  }

  commit(): void {
    this.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    if (!this.count) return;
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, this.count * STRIDE);
    this.buffer.needsUpdate = true;
  }
}

function pieceMaterial(world: PaperWorld, kind: PieceKind, now: Node, clear: boolean): Node {
  const { position, when, wear } = motion(kind, now);
  const slot = (attribute('tone', 'vec4') as Node).w.mul(8), own = (attribute('tone', 'vec4') as Node).rgb.pow(vec3(2.2));
  const pick = (tones: readonly [Rgb, Rgb, Rgb]): Node => select(slot.lessThan(1.5), lin(tones[0]), select(slot.lessThan(2.5), lin(tones[1]), lin(tones[2])));
  const tone = clear ? pick(STOCK_TONES[2]!) : select(when.x.lessThan(0.5), pick(STOCK_TONES[0]!), pick(STOCK_TONES[1]!));
  const foil = varying(when.x.greaterThan(0.5).and(when.x.lessThan(1.5)).select(1, 0)) as Node;
  const worn = varying(wear) as Node, hit = varying(exp(max((now as Node).sub(when.z), 0).mul(-16))) as Node;
  const m = paperMaterial(world, {
    position, color: varying(tone.mul(own)) as Node, gloss: clear ? float(0.12) : foil.mul(0.95),
    flash: hit.mul(vec3(0.075, 0.068, 0.055)), creaseWidth: 0.014, uvScale: 1,
  }) as unknown as Node;

  // Damage tears the face of the sheet: rough patches spread, with dark cracks at their edges.
  const at = (uv() as Node).mul(0.31), noise = (texture(world.grain, at) as Node).g.mul(0.72).add((texture(world.grain, at.mul(3.3)) as Node).g.mul(0.28));
  const reach = worn.mul(0.62).add(0.12);
  const torn = float(1).sub(smoothstep(reach.sub(0.02), reach, noise)).mul(worn.greaterThan(0.02).select(1, 0));
  const crack = float(1).sub(smoothstep(0.004, 0.016, noise.sub(reach).abs())).mul(worn.greaterThan(0.02).select(1, 0));
  let base = m.colorNode;
  if (!clear) {
    // Foil mirrors the pale sky, the warm horizon and the dark ground in broad, crumpled bands.
    const n = (normalWorld as Node).add((texture(world.grain, (uv() as Node).mul(0.6)) as Node).ba.sub(0.5).mul(0.55).xyx).normalize();
    const eye = (positionWorld as Node).sub(cameraPosition).normalize(), up = eye.sub(n.mul(eye.dot(n).mul(2))).y;
    const warm = mix(vec3(0.95, 0.72, 0.52), vec3(0.86, 0.92, 0.93), smoothstep(0.12, 0.5, up) as Node) as Node;
    const sky = mix(vec3(0.17, 0.22, 0.27), warm, smoothstep(-0.16, 0.1, up) as Node) as Node;
    base = vec4(mix(base.rgb, base.rgb.mul(0.42).add(sky.mul(0.5)) as Node, foil) as Node, 1) as Node;
  }
  const face = mix(base.rgb, base.rgb.mul(0.74).add(vec3(0.05, 0.035, 0.02)), torn);
  m.colorNode = vec4(mix(face, face.mul(vec3(0.3, 0.27, 0.27)), crack.mul(0.8)), 1);
  if (clear) {
    m.transparent = true;
    m.depthWrite = false;
    // Frosted, not glass: folds and hems show, and so does whoever is behind.
    const edge = varying(attribute('edge', 'vec3')) as Node, d = max(min(edge.x, min(edge.y, edge.z)), 0);
    const line = float(1).sub(smoothstep(0.01, 0.035, d)), hem = varying(slot.greaterThan(1.5).select(1, 0)) as Node;
    m.opacityNode = max(line.mul(0.72), max(hem.mul(0.62), torn.mul(0.55).add(0.36)));
    // Light goes through the sheet, so only its frame and folds leave a shadow.
    m.maskShadowNode = max(float(1).sub(smoothstep(0.03, 0.05, d)), hem).greaterThan(0.5);
  }
  return m;
}

interface Wreck { piece: Piece; at: number; until: number; seed: number }

/** Draws every folded piece, the ghost of the next one, and the outline of a cut before it is made. */
export class FoldsView {
  readonly group = new Group();
  /** Solid sheets first, then the see-through ones. */
  private readonly batches: Batch[][][] = [];
  private readonly ghosts: Mesh[] = [];
  private readonly now = uniform(0) as Node;
  private readonly ghostColour = uniform(vec3(0) as never) as Node;
  private readonly known = new Map<number, Piece>();
  private readonly whole = new Set<number>();
  private wrecks: Wreck[] = [];
  private seen = -1;
  private dirty = true;
  private good: Rgb = PAPER.dusk;
  private bad: Rgb = PAPER.brick;
  private spot = '';
  private pop = 1;

  constructor(world: PaperWorld, capacity: number) {
    for (const clear of [false, true]) {
      const kinds: Batch[][] = [];
      for (const kind of [0, 1, 2, 3] as PieceKind[]) {
        const material = pieceMaterial(world, kind, this.now, clear);
        kinds.push(VARIANTS[kind]!.map((cut, i) => {
          const base = clear ? this.batches[0]![kind]![i]!.mesh.geometry : pieceGeometry(kind, cut);
          const b = new Batch(base as never, material, capacity, `fold ${kind}/${cut}`);
          if (clear) b.mesh.renderOrder = 1;
          this.group.add(b.mesh);
          return b;
        }));
      }
      this.batches.push(kinds);
    }
    this.ghostColour.value = { x: 0, y: 0, z: 0 };
    const g = new MeshBasicNodeMaterial() as unknown as Node;
    const edge = varying(attribute('edge', 'vec3')) as Node, d = max(min(edge.x, min(edge.y, edge.z)), 0), p = uv() as Node;
    const line = float(1).sub(smoothstep(0.022, float(0.022).add(d.fwidth().mul(1.3)), d));
    const dash = p.x.add(p.y).mul(1.7).fract().lessThan(0.62).select(1, 0);
    const hatch = p.x.add(p.y).mul(3.2).sub((this.now as Node).mul(0.7)).fract().sub(0.5).abs().mul(2);
    g.colorNode = vec4(this.ghostColour, 1);
    g.opacityNode = max(line.mul(dash).mul(0.95), smoothstep(0.55, 0.62, hatch).mul(0.13).add(0.1));
    g.transparent = true; g.depthWrite = false; g.side = DoubleSide;
    for (const kind of [0, 1, 2, 3] as PieceKind[]) {
      const m = new Mesh(ghostGeometry(kind), g);
      m.visible = false; m.renderOrder = 2; m.name = 'ghost';
      this.ghosts.push(m);
      this.group.add(m);
    }
  }

  setAccents(a: AccentSet): void { this.bad = hex(a.danger); this.good = hex(a.laminate); }

  handle(ev: SimEvent, sim: Sim, me: Fighter): void {
    if (ev.type === 'fold') {
      const p = sim.folds.pieces.get(ev.piece);
      if (!p) return;
      this.known.set(p.id, p);
      // Unfolding a dome around the camera would throw a sheet across the whole view, so that one is simply there.
      if (p.kind === DOME && Math.max(Math.abs(me.pos.x - p.x), Math.abs(me.pos.z - p.z)) < BALANCE.fold.cell * 0.75 && Math.abs(me.pos.y - p.y) < BALANCE.fold.level) this.whole.add(p.id);
    } else if (ev.type === 'pieceGone') {
      const p = this.known.get(ev.piece);
      if (!p) return;
      const at = sim.tick * DT, broke = ev.why !== 'fell';
      this.known.delete(ev.piece);
      this.whole.delete(ev.piece);
      this.wrecks.push({ piece: p, at, until: at + (broke ? CRUMPLE : TUMBLE), seed: (broke ? -1 : 1) * (0.05 + ((ev.piece * 0.618) % 0.95)) });
      this.dirty = true;
    }
  }

  /** Puts one of every shape under the ground, so that no first fold waits for a shader. */
  warm(): void {
    const p = { x: 0, y: -60, z: 0, yaw: 0, stock: 0, born: -99, hitTick: -999, cutTick: -999, hurt: 0, fallAt: -1 } as unknown as Piece;
    for (const kinds of this.batches) for (const k of kinds) for (const b of k) { b.count = 0; b.add(p, 0, 0, 0.5); b.commit(); }
    for (const g of this.ghosts) { g.visible = true; g.position.set(0, -60, 0); }
    this.dirty = true;
  }

  private rebuild(sim: Sim, now: number): void {
    for (const kinds of this.batches) for (const k of kinds) for (const b of k) b.count = 0;
    const put = (p: Piece, gone: number, seed: number): void => {
      const [v, turns] = variantOf(p.kind, p.cut);
      this.batches[p.stock === 2 ? 1 : 0]![p.kind]![v]!.add(p, turns, gone, seed, this.whole.has(p.id));
    };
    for (const p of sim.folds.pieces.values()) { this.known.set(p.id, p); put(p, 0, 0.05 + ((p.id * 0.618) % 0.95)); }
    this.wrecks = this.wrecks.filter((w) => w.until > now);
    for (const w of this.wrecks) put(w.piece, w.at, w.seed);
    for (const kinds of this.batches) for (const k of kinds) for (const b of k) b.commit();
  }

  update(sim: Sim, alpha: number, dt: number, target: FoldTarget | null): void {
    // The sheet that was just folded is there already; saying that its place is taken would only flicker.
    if (target?.why === 'taken') target = null;
    const now = (sim.tick - 1 + alpha) * DT;
    this.now.value = now;
    if (this.dirty || this.seen !== sim.folds.version || this.wrecks.some((w) => w.until <= now)) {
      this.dirty = false;
      this.seen = sim.folds.version;
      this.rebuild(sim, now);
    }
    this.ghosts.forEach((g, k) => { g.visible = target !== null && target.kind === k; });
    if (!target) { this.spot = ''; return; }
    const g = this.ghosts[target.kind]!, o = sim.folds.origin(target), key = `${target.kind}/${target.i}/${target.j}/${target.k}/${target.dir}`;
    if (key !== this.spot) { this.spot = key; this.pop = 0; }
    this.pop = Math.min(1, this.pop + dt / 0.09);
    // A hair larger than the real thing, so it is never lost inside a piece it touches.
    const s = 0.9 + 0.105 * (1 - (1 - this.pop) ** 3);
    g.position.set(o.x, o.y + (1 - s) * (target.kind === BRIDGE ? 0 : 1.6), o.z);
    g.rotation.y = o.yaw;
    g.scale.setScalar(s);
    const c = target.ok ? this.good : this.bad;
    this.ghostColour.value.x = c[0] ** 2.2; this.ghostColour.value.y = c[1] ** 2.2; this.ghostColour.value.z = c[2] ** 2.2;
  }

  /** Dashes round the opening a refold would cut, on the side the player sees. */
  outline(p: Piece, cut: number, eye: Vec3, streaks: Streaks, strength: number): void {
    const shape = cutOutline(p.kind, cut || p.cut);
    if (!shape) return;
    const [dx, dz] = DIRS[(p.dir + 2) % 4]!, c = dz, n = dx;
    const pts = shape.map((v) => ({ x: p.x + v[0] * c + v[2] * n, y: p.y + v[1], z: p.z - v[0] * n + v[2] * c }));
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!, b = pts[(i + 1) % pts.length]!, l = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z), count = Math.max(1, Math.round(l / 0.27));
      for (let j = 0; j < count; j++) {
        const q = (t: number): Vec3 => {
          const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, z = a.z + (b.z - a.z) * t, e = Math.hypot(eye.x - x, eye.y - y, eye.z - z) || 1, k = 0.2 / e;
          return { x: x + (eye.x - x) * k, y: y + (eye.y - y) * k, z: z + (eye.z - z) * k };
        };
        streaks.dash(q((j + 0.2) / count), q((j + 0.8) / count), PAPER.milk, 0.024, strength);
      }
    }
  }
}

export const stockTone = (s: Stock): Rgb => STOCK_TONES[s]![0];
