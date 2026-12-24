// What the page and the worker say to each other.
import type { LoadOptions, WorldOptions } from './index';
import type { Assists, Controls, MeshData, Quat, Vec3, VehicleInfo } from './types';

export type RemoteOptions = LoadOptions & WorldOptions;
/** A call: `op` names a function of the worker's table. The worker answers with an Answer if `call` is not 0. */
export interface Call { call: number; op: string; args: unknown[] }
export interface Answer { call: number; result?: unknown; error?: string; problems?: string[] }
export interface Added { id: number; info: VehicleInfo; body: MeshData; wheels: MeshData[]; shoe: MeshData | null; belts: Float32Array[] }
/** One frame's input: the time to go forward, what every driver does, where the page's own bodies are, and buffers to use again. */
export interface StepInput {
  seconds: number; fixed: boolean; drivers: { id: number; controls: Controls; assists: Assists }[];
  bodies: { key: number; position: Vec3; rotation: Quat; velocity: Vec3; angularVelocity: Vec3 }[]; spare: ArrayBuffer[];
}
/** One frame's output. `states` holds the core's own structs in the order of `ids`; `meshes` those that have changed: positions, normals and, if `torn`, indices; for a belt the matrices of its shoes, `torn` if it has come off. */
export interface Frame { frame: true; steps: number; time: number; ids: number[]; states: ArrayBuffer; impulses: { key: number; impulse: Vec3; angularImpulse: Vec3 }[]; meshes: { key: number; torn: boolean; data: ArrayBuffer }[] }
