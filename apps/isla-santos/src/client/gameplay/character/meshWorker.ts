/**
 * Builds character meshes off the main thread. Pure math modules only (no three.js).
 */
import type { CharacterAppearance } from '../../core/contracts';
import { BodyModel, type BodyMesh } from './body';
import { buildRig } from './rig';

export interface MeshRequest {
  id: number;
  appearance: CharacterAppearance;
  bodyCell: number;
  /** Fine head cell size, or null to mesh the whole character in one piece. */
  headCell: number | null;
}

export interface MeshResponse {
  id: number;
  body?: BodyMesh;
  head?: BodyMesh | null;
  error?: string;
}

export function buildCharacterMeshes(req: MeshRequest): { body: BodyMesh; head: BodyMesh | null } {
  const rig = buildRig(req.appearance);
  const model = new BodyModel(req.appearance, rig);
  const body = model.build(req.bodyCell, req.headCell ? 'body' : 'full');
  const head = req.headCell ? model.build(req.headCell, 'head') : null;
  return { body, head };
}

function buffers(m: BodyMesh | null): ArrayBuffer[] {
  if (!m) return [];
  return [m.positions, m.normals, m.indices, m.skinIndex, m.skinWeight, m.region, m.ao].map((a) => a.buffer as ArrayBuffer);
}

const scope = globalThis as unknown as { onmessage: ((e: MessageEvent<MeshRequest>) => void) | null; postMessage(msg: unknown, transfer: Transferable[]): void; document?: unknown };
if (typeof scope.document === 'undefined' && typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope !== 'undefined') {
  scope.onmessage = (e) => {
    const req = e.data;
    try {
      const { body, head } = buildCharacterMeshes(req);
      const res: MeshResponse = { id: req.id, body, head };
      scope.postMessage(res, [...buffers(body), ...buffers(head)]);
    } catch (err) {
      const res: MeshResponse = { id: req.id, error: String((err as Error)?.stack ?? err) };
      scope.postMessage(res, []);
    }
  };
}
