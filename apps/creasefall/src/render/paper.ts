import { Color, DoubleSide, FrontSide, MeshLambertNodeMaterial, PhongLightingModel, Vector2, Vector3 } from 'three/webgpu';
import type { DataTexture, NodeMaterial } from 'three/webgpu';
import {
  Fn, attribute, bool, cameraPosition, cameraViewMatrix, diffuseColor, exp, faceDirection, float, fog, max, min, mix, normalView,
  normalViewGeometry, normalWorld, normalWorldGeometry, positionViewDirection, positionWorld, screenCoordinate, select, smoothstep,
  texture, uniform, uv, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { BALANCE } from '../config/balance.ts';
import type { Rgb } from './palette.ts';
import { PAPER } from './palette.ts';
import { FOLD_TILE } from './textures.ts';

// TSL's generated types are too narrow for composed graphs; nodes are treated as opaque here.
export type Node = any;

const linear = (c: Rgb): Color => new Color().setRGB(c[0], c[1], c[2], 'srgb');

/** Values that every paper surface shares. Changing one changes the whole world at once. */
export class PaperWorld {
  readonly sunDir = uniform(new Vector3(0.5, 0.5, 0.5).normalize()) as Node;
  readonly inkLevel = uniform(0) as Node;
  /** The ink leans towards this point, by `inkLean` metres per metre. */
  readonly inkCentre = uniform(new Vector2()) as Node;
  readonly inkLean = uniform(0) as Node;
  /** How quickly distance fades things: one over metres. */
  readonly air = uniform(0.0021) as Node;
  readonly wind = uniform(new Vector2(1, 0)) as Node;
  /** How far the wind has turned a pinwheel so far, in radians. Summed up, so a change of wind never makes one jump. */
  readonly breeze = uniform(0) as Node;
  /** The hour of the day: see `light.ts`. The sheets of the sky, their torn edges, the clouds, the glow round the sun. */
  readonly bands: Node[] = Array.from({ length: 7 }, () => uniform(new Vector3()) as Node);
  readonly lip = uniform(new Vector3()) as Node;
  readonly cloud = uniform(new Vector3(1, 1, 1)) as Node;
  readonly glow = uniform(new Vector3()) as Node;
  readonly far = uniform(new Vector3()) as Node;
  readonly lamps = uniform(1) as Node;
  readonly horizon = uniform(linear([0.965, 0.862, 0.745])) as Node;
  readonly haze = uniform(linear([0.80, 0.85, 0.83])) as Node;
  /** Where the camera is and what it follows, for thinning whatever slim thing stands between them. */
  readonly eye = uniform(new Vector3()) as Node;
  readonly focus = uniform(new Vector3(0, -999, 0)) as Node;
  readonly inkStain = uniform(linear(PAPER.ink)) as Node;
  /** Height the ink reached lately, and how wet everything below that still is, 0-1. */
  readonly tideMark = uniform(new Vector2(-99, 0)) as Node;
  /** Circles kept dry by blotters: x, z and radius. A negative radius is none. */
  readonly blots: Node[] = Array.from({ length: 5 }, () => uniform(new Vector3(0, 0, -9)) as Node);
  readonly grain: DataTexture;
  readonly folds: DataTexture;

  constructor(grain: DataTexture, folds: DataTexture) { this.grain = grain; this.folds = folds; }

  /** Height of the ink's surface over a point: the same rule as `leanAt` in the simulation. */
  inkHeight(xz: Node): Node { return this.inkLevel.add(this.inkLean.mul(xz.sub(this.inkCentre).length().sub(BALANCE.flood.core).clamp(0, BALANCE.flood.reach))); }

  /** 1 inside a blotter's circle and 0 outside, with a torn edge. */
  blotted(xz: Node): Node {
    const rag = (texture(this.grain, xz.mul(0.21)) as Node).g.sub(0.5).mul(0.5) as Node;
    return this.blots.reduce((sum: Node, b) => max(sum, float(1).sub(smoothstep(b.z.sub(0.12), b.z, xz.sub(b.xy).length().add(rag)))), float(0) as Node);
  }

  /** Distant paper fades into the colour of the lowest sky bands, warmer towards the sun. */
  fogNode(): Node {
    const ray = positionWorld.sub(cameraPosition) as Node;
    const d = ray.length();
    const toSun = ray.normalize().dot(this.sunDir).clamp(0, 1).pow(4);
    const amount = float(1).sub(exp(d.mul(this.air).pow(1.5).negate())).mul(0.94);
    return (fog as Node)(mix(this.haze, this.horizon, toSun.mul(0.65).add(0.35)), amount);
  }
}

/**
 * Light on paper: a soft terminator, sun glowing through thin sheets from behind, a broad sheen on
 * foil and laminate, and a faint bright rim where fibres catch grazing light.
 */
class PaperLighting extends (PhongLightingModel as unknown as new (s: boolean) => { indirect(b: Node): void }) {
  private readonly thin: Node;
  private readonly gloss: Node;

  constructor(thin: Node, gloss: Node) {
    super(false);
    this.thin = thin;
    this.gloss = gloss;
  }

  direct({ lightDirection, lightColor, reflectedLight }: Node): void {
    const nl = (normalView as Node).dot(lightDirection);
    const wrapped = nl.add(0.12).div(1.12).clamp(0, 1);
    const through = nl.negate().add(0.25).div(1.25).clamp(0, 1).mul(this.thin);
    // Light that crossed a sheet comes out warmer and more saturated.
    const body = (diffuseColor as Node).rgb;
    const glow = body.mul(body.add(0.25)).mul(vec3(1.0, 0.86, 0.68));
    reflectedLight.directDiffuse.addAssign(lightColor.mul(body.mul(wrapped).add(glow.mul(through).mul(0.85))).mul(1 / Math.PI));

    const half = lightDirection.add(positionViewDirection).normalize();
    const nh = (normalView as Node).dot(half).clamp(0, 1);
    const shine = nh.pow(38).mul(1.6).add(nh.pow(7).mul(0.35)).mul(this.gloss);
    reflectedLight.directSpecular.addAssign(lightColor.mul(shine).mul(nl.clamp(0, 1)));
  }
}

export interface PaperOptions {
  /** Both faces are visible. */
  double?: boolean;
  /** Vertex position after the caller's own animation, in local space. */
  position?: Node;
  /** Replaces the vertex tone. */
  color?: Node;
  /** 0-1 screen-door fade. */
  fade?: Node;
  /** Added to the surface, for hit flashes. */
  flash?: Node;
  /** Adds shine on top of what the mesh asks for. */
  gloss?: Node;
  creaseWidth?: number;
  /** Long straight creases across level ground, where the mesh is tagged for them. */
  mapFolds?: boolean;
  /** Lays the baked folds over level ground, whose facets then catch the light one by one. */
  facets?: boolean;
  /** Terrain and props near the waterline drink ink. */
  wicks?: boolean;
  uvScale?: number;
  /** Turns see-through where it would hide the player from the camera. */
  peep?: boolean;
  /** Paints over the finished paper, before ink soaks into it. */
  paint?: (colour: Node) => Node;
}

export type PaperMaterial = NodeMaterial & { colorNode: Node };

export function paperMaterial(world: PaperWorld, o: PaperOptions = {}): PaperMaterial {
  const m = new MeshLambertNodeMaterial() as unknown as Node;
  m.side = o.double ? DoubleSide : FrontSide;

  const fibre = varying(attribute('fibre', 'vec4')) as Node;
  const thin = fibre.x as Node;
  const gloss = (o.gloss ? max(fibre.y, o.gloss) : fibre.y) as Node;
  const glow = fibre.z as Node;
  const ao = fibre.w as Node;
  const edge = varying(attribute('edge', 'vec3')) as Node;
  const tone = o.color ?? varying((attribute('tone', 'vec4') as Node).rgb.pow(vec3(2.2)));

  m.colorNode = Fn(() => {
    const at = (uv() as Node).mul(o.uvScale ?? 1);
    const fine = texture(world.grain, at.mul(1.35)) as Node;
    const broad = texture(world.grain, at.mul(0.19)) as Node;
    const distance = positionWorld.sub(cameraPosition).length() as Node;
    const near = float(1).sub(smoothstep(14, 60, distance));
    const col = vec3(tone).toVar();

    // Tooth, fibre and cloudy density.
    col.mulAssign(float(1).add(fine.r.sub(0.5).mul(near.mul(0.42).add(0.05))));
    col.mulAssign(float(1).add(broad.g.sub(0.5).mul(0.2)));

    // Creases: a worn bright line with a soft valley on either side.
    // Multisampling can evaluate outside the triangle, where the distance would go negative.
    const d = max(min(edge.x, min(edge.y, edge.z)), 0);
    const px = max((d as Node).fwidth(), 1e-4);
    const width = o.creaseWidth ?? 0.011;
    const line = float(1).sub(smoothstep(width, float(width).add(px.mul(1.2)), d)).mul(min(1, float(width * 2.2).div(px)));
    const valley = exp(d.mul(-11)).mul(0.13).mul(near.mul(0.75).add(0.25));
    col.mulAssign(float(1).sub(valley));
    const wear = fine.r.mul(0.7).add(0.45);
    col.assign(mix(col, col.mul(1.05).add(vec3(0.17, 0.155, 0.13)), line.mul(wear).mul(0.72)));

    if (o.mapFolds) {
      // Trodden sheets were folded for carrying once: a square grid of long, straight creases.
      const g = vec2(positionWorld.x.mul(0.96).add(positionWorld.z.mul(0.28)), positionWorld.z.mul(0.96).sub(positionWorld.x.mul(0.28))).div(5.4) as Node;
      const cell = g.fract().sub(0.5).abs().sub(0.5).abs().mul(5.4) as Node;
      const near2 = min(cell.x, cell.y);
      const gp = max(g.fwidth().mul(5.4).length(), 1e-4);
      const sheetMask = (varying((attribute('tone', 'vec4') as Node).w) as Node).greaterThan(0.6).select(1, 0);
      const fold = float(1).sub(smoothstep(0.018, float(0.018).add(gp), near2)).mul(min(1, float(0.045).div(gp))).mul(sheetMask);
      const dip = exp(near2.mul(-4.5)).mul(0.1).mul(sheetMask);
      // Neighbouring squares catch the light a little differently.
      const checker = g.floor().dot(vec2(1, 1)).mod(2).mul(0.05).sub(0.025).mul(sheetMask);
      col.mulAssign(float(1).sub(dip).add(checker));
      col.assign(mix(col, col.add(vec3(0.16, 0.15, 0.13)), fold.mul(wear).mul(0.8)));
    }

    if (o.facets) {
      const sheet = texture(world.folds, positionWorld.xz.div(FOLD_TILE)).toVar() as Node, fold = sheet.b.mul(0.3) as Node, line2 = float(1).sub(smoothstep(0.02, 0.055, fold)) as Node;
      const k = float(1).sub(smoothstep(14, 60, distance)) as Node, flat = smoothstep(0.75, 0.93, (normalWorldGeometry as Node).y) as Node;
      col.mulAssign(sheet.a.sub(0.5).mul(0.07).mul(flat).add(1));
      col.mulAssign(float(1).sub(exp(fold.mul(-9)).mul(0.1).mul(k).mul(flat)));
      col.assign(mix(col, col.mul(1.05).add(vec3(0.13, 0.12, 0.1)), line2.mul(wear).mul(k).mul(flat).mul(0.55)));
    }

    if (o.paint) col.assign(o.paint(col));

    if (o.wicks !== false) {
      // Ink climbs into the sheet and leaves a feathered, darker tide line.
      const height = positionWorld.y.sub(world.inkHeight(positionWorld.xz)) as Node;
      const soak = (texture(world.grain, positionWorld.xz.mul(0.045)) as Node).g.sub(0.5).mul(1.1)
        .add((texture(world.grain, positionWorld.xz.mul(0.31).add(positionWorld.y.mul(0.2))) as Node).r.sub(0.5).mul(0.55));
      const level = height.add(soak);
      const dry = float(1).sub(world.blotted(positionWorld.xz)) as Node;
      const wet = float(1).sub(smoothstep(0.02, 0.5, level)).mul(dry);
      // Whatever the tide has just left is still dark with it.
      const left = float(1).sub(smoothstep(0, 0.22, positionWorld.y.sub(world.tideMark.x).add(soak.mul(0.4)))).mul(world.tideMark.y).mul(dry);
      col.assign(mix(col, col.mul(vec3(0.42, 0.5, 0.6)), left.mul(0.85)));
      const tide = smoothstep(0.28, 0.5, level).mul(float(1).sub(smoothstep(0.5, 0.72, level)));
      col.assign(mix(col, col.mul(vec3(0.33, 0.42, 0.52)), tide.mul(0.55).mul(dry)));
      col.assign(mix(col, world.inkStain.mul(1.5), wet.mul(0.93)));
    }
    return vec4(col, 1);
  })();

  m.aoNode = ao;
  // Grain relief, applied as a small tilt of the shading normal.
  m.normalNode = Fn(() => {
    const at = (uv() as Node).mul(o.uvScale ?? 1);
    const slope = (texture(world.grain, at.mul(1.35)) as Node).ba.sub(0.5);
    const near = float(1).sub(smoothstep(6, 26, positionWorld.sub(cameraPosition).length() as Node));
    let base = o.double ? (normalViewGeometry as Node).mul(faceDirection) : (normalViewGeometry as Node);
    if (o.facets) {
      const tilt = (texture(world.folds, positionWorld.xz.div(FOLD_TILE)) as Node).rg.sub(0.502).mul(smoothstep(0.7, 0.93, (normalWorldGeometry as Node).y)) as Node;
      base = base.add((cameraViewMatrix as Node).mul(vec4(tilt.x, 0, tilt.y, 0)).xyz);
    }
    return base.add(vec3(slope.x, slope.y, slope.x.mul(-0.5)).mul(near).mul(0.34)).normalize();
  })();

  // A thin sheet blocks its own light; look for shadows from just behind it instead.
  m.receivedShadowPositionNode = (positionWorld as Node).add(world.sunDir.mul(
    thin.mul(select((normalWorld as Node).dot(world.sunDir).lessThan(0.05), float(0.34), float(0))),
  ));

  if (o.position) m.positionNode = o.position;
  const emissive = (tone as Node).mul(glow).mul(world.lamps.mul(2.6));
  m.emissiveNode = o.flash ? emissive.add(o.flash) : emissive;
  if (o.fade) {
    const dither = (screenCoordinate as Node).xy.dot(vec2(12.9898, 78.233)).sin().mul(43758.5453).fract();
    m.maskNode = (o.fade as Node).greaterThan(dither);
  }
  if (o.peep) {
    // Distance from the line of sight, for the stretch between the camera and the player's back.
    const line = world.focus.sub(world.eye) as Node, to = (positionWorld as Node).sub(world.eye) as Node;
    const along = to.dot(line).div(max(line.dot(line), 0.01)) as Node;
    const off = to.sub(line.mul(along)).length() as Node;
    const between = smoothstep(0, 0.08, along).mul(float(1).sub(smoothstep(0.78, 0.9, along))) as Node;
    const clear = between.mul(float(1).sub(smoothstep(0.42, 0.75, off))).mul(0.82) as Node;
    // An ordered 4x4 pattern stays still, where noise would crawl.
    const cell = (screenCoordinate as Node).xy.floor().mod(4) as Node;
    const half = cell.div(2).floor() as Node, fine = cell.mod(2) as Node;
    const order = (a: Node): Node => a.x.add(a.y).mod(2).mul(2).add(a.y);
    m.maskNode = order(fine).mul(4).add(order(half)).add(0.5).div(16).greaterThan(clear);
    m.maskShadowNode = bool(true);
  }
  m.setupLightingModel = () => new PaperLighting(thin, gloss);
  return m as PaperMaterial;
}
