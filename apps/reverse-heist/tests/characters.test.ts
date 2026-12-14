// The rigged characters: the baked files in public/characters parse, their clips pose sanely,
// and what someone is doing picks the right clip.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CAST, MAX_JOINTS, VERTEX_BYTES, blendPose, clipFor, parseCharacter, samplePose, stanceOf } from "../src/client/render/characters";

const DIR = join(__dirname, "../public/characters");
const read = (name: string) => {
  const b = readFileSync(join(DIR, name));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const files = readdirSync(DIR).filter((f) => f.endsWith(".rhc"));

describe("character files", () => {
  it("has a file for every character in the cast", () => {
    for (const name of new Set(Object.values(CAST))) expect(files).toContain(`${name}.rhc`);
  });

  for (const file of files) {
    describe(file, () => {
      const c = parseCharacter(read(file));

      it("is a mesh the engine can draw", () => {
        expect(c.vertexCount).toBeGreaterThan(500);
        expect(c.vertexCount).toBeLessThan(65536);
        expect(c.vertices.byteLength).toBe(c.vertexCount * VERTEX_BYTES);
        expect(c.indices.length % 3).toBe(0);
        expect(Math.max(...c.indices)).toBeLessThan(c.vertexCount);
        expect(c.joints).toBeLessThanOrEqual(MAX_JOINTS);
        // a JPEG
        expect(c.texture && c.texture[0] === 0xff && c.texture[1] === 0xd8).toBe(true);
        // small enough to fetch during a shift
        expect(read(file).byteLength).toBeLessThan(700_000);
      });

      it("stands on the floor, a person's height, facing along X", () => {
        const v = new DataView(c.vertices);
        let lo = [Infinity, Infinity, Infinity];
        let hi = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < c.vertexCount; i++)
          for (let k = 0; k < 3; k++) {
            const x = v.getFloat32(i * VERTEX_BYTES + k * 4, true);
            lo[k] = Math.min(lo[k], x);
            hi[k] = Math.max(hi[k], x);
          }
        expect(lo[2]).toBeCloseTo(0, 2);
        expect(hi[2]).toBeCloseTo(c.height, 2);
        expect(c.height).toBeGreaterThan(1.5);
        expect(c.height).toBeLessThan(2);
        // arms out to the sides in the bind pose: wider across Y than deep along X
        expect(hi[1] - lo[1]).toBeGreaterThan((hi[0] - lo[0]) * 2);
      });

      it("every vertex follows joints that exist, with weights that add up", () => {
        const b = new Uint8Array(c.vertices);
        for (let i = 0; i < c.vertexCount; i++) {
          const at = i * VERTEX_BYTES;
          let sum = 0;
          for (let k = 0; k < 4; k++) {
            sum += b[at + 24 + k];
            if (b[at + 24 + k] > 0) expect(b[at + 20 + k]).toBeLessThan(c.joints);
          }
          expect(sum).toBe(255);
        }
      });

      it("has the clips the game asks for, and they keep the figure together", () => {
        for (const name of ["idle", "walk", "run"]) expect(c.clips.has(name)).toBe(true);
        const pose = new Float32Array(c.joints * 12);
        for (const clip of c.clips.values()) {
          expect(clip.loop).toBe(true);
          for (const t of [0, 0.37, clip.frames / clip.fps - 0.001, 12.3]) {
            samplePose(clip, c.joints, t, pose);
            for (let j = 0; j < c.joints; j++) {
              // each joint's matrix is a rotation (no shear, no collapse) and stays near the body
              const m = pose.subarray(j * 12, j * 12 + 12);
              const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
              expect(det).toBeGreaterThan(0.7);
              expect(det).toBeLessThan(1.4);
              expect(Math.hypot(m[3], m[7], m[11])).toBeLessThan(3);
            }
          }
        }
      });

      it("walks on the spot: the hips do not travel over a walk cycle", () => {
        const walk = c.clips.get("walk")!;
        const pose = new Float32Array(c.joints * 12);
        const xs: number[] = [];
        for (let f = 0; f < walk.frames; f++) {
          samplePose(walk, c.joints, f / walk.fps, pose);
          // where joint 0 (the hips) carries a point at hip height
          xs.push(pose[2] * 1 + pose[3]);
        }
        expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(0.25);
      });
    });
  }
});

describe("posing", () => {
  const clip = { name: "t", fps: 2, frames: 3, loop: true, data: new Float32Array([0, 10, 20]) };

  it("blends between frames and wraps a loop", () => {
    const out = new Float32Array(1);
    // one "joint" of one float is enough to see the arithmetic
    const sample = (t: number, loop = true) => {
      const d = new Float32Array(36);
      d[0] = 0;
      d[12] = 10;
      d[24] = 20;
      const o = new Float32Array(12);
      samplePose({ ...clip, loop, data: d }, 1, t, o);
      return o[0];
    };
    expect(sample(0)).toBe(0);
    expect(sample(0.25)).toBeCloseTo(5);
    expect(sample(1)).toBeCloseTo(20);
    // past the last frame a loop heads back to its first
    expect(sample(1.25)).toBeCloseTo(10);
    expect(sample(1.5)).toBeCloseTo(0);
    // a clip that plays once holds its last frame
    expect(sample(5, false)).toBe(20);
    expect(out.length).toBe(1);
  });

  it("cross-fades one pose towards another", () => {
    const a = new Float32Array([0, 4]);
    blendPose(a, new Float32Array([10, 8]), 0.25, 2);
    expect([...a]).toEqual([2.5, 5]);
  });

  it("picks the clip for what someone is doing", () => {
    const base = { moving: false, running: false, crouch: false, busy: null };
    expect(stanceOf(base)).toBe("idle");
    expect(stanceOf({ ...base, moving: true })).toBe("walk");
    expect(stanceOf({ ...base, moving: true, running: true })).toBe("run");
    expect(stanceOf({ ...base, moving: true, crouch: true })).toBe("sneak");
    expect(stanceOf({ ...base, busy: "crackSafe" })).toBe("work");
    // work done standing at a panel is an idle stance, and moving wins over working
    expect(stanceOf({ ...base, busy: "hack" })).toBe("idle");
    expect(stanceOf({ ...base, moving: true, busy: "crackSafe" })).toBe("walk");
  });

  it("falls back to a clip the character has", () => {
    const only = (names: string[]) => ({ clips: new Map(names.map((n) => [n, { ...clip, name: n }])) }) as never;
    expect(clipFor(only(["idle", "walk"]), "sneak")!.name).toBe("walk");
    expect(clipFor(only(["idle"]), "work")!.name).toBe("idle");
    expect(clipFor(only([]), "idle")).toBeNull();
  });

  it("refuses a file that is not a character", () => {
    expect(() => parseCharacter(new ArrayBuffer(4))).toThrow();
    expect(() => parseCharacter(new TextEncoder().encode("glTF and then some more bytes").buffer as ArrayBuffer)).toThrow();
  });
});
