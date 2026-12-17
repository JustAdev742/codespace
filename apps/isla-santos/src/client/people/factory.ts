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
 */
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { analyseSkeletal, SkeletalCharacter, type SkeletalTemplate } from '../gameplay/character/skeletal';
import { bakeJoints, bakePositions, smoothNormals, snapWeights, visibleIndex, visibleTriangles, type MorphWeights } from './bake';
import type { ItemData, KitItemInfo, PeopleKit, Sex, SexKit } from './kit';
import { morphWeights, type PersonSpec } from './person';

/** A person: a SkeletalCharacter that knows its spec and returns its preset when disposed. */
export class Person extends SkeletalCharacter {
  #released = false;

  constructor(
    template: SkeletalTemplate,
    scene: THREE.Object3D,
    readonly spec: PersonSpec,
    private readonly release: () => void,
  ) {
    super(template, scene);
  }

  override dispose(): void {
    super.dispose();
    if (this.#released) return;
    this.#released = true;
    this.release();
  }
}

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
  /** Garment indices without the triangles other garments hide (shared by every preset). */
  readonly #itemIndex = new Map<string, THREE.BufferAttribute>();
  readonly #materials = new Map<string, THREE.MeshStandardMaterial>();
  readonly #textures = new Map<string, THREE.Texture>();
  readonly #loader = new THREE.TextureLoader();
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
    bodyMesh.geometry = this.#bodyGeometry(preset, sexKit, worn.map((w) => w.item));
    bodyMesh.material = this.#skinMaterial(spec);
    // Garments worn over others hide what runs close under them (kit `over`).
    const wornIds = new Set(worn.map((w) => w.item.info.id));
    const under = new Map<string, { key: string; runs: [number, number][] }>();
    for (const w of worn) {
      for (const [inner, runs] of Object.entries(w.item.info.over ?? {})) {
        if (!wornIds.has(inner)) continue;
        const u = under.get(inner) ?? { key: '', runs: [] };
        u.key += `${u.key ? '+' : ''}${w.item.info.id}`;
        u.runs.push(...runs);
        under.set(inner, u);
      }
    }
    const parent = bodyMesh.parent!;
    for (const w of worn) {
      const mesh = new THREE.SkinnedMesh(this.#itemGeometry(preset, w.item, under.get(w.item.info.id)), this.#itemMaterial(spec, w.item.info, w.colour));
      mesh.name = w.item.info.node;
      parent.add(mesh);
      mesh.bind(bodyMesh.skeleton, bodyMesh.bindMatrix);
    }

    const person = new Person(preset.template, scene, spec, () => {
      preset.users--;
      this.#evict();
    });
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
    geometry.setIndex(this.#bodyIndexFor(sexKit, []).attr);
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

  /** Body triangles left visible by the covering garments, shared by every preset of a sex. */
  #bodyIndexFor(sexKit: SexKit, covering: ItemData[]): { key: string; attr: THREE.BufferAttribute } {
    const hiding = covering.filter((c) => c.info.hides?.length);
    const key = `${sexKit.sex}:${hiding.map((c) => c.info.id).sort().join('+')}`;
    let attr = this.#bodyIndex.get(key);
    if (!attr) {
      const tris = hiding.length ? visibleTriangles(sexKit.body, hiding) : sexKit.body.index;
      const small = sexKit.body.position.length / 3 < 65536;
      attr = new THREE.BufferAttribute(small ? Uint16Array.from(tris) : tris, 1);
      this.#bodyIndex.set(key, attr);
    }
    return { key, attr };
  }

  #bodyGeometry(p: Preset, sexKit: SexKit, worn: ItemData[]): THREE.BufferGeometry {
    const { key, attr: index } = this.#bodyIndexFor(sexKit, worn);
    let g = p.bodies.get(key);
    if (!g) {
      const src = p.bodyMesh.geometry;
      g = new THREE.BufferGeometry();
      for (const name of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight']) g.setAttribute(name, src.getAttribute(name));
      g.setIndex(index);
      p.bodies.set(key, g);
    }
    return g;
  }

  /** An item baked to the preset's shape, without the triangles `under` other garments hide. */
  #itemGeometry(p: Preset, item: ItemData, under?: { key: string; runs: [number, number][] }): THREE.BufferGeometry {
    if (under) {
      const key = `${item.info.id}|${under.key}`;
      let v = p.items.get(key);
      if (!v) {
        const base = this.#itemGeometry(p, item);
        const ik = `${p.sex}:${key}`;
        let index = this.#itemIndex.get(ik);
        if (!index) {
          const tris = visibleIndex(item.index, under.runs);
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
      t = this.#loader.load(this.kit.url(path));
      t.flipY = false;
      t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.anisotropy = 4;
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
