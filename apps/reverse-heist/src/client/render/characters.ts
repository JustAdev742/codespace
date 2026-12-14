// Rigged, textured characters for the 3D engine. The files are baked ahead of time by
// tools/bake_character.py: a mesh in the game's own axes (X forward, Y left, Z up, metres,
// feet on the floor), a texture, and for every animation clip one 3x4 skinning matrix per
// joint per frame. Nothing here knows about skeletons: posing a character is a lookup and a
// blend, and drawing one is a matrix palette handed to the vertex shader.
//
// The canvas renderer does not use these; it keeps the figures built in figures.ts, which the
// engine also falls back to until a character's file has arrived.

export const MAX_JOINTS = 64;
/** bytes per vertex: position f32 x3, normal i8 x3 + pad, uv u16 x2, joints u8 x4, weights u8 x4 */
export const VERTEX_BYTES = 28;
const FLOATS_PER_JOINT = 12;

export interface Clip {
  name: string;
  fps: number;
  frames: number;
  loop: boolean;
  /** frames x joints x 12: the rows of a 3x4 matrix */
  data: Float32Array;
}

export interface CharacterData {
  vertexCount: number;
  vertices: ArrayBuffer;
  indices: Uint16Array;
  joints: number;
  height: number;
  /** a prop's width for a length of 1 (its length lies along X); 0 for a character */
  width: number;
  clips: Map<string, Clip>;
  /** JPEG bytes, or null for an untextured character */
  texture: Uint8Array | null;
}

/** Reads a baked character file. Throws on anything that is not one. */
export function parseCharacter(buf: ArrayBuffer): CharacterData {
  const view = new DataView(buf);
  if (buf.byteLength < 8 || view.getUint32(0, true) !== 0x31434852) throw new Error("not a character file");
  const headLen = view.getUint32(4, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, headLen))) as {
    version: number;
    vertices: number;
    triangles: number;
    joints: string[];
    height: number;
    width?: number;
    clips: { name: string; fps: number; frames: number; loop: boolean }[];
    sections: Record<string, [number, number]>;
  };
  if (head.version !== 1) throw new Error("character file version " + head.version);
  const joints = head.joints.length;
  if (joints < 1 || joints > MAX_JOINTS) throw new Error(`character has ${joints} joints`);
  const section = (name: string): [number, number] => {
    const s = head.sections[name];
    if (!s || s[0] + s[1] > buf.byteLength) throw new Error("character file is missing " + name);
    return s;
  };
  const [vAt, vLen] = section("vertices");
  if (vLen !== head.vertices * VERTEX_BYTES) throw new Error("character vertex data is the wrong size");
  const [iAt, iLen] = section("indices");
  if (iLen !== head.triangles * 6) throw new Error("character index data is the wrong size");
  const clips = new Map<string, Clip>();
  head.clips.forEach((c, k) => {
    const [at, len] = section("clip" + k);
    if (len !== c.frames * joints * FLOATS_PER_JOINT * 4 || c.frames < 1) throw new Error(`clip ${c.name} is the wrong size`);
    clips.set(c.name, { name: c.name, fps: c.fps, frames: c.frames, loop: c.loop, data: new Float32Array(buf.slice(at, at + len)) });
  });
  const [tAt, tLen] = section("texture");
  return {
    vertexCount: head.vertices,
    vertices: buf.slice(vAt, vAt + vLen),
    indices: new Uint16Array(buf.slice(iAt, iAt + iLen)),
    joints,
    height: head.height,
    width: head.width ?? 0,
    clips,
    texture: tLen ? new Uint8Array(buf.slice(tAt, tAt + tLen)) : null,
  };
}

/** The pose of a clip at a time in seconds, into `out` (joints x 12). Loops wrap; others hold their last frame. */
export function samplePose(clip: Clip, joints: number, seconds: number, out: Float32Array) {
  const n = joints * FLOATS_PER_JOINT;
  const f = Math.max(0, seconds) * clip.fps;
  let i0 = Math.floor(f);
  let k = f - i0;
  let i1: number;
  if (clip.loop) {
    i0 %= clip.frames;
    i1 = (i0 + 1) % clip.frames;
  } else if (i0 >= clip.frames - 1) {
    i0 = i1 = clip.frames - 1;
    k = 0;
  } else i1 = i0 + 1;
  const a = i0 * n;
  const b = i1 * n;
  const d = clip.data;
  for (let j = 0; j < n; j++) out[j] = d[a + j] + (d[b + j] - d[a + j]) * k;
}

/** `out` moved a fraction k of the way from itself towards `to` (a short cross-fade between clips). */
export function blendPose(out: Float32Array, to: Float32Array, k: number, n: number) {
  for (let j = 0; j < n; j++) out[j] += (to[j] - out[j]) * k;
}

export type Stance = "idle" | "walk" | "run" | "sneak" | "work";

/** actions done down at floor level: the figure crouches over its hands */
const LOW_WORK = new Set(["crackVault", "crackSafe", "grabLoot", "disableRobot", "forceHatch", "sabotageGen"]);

/** What someone is doing, as the clip that shows it. */
export function stanceOf(a: { moving: boolean; running: boolean; crouch?: boolean; busy: string | null }): Stance {
  if (a.moving) return a.running ? "run" : a.crouch ? "sneak" : "walk";
  if (a.busy && LOW_WORK.has(a.busy)) return "work";
  return "idle";
}

/** the clip for a stance, falling back through what a character has */
export function clipFor(c: CharacterData, s: Stance): Clip | null {
  const order: Record<Stance, string[]> = {
    idle: ["idle", "walk"],
    walk: ["walk", "idle"],
    run: ["run", "walk", "idle"],
    sneak: ["sneak", "walk", "idle"],
    work: ["work", "idle", "walk"],
  };
  for (const name of order[s]) {
    const clip = c.clips.get(name);
    if (clip) return clip;
  }
  return null;
}

// ------------------------------------------------------------------ who is played by what
/** a look (see figures.ts) to the character file that plays it; looks not listed keep their built figure */
export const CAST: Record<string, string> = {
  crew: "burglar",
  staff_cleaner: "cleaner",
  staff_it: "it",
  staff_manager: "manager",
  police: "police",
};

/** a kind of prop (see mesh.ts) to the models that can stand in for it, each a file in public/props */
export const STAND_INS: Record<string, string[]> = {
  car: ["saloon", "hatch"],
  van: ["van"],
};

export interface LoadedCharacter {
  data: CharacterData;
  image: ImageBitmap | null;
}

const loaded = new Map<string, LoadedCharacter>();
const pending = new Set<string>();
let arrivals = 0;

/** Goes up each time a model arrives: scenery built before it came is rebuilt with it. */
export function modelsLoaded(): number {
  return arrivals;
}

/** The model standing in for a prop of this kind, once its file has arrived; `pick` (0..1) chooses among them. */
export function standInFor(kind: string, pick: number): LoadedCharacter | null {
  const names = STAND_INS[kind];
  if (!names) return null;
  return loaded.get("props/" + names[Math.min(names.length - 1, Math.floor(pick * names.length))]) ?? null;
}

/** The character that plays a look, once its file has arrived. */
export function characterFor(look: string): LoadedCharacter | null {
  const name = CAST[look];
  return name ? (loaded.get("characters/" + name) ?? null) : null;
}

/**
 * Starts fetching every character in the cast and every prop model, once. Called when the 3D engine has proved it can
 * run, so a machine that falls back to the canvas renderer never downloads them.
 */
export function requestCharacters(base: string) {
  const files = [...new Set(Object.values(CAST))].map((n) => "characters/" + n).concat(Object.values(STAND_INS).flatMap((l) => l.map((n) => "props/" + n)));
  for (const name of files) {
    if (loaded.has(name) || pending.has(name)) continue;
    pending.add(name);
    void (async () => {
      try {
        const res = await fetch(`${base}${name}.rhc`);
        if (!res.ok) throw new Error(String(res.status));
        const data = parseCharacter(await res.arrayBuffer());
        const image = data.texture ? await createImageBitmap(new Blob([data.texture as BlobPart], { type: "image/jpeg" })) : null;
        loaded.set(name, { data, image });
        arrivals++;
      } catch {
        // the built figures stay; the name stays pending, so it is not asked for again on every frame
      }
    })();
  }
}
