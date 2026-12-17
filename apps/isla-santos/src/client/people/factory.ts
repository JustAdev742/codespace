/**
 * Builds people from the kit.
 *
 * A body shape (a preset: sex plus morph weights) is baked once into a skinned body with its
 * own joints and analysed into a SkeletalTemplate, which gives it the animator rig, the
 * retarget plan and finger joints, exactly like a loaded character model. Each person is a
 * clone of that template dressed in their own clothes, hair and colours, so they animate
 * through the same Animator as every other character.
 *
 * Sharing: a preset's geometry (body and every garment baked to its shape) serves every
 * person of that shape; the body's index per set of covering garments is shared by every
 * preset; materials are shared per item and colour. Presets nobody uses are evicted once
 * there are more than `maxPresets`, so a crowd that keeps changing does not grow memory.
 * Pedestrians snap their shape to a coarse grid so a crowd reuses presets; the player's own
 * character can ask for the exact shape.
 *
 * Distance: every mesh of a person has simpler levels in the kit (same vertices, fewer
 * triangles). Person.setDetail takes the size of a pixel at the person and gives each mesh the
 * coarsest level whose error stays within the budget, so a crowd across the street costs a
 * fraction of the triangles; lashes and brows hide once they shrink below a pixel. The people
 * service sets it every frame for everyone the factory has made (`live`). Simpler surfaces
 * move by up to their error, so skin under clothes is drawn pushed back along the line of
 * sight by a little more than the body's and clothes' errors together (CLOTH_PUSH).
 */
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { LimitedTextureLoader, personTextureLimitFor, releaseOnUpload } from '../core/gltf';
import { analyseSkeletal, SkeletalCharacter, type SkeletalTemplate } from '../gameplay/character/skeletal';
import { bakeJoints, bakePositions, smoothNormals, snapWeights, underClothWeights, visibleIndex, visibleLodIndex, visibleTriangles, type MorphWeights } from './bake';
import type { ItemData, KitItemInfo, PeopleKit, Sex, SexKit, Slot } from './kit';
import { morphWeights, type PersonSpec } from './person';

/** One of a person's meshes and how it changes with distance. */
export interface PersonPart {
  readonly mesh: THREE.SkinnedMesh;
  /** Error of each level in metres, from level 0 (exact). */
  readonly errors: readonly number[];
  /** Face details: hidden once a pixel spans more than `above` metres, or from level `from` when forced. */
  readonly hide?: { above: number; from: number };
  /** The mesh's geometry at a level (built on first use and shared). */
  readonly geometry: (level: number) => THREE.BufferGeometry;
  level: number;
}

/** Margin a level's error needs before a mesh goes coarser, so people at a threshold do not flicker. */
const COARSER_MARGIN = 1.15;

/**
 * From this level on, what clothes hide uses the kit's wider cover (hidesFar, overFar): the
 * simpler surfaces move by up to a few centimetres, enough for skin to show through cloth.
 */
const FAR_COVER_FROM = 2;

/**
 * Skin under clothes is drawn a little further from the camera than it is, along the line of
 * sight, so it stays behind the cloth where a simpler level brings the two surfaces together
 * (the outline on screen does not change). `ratio` is the push as a share of the distance,
 * set each frame from the people on screen; `min` is the least push in metres. The shader
 * scales both by the vertex's underCloth weight (bake.ts, underClothWeights).
 */
export const CLOTH_PUSH = { ratio: { value: 0 }, min: { value: 0.003 } };

const CLOTH_PUSH_GLSL = /* glsl */ `
if (underCloth > 0.0) {
  float clothDistance = max(length(mvPosition.xyz), 0.05);
  mvPosition.xyz *= 1.0 + underCloth * max(clothPushMin / clothDistance, clothPush);
  gl_Position = projectionMatrix * mvPosition;
}`;

function pushSkinUnderCloth(material: THREE.MeshStandardMaterial): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.clothPush = CLOTH_PUSH.ratio;
    shader.uniforms.clothPushMin = CLOTH_PUSH.min;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float underCloth;\nuniform float clothPush;\nuniform float clothPushMin;')
      .replace('#include <project_vertex>', `#include <project_vertex>${CLOTH_PUSH_GLSL}`);
  };
  material.customProgramCacheKey = () => 'person-skin-cloth-push';
}

/** Triangles of a garment hidden under the ones worn over it, near and far. */
interface Under {
  key: string;
  runs: [number, number][];
  farRuns: [number, number][];
}

/** A person: a SkeletalCharacter that knows its spec and returns its preset when disposed. */
export class Person extends SkeletalCharacter {
  #released = false;
  #pixel = 0;
  #gap = 0;

  constructor(
    template: SkeletalTemplate,
    scene: THREE.Object3D,
    readonly spec: PersonSpec,
    /** The body first, then what they wear in the order of spec.wear. */
    readonly parts: readonly PersonPart[],
    private readonly release: () => void,
  ) {
    super(template, scene);
    // Face details are tiny and inside the head's outline: they cast no shadow.
    for (const p of parts) if (p.hide || p.mesh.name.startsWith('eyes:')) p.mesh.castShadow = false;
  }

  /** Metres a pixel spans at this person, as last given to setDetail (0 before the first). */
  get pixelSize(): number {
    return this.#pixel;
  }

  /**
   * Metres the body and the clothes over it may have moved apart at their current levels:
   * the body's error plus the largest of the rest (0 at full detail).
   */
  get coverGap(): number {
    return this.#gap;
  }

  /** The body's level: 0 up close, higher the further away the person is drawn. */
  get lod(): number {
    return this.parts[0]?.level ?? 0;
  }

  /**
   * Give each mesh the coarsest level whose error stays within `budget` pixels, for a pixel
   * spanning `pixel` metres at this person. `force` pins every mesh to one level instead (debug).
   */
  setDetail(pixel: number, budget = 1, force: number | null = null): void {
    this.#pixel = pixel;
    const allowed = pixel * budget;
    for (const part of this.parts) {
      if (part.hide) {
        part.mesh.visible = force !== null ? force < part.hide.from : pixel <= part.hide.above * (part.mesh.visible ? COARSER_MARGIN : 1);
        if (!part.mesh.visible) continue;
      }
      let level = 0;
      if (force !== null) level = Math.min(force, part.errors.length - 1);
      else {
        for (let n = part.errors.length - 1; n > 0; n--) {
          if (part.errors[n]! * (n > part.level ? COARSER_MARGIN : 1) <= allowed) {
            level = n;
            break;
          }
        }
      }
      if (level !== part.level) {
        part.level = level;
        part.mesh.geometry = part.geometry(level);
      }
    }
    let worn = 0;
    for (let i = 1; i < this.parts.length; i++) {
      const part = this.parts[i]!;
      if (!part.hide) worn = Math.max(worn, part.errors[part.level] ?? 0);
    }
    this.#gap = (this.parts[0]?.errors[this.parts[0].level] ?? 0) + worn;
  }

  override dispose(): void {
    super.dispose();
    if (this.#released) return;
    this.#released = true;
    this.release();
  }
}

/** Face details hide with distance (metres per pixel) or, when levels are forced, from a level. */
const FACE_DETAIL: Partial<Record<Slot, { above: number; from: number }>> = {
  lashes: { above: 0.004, from: 1 },
  brows: { above: 0.012, from: 2 },
};

interface Preset {
  key: string;
  sex: Sex;
  weights: MorphWeights;
  template: SkeletalTemplate;
  /** The template's body mesh (its geometry holds the preset's body attributes). */
  bodyMesh: THREE.SkinnedMesh;
  /** Body geometry per set of covering garments (shares the template body's attributes). */
  bodies: Map<string, THREE.BufferGeometry>;
  /** Garment, hair and face-part geometry baked to this shape. */
  items: Map<string, THREE.BufferGeometry>;
  users: number;
  used: number;
}

/** Attributes that never change with the shape, shared by every preset (never disposed). */
interface ItemShared {
  uv: THREE.BufferAttribute;
  index: THREE.BufferAttribute;
  skinIndex: THREE.BufferAttribute;
  skinWeight: THREE.BufferAttribute;
}

export interface PeopleFactoryOptions {
  /** Presets kept once nobody uses them. */
  maxPresets?: number;
}

export interface CreateOptions {
  /** Use the spec's exact shape instead of the nearest shared one (the player's character). */
  exact?: boolean;
}

/** Shape grid for crowds: [morph, step]. */

const SHARED_ATTRIBUTES = new Set(['uv', 'skinIndex', 'skinWeight']);

export class PeopleFactory {
  readonly #presets = new Map<string, Preset>();
  readonly #shared = new Map<string, ItemShared>();
  readonly #bodyIndex = new Map<string, THREE.BufferAttribute>();
  /** The body's underCloth weights per set of covering garments, near and far. */
  readonly #underCloth = new Map<string, THREE.BufferAttribute>();
  /** Garment indices without the triangles other garments hide (shared by every preset). */
  readonly #itemIndex = new Map<string, THREE.BufferAttribute>();
  readonly #materials = new Map<string, THREE.MeshStandardMaterial>();
  /** Every person made and not yet disposed. */
  readonly live = new Set<Person>();
  readonly #textures = new Map<string, THREE.Texture>();
  /** Colour maps and normal maps, each drawn down to its person texture limit as it loads. */
  readonly #colourLoader = new LimitedTextureLoader(undefined, () => personTextureLimitFor(false));
  readonly #detailLoader = new LimitedTextureLoader(undefined, () => personTextureLimitFor(true));
  readonly #maxPresets: number;
  #clock = 0;

  constructor(readonly kit: PeopleKit, opts: PeopleFactoryOptions = {}) {
    this.#maxPresets = opts.maxPresets ?? 24;
  }

  /** Build a person (synchronous; textures stream in). */
  create(spec: PersonSpec, opts: CreateOptions = {}): Person {
    const sexKit = this.kit.sexes[spec.sex];
    if (!sexKit) throw new Error(`people kit has no ${spec.sex} body`);
    const weights = morphWeights(this.kit.json, spec);
    const preset = this.#preset(sexKit, opts.exact ? weights : snapWeights(this.kit.json.morphs, weights), spec);
    preset.users++;
    preset.used = ++this.#clock;

    const worn: { item: ItemData; colour?: string }[] = [];
    for (const w of spec.wear) {
      const item = sexKit.items.get(w.id);
      if (!item || item.info.slot === 'body') continue;
      worn.push({ item, ...(w.colour ? { colour: w.colour } : {}) });
    }

    const scene = cloneSkinned(preset.template.scene);
    const bodyMesh = scene.getObjectByName(preset.bodyMesh.name) as THREE.SkinnedMesh | undefined;
    if (!bodyMesh?.isSkinnedMesh) throw new Error(`person ${preset.key}: no body in the template`);
    const wornItems = worn.map((w) => w.item);
    bodyMesh.geometry = this.#bodyGeometry(preset, sexKit, wornItems, 0);
    bodyMesh.material = this.#skinMaterial(spec);
    const parts: PersonPart[] = [{
      mesh: bodyMesh, level: 0, errors: levelErrors(sexKit.body),
      geometry: (n) => this.#bodyGeometry(preset, sexKit, wornItems, n),
    }];
    // Garments worn over others hide what runs close under them (kit `over`).
    const wornIds = new Set(worn.map((w) => w.item.info.id));
    const under = new Map<string, Under>();
    for (const w of worn) {
      const { over, overFar } = w.item.info;
      for (const inner of new Set([...Object.keys(over ?? {}), ...Object.keys(overFar ?? {})])) {
        if (!wornIds.has(inner)) continue;
        const u = under.get(inner) ?? { key: '', runs: [], farRuns: [] };
        u.key += `${u.key ? '+' : ''}${w.item.info.id}`;
        u.runs.push(...(over?.[inner] ?? []));
        u.farRuns.push(...(overFar?.[inner] ?? over?.[inner] ?? []));
        under.set(inner, u);
      }
    }
    const parent = bodyMesh.parent!;
    for (const w of worn) {
      const covered = under.get(w.item.info.id);
      const mesh = new THREE.SkinnedMesh(this.#itemGeometry(preset, w.item, covered, 0), this.#itemMaterial(spec, w.item.info, w.colour));
      mesh.name = w.item.info.node;
      parent.add(mesh);
      mesh.bind(bodyMesh.skeleton, bodyMesh.bindMatrix);
      const hide = FACE_DETAIL[w.item.info.slot];
      parts.push({
        mesh, level: 0, errors: levelErrors(w.item),
        geometry: (n) => this.#itemGeometry(preset, w.item, covered, n),
        ...(hide ? { hide } : {}),
      });
    }

    const person: Person = new Person(preset.template, scene, spec, parts, () => {
      this.live.delete(person);
      preset.users--;
      this.#evict();
    });
    this.live.add(person);
    // Shoes stand the body on their soles; height varies around the kit body.
    let sole = 0;
    for (const w of worn) sole = Math.max(sole, w.item.info.sole ?? 0);
    person.frame.position.y += sole;
    person.frame.scale.multiplyScalar(spec.height);
    person.frame.position.multiplyScalar(spec.height);
    return person;
  }

  /** Counts for the debug overlay and tests. */
  stats(): { presets: number; inUse: number; bodyIndices: number; materials: number; textures: number } {
    let inUse = 0;
    for (const p of this.#presets.values()) if (p.users > 0) inUse++;
    return { presets: this.#presets.size, inUse, bodyIndices: this.#bodyIndex.size, materials: this.#materials.size, textures: this.#textures.size };
  }

  /** What the live people draw: people per body level, meshes shown and their triangles. */
  drawStats(): { people: number; levels: number[]; meshes: number; triangles: number } {
    const levels = [0, 0, 0, 0];
    let meshes = 0, triangles = 0;
    for (const person of this.live) {
      levels[person.lod] = (levels[person.lod] ?? 0) + 1;
      for (const part of person.parts) {
        if (!part.mesh.visible) continue;
        meshes++;
        triangles += (part.mesh.geometry.index?.count ?? 0) / 3;
      }
    }
    return { people: this.live.size, levels, meshes, triangles };
  }

  // --- shapes -------------------------------------------------------------------------------

  #preset(sexKit: SexKit, weights: MorphWeights, spec: PersonSpec): Preset {
    const key = `${sexKit.sex}:${Array.from(weights, (v) => v.toFixed(3)).join(',')}`;
    let p = this.#presets.get(key);
    if (p) return p;
    p = this.#buildPreset(key, sexKit, weights, spec);
    this.#presets.set(key, p);
    this.#evict();
    return p;
  }

  #buildPreset(key: string, sexKit: SexKit, weights: MorphWeights, spec: PersonSpec): Preset {
    const kit = this.kit.json;
    // Skeleton: Mixamo-named bones at the shape's joints, no rotations (the kit's bind pose).
    const joints = bakeJoints(sexKit, weights);
    const bones = kit.bones.map((name, i) => {
      const b = new THREE.Bone();
      b.name = name;
      const parent = sexKit.parents[i]!;
      b.position.set(
        joints[i * 3]! - (parent >= 0 ? joints[parent * 3]! : 0),
        joints[i * 3 + 1]! - (parent >= 0 ? joints[parent * 3 + 1]! : 0),
        joints[i * 3 + 2]! - (parent >= 0 ? joints[parent * 3 + 2]! : 0),
      );
      return b;
    });
    const scene = new THREE.Group();
    scene.name = `person:${key}`;
    bones.forEach((b, i) => {
      const parent = sexKit.parents[i]!;
      (parent >= 0 ? bones[parent]! : scene).add(b);
    });

    const body = sexKit.body;
    const position = bakePositions(body, weights);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(smoothNormals(position, body.index, body.weld, body.weldCount), 3));
    const shared = this.#itemShared(body);
    geometry.setAttribute('uv', shared.uv);
    // The hands step re-weights hand vertices for its finger joints, so each preset owns its
    // body's skinning attributes.
    geometry.setAttribute('skinIndex', new THREE.BufferAttribute(body.skinIndex.slice(), 4));
    geometry.setAttribute('skinWeight', new THREE.BufferAttribute(body.skinWeight.slice(), 4));
    const bare = this.#bodyIndexFor(sexKit, [], 0);
    geometry.setIndex(bare.attr);
    geometry.setAttribute('underCloth', bare.cloth);
    const mesh = new THREE.SkinnedMesh(geometry, this.#skinMaterial(spec));
    mesh.name = body.info.node;
    scene.add(mesh);
    scene.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton(bones));

    let minY = Infinity, maxY = -Infinity;
    for (let i = 1; i < position.length; i += 3) {
      minY = Math.min(minY, position[i]!);
      maxY = Math.max(maxY, position[i]!);
    }
    const heavy = weights[kit.morphs.indexOf('heavy')] ?? 0;
    const thin = weights[kit.morphs.indexOf('thin')] ?? 0;
    const muscle = weights[kit.morphs.indexOf('muscular')] ?? 0;
    const template = analyseSkeletal(`person:${key}`, scene, {
      height: maxY - minY,
      fem: sexKit.sex === 'f' ? 1 : 0,
      girth: 1 + 0.28 * heavy - 0.06 * thin + 0.05 * muscle,
    });
    return { key, sex: sexKit.sex, weights, template, bodyMesh: mesh, bodies: new Map(), items: new Map(), users: 0, used: ++this.#clock };
  }

  #evict(): void {
    if (this.#presets.size <= this.#maxPresets) return;
    const idle = [...this.#presets.values()].filter((p) => p.users === 0).sort((a, b) => a.used - b.used);
    for (const p of idle) {
      if (this.#presets.size <= this.#maxPresets) break;
      this.#presets.delete(p.key);
      this.#disposePreset(p);
    }
  }

  #disposePreset(p: Preset): void {
    // Detach what other presets share before disposing, so only this preset's buffers go.
    const release = (g: THREE.BufferGeometry) => {
      for (const name of SHARED_ATTRIBUTES) if (g.getAttribute(name) && this.#isShared(g.getAttribute(name))) g.deleteAttribute(name);
      g.setIndex(null);
      g.dispose();
    };
    for (const g of p.bodies.values()) release(g);
    for (const g of p.items.values()) release(g);
    release(p.bodyMesh.geometry);
    p.bodyMesh.skeleton.dispose();
  }

  #isShared(attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): boolean {
    for (const s of this.#shared.values()) if (attr === s.uv || attr === s.skinIndex || attr === s.skinWeight) return true;
    return false;
  }

  // --- geometry ---------------------------------------------------------------------------

  #itemShared(item: ItemData): ItemShared {
    const key = `${item.info.node}`;
    let s = this.#shared.get(key);
    if (!s) {
      const n = item.position.length / 3;
      s = {
        uv: new THREE.BufferAttribute(item.uv, 2),
        index: new THREE.BufferAttribute(n < 65536 ? Uint16Array.from(item.index) : item.index, 1),
        skinIndex: new THREE.BufferAttribute(item.skinIndex, 4),
        skinWeight: new THREE.BufferAttribute(item.skinWeight, 4),
      };
      this.#shared.set(key, s);
    }
    return s;
  }

  /** Body triangles left visible by the covering garments at a level, shared by every preset of a sex. */
  #bodyIndexFor(sexKit: SexKit, covering: ItemData[], level: number): { key: string; attr: THREE.BufferAttribute; cloth: THREE.BufferAttribute } {
    const body = sexKit.body;
    const lod = level > 0 ? body.lods[Math.min(level, body.lods.length) - 1] : undefined;
    const far = lod !== undefined && level >= FAR_COVER_FROM;
    const runsOf = (c: ItemData) => (far ? c.info.hidesFar ?? c.info.hides : c.info.hides) ?? [];
    const hiding = covering.filter((c) => runsOf(c).length);
    const ids = hiding.map((c) => c.info.id).sort().join('+');
    const key = `${sexKit.sex}:${lod ? level : 0}:${ids}`;
    let attr = this.#bodyIndex.get(key);
    if (!attr) {
      const tris = !lod
        ? (hiding.length ? visibleTriangles(body, hiding) : body.index)
        : (hiding.length ? visibleLodIndex(body.index, lod, hiding.flatMap(runsOf), body.weld, body.weldCount) : lod);
      const small = body.position.length / 3 < 65536;
      attr = new THREE.BufferAttribute(small ? Uint16Array.from(tris) : tris, 1);
      this.#bodyIndex.set(key, attr);
    }
    const clothKey = `${sexKit.sex}:${far ? 'far' : 'near'}:${ids}`;
    let cloth = this.#underCloth.get(clothKey);
    if (!cloth) {
      cloth = new THREE.BufferAttribute(underClothWeights(body.index, body.position.length / 3, hiding.flatMap(runsOf), body.weld, body.weldCount), 1, true);
      this.#underCloth.set(clothKey, cloth);
    }
    return { key, attr, cloth };
  }

  #bodyGeometry(p: Preset, sexKit: SexKit, worn: ItemData[], level: number): THREE.BufferGeometry {
    const { key, attr: index, cloth } = this.#bodyIndexFor(sexKit, worn, level);
    let g = p.bodies.get(key);
    if (!g) {
      const src = p.bodyMesh.geometry;
      g = new THREE.BufferGeometry();
      for (const name of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight']) g.setAttribute(name, src.getAttribute(name));
      g.setAttribute('underCloth', cloth);
      g.setIndex(index);
      p.bodies.set(key, g);
    }
    return g;
  }

  /**
   * An item baked to the preset's shape at a level, without the triangles `under` other
   * garments hide. Every level and cut shares the full item's vertices.
   */
  #itemGeometry(p: Preset, item: ItemData, under: Under | undefined, level: number): THREE.BufferGeometry {
    const lod = level > 0 ? item.lods[Math.min(level, item.lods.length) - 1] : undefined;
    const runs = !under ? [] : lod && level >= FAR_COVER_FROM ? under.farRuns : under.runs;
    if (runs.length || lod) {
      const key = `${item.info.id}|${runs.length ? under!.key : ''}|${lod ? level : 0}`;
      let v = p.items.get(key);
      if (!v) {
        const base = this.#itemGeometry(p, item, undefined, 0);
        const ik = `${p.sex}:${key}`;
        let index = this.#itemIndex.get(ik);
        if (!index) {
          const tris = !lod ? visibleIndex(item.index, runs)
            : runs.length ? visibleLodIndex(item.index, lod, runs, item.weld, item.weldCount) : lod;
          index = new THREE.BufferAttribute(item.position.length / 3 < 65536 ? Uint16Array.from(tris) : tris, 1);
          this.#itemIndex.set(ik, index);
        }
        v = new THREE.BufferGeometry();
        for (const name of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight']) v.setAttribute(name, base.getAttribute(name));
        v.setIndex(index);
        p.items.set(key, v);
      }
      return v;
    }
    let g = p.items.get(item.info.id);
    if (!g) {
      const s = this.#itemShared(item);
      const position = bakePositions(item, p.weights);
      g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(position, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(smoothNormals(position, item.index, item.weld, item.weldCount), 3));
      g.setAttribute('uv', s.uv);
      g.setAttribute('skinIndex', s.skinIndex);
      g.setAttribute('skinWeight', s.skinWeight);
      g.setIndex(s.index);
      p.items.set(item.info.id, g);
    }
    return g;
  }

  // --- materials --------------------------------------------------------------------------

  #texture(path: string, colour: boolean): THREE.Texture {
    let t = this.#textures.get(path);
    if (!t) {
      t = (colour ? this.#colourLoader : this.#detailLoader).load(this.kit.url(path));
      t.flipY = false;
      t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.anisotropy = 4;
      // Kept for the factory's life and never changed: the page needs no copy once it is uploaded.
      releaseOnUpload(t);
      this.#textures.set(path, t);
    }
    return t;
  }

  #skinMaterial(spec: PersonSpec): THREE.MeshStandardMaterial {
    const key = `skin:${spec.skin}:${spec.skinTint}`;
    let m = this.#materials.get(key);
    if (!m) {
      const skin = this.kit.json.skins.find((s) => s.id === spec.skin) ?? this.kit.json.skins.find((s) => s.sex === spec.sex);
      m = new THREE.MeshStandardMaterial({
        name: key,
        color: new THREE.Color(spec.skinTint),
        roughness: 0.6,
        metalness: 0,
        envMapIntensity: 0.7,
        ...(skin ? { map: this.#texture(skin.map, true) } : {}),
      });
      pushSkinUnderCloth(m);
      this.#materials.set(key, m);
    }
    return m;
  }

  #itemMaterial(spec: PersonSpec, info: KitItemInfo, colour: string | undefined): THREE.MeshStandardMaterial {
    const eye = info.slot === 'eyes' ? this.kit.json.eyes.find((e) => e.id === spec.eyes) ?? this.kit.json.eyes[0] : undefined;
    const key = `${spec.sex}:${info.id}:${colour ?? ''}:${eye?.id ?? ''}`;
    let m = this.#materials.get(key);
    if (!m) {
      const map = eye ? eye.map : info.map;
      const roughness = info.slot === 'eyes' ? 0.12 : info.slot === 'hair' ? 0.5 : info.slot === 'shoes' ? 0.6 : info.slot === 'brows' || info.slot === 'lashes' ? 0.7 : 0.86;
      m = new THREE.MeshStandardMaterial({
        name: key,
        color: new THREE.Color(colour && info.colour === 'tint' ? colour : '#ffffff'),
        roughness,
        metalness: 0,
        envMapIntensity: info.slot === 'eyes' ? 1.2 : 0.8,
        side: info.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
        // Hair, brows and lashes are cut out of their textures (no MSAA, so no alpha to coverage).
        ...(info.alpha ? { alphaTest: info.slot === 'lashes' ? 0.35 : 0.45 } : {}),
        ...(map ? { map: this.#texture(map, true) } : {}),
        ...(info.normalMap ? { normalMap: this.#texture(info.normalMap, false) } : {}),
      });
      this.#materials.set(key, m);
    }
    return m;
  }
}

/** Error of each level of a kit mesh (metres), from 0 for the full mesh. */
function levelErrors(item: ItemData): number[] {
  return [0, ...item.lods.map((_, k) => item.info.lods?.[k]?.[1] ?? Infinity)];
}
