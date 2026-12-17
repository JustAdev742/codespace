import { describe, expect, it } from 'vitest';
import { parseGguf, partName, planResplit, STREAM_DENSE_KEY, tensorBytes, type GgufHeader, type PlannedPart } from './gguf-resplit';

// A small GGUF writer for the tests: enough of the format to build files the planner must read.
const enc = new TextEncoder();
const cat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
const num = (bytes: number, set: (dv: DataView) => void) => { const b = new Uint8Array(bytes); set(new DataView(b.buffer)); return b; };
const u32 = (v: number) => num(4, (d) => d.setUint32(0, v, true));
const u64 = (v: number) => num(8, (d) => d.setBigUint64(0, BigInt(v), true));
const str = (s: string) => { const b = enc.encode(s); return cat([u64(b.length), b]); };

type Kv = [string, number, Uint8Array];
const kvStr = (k: string, v: string): Kv => [k, 8, str(v)];
const kvU32 = (k: string, v: number): Kv => [k, 4, u32(v)];
const kvU16 = (k: string, v: number): Kv => [k, 2, num(2, (d) => d.setUint16(0, v, true))];
const kvF32 = (k: string, v: number): Kv => [k, 6, num(4, (d) => d.setFloat32(0, v, true))];
const kvBool = (k: string, v: boolean): Kv => [k, 7, new Uint8Array([v ? 1 : 0])];
const kvStrArr = (k: string, v: string[]): Kv => [k, 9, cat([u32(8), u64(v.length), ...v.map(str)])];
const kvI32Arr = (k: string, v: number[]): Kv => [k, 9, cat([u32(5), u64(v.length), ...v.map((x) => num(4, (d) => d.setInt32(0, x, true)))])];

interface T { name: string; dims: number[]; type: number; data: Uint8Array }

function gguf(kvs: Kv[], tensors: T[], alignment = 32): Uint8Array {
  const kvBytes = kvs.map(([k, t, v]) => cat([str(k), u32(t), v]));
  let off = 0;
  const infos: Uint8Array[] = [];
  const datas: Uint8Array[] = [];
  for (const t of tensors) {
    infos.push(str(t.name), u32(t.dims.length), ...t.dims.map(u64), u32(t.type), u64(off));
    const padded = Math.ceil(t.data.length / alignment) * alignment;
    const d = new Uint8Array(padded);
    d.set(t.data);
    datas.push(d);
    off += padded;
  }
  const head = cat([u32(0x46554747), u32(3), u64(tensors.length), u64(kvs.length), ...kvBytes, ...infos]);
  const padded = new Uint8Array(Math.ceil(head.length / alignment) * alignment);
  padded.set(head);
  return cat([padded, ...datas]);
}

/** Deterministic bytes so every tensor and row range is distinguishable. */
function bytes(n: number, seed: number): Uint8Array {
  const b = new Uint8Array(n);
  let x = seed * 2654435761 >>> 0;
  for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) >>> 0; b[i] = x >>> 24; }
  return b;
}

const reader = (file: Uint8Array) => async (s: number, e: number) => file.slice(s, Math.min(e, file.length));

function assemble(part: PlannedPart, sources: Uint8Array[]): Uint8Array {
  return cat([part.header, ...part.pieces.map((p) => ('zeros' in p ? new Uint8Array(p.zeros) : sources[p.file].slice(p.start, p.end)))]);
}

function kvValue(h: GgufHeader, key: string): Uint8Array | undefined {
  const kv = h.kvs.find((k) => k.key === key);
  // the value follows the 8-byte length, the key and the 4-byte type
  return kv?.bytes.slice(8 + enc.encode(key).length + 4);
}

const Q8_0 = 8; // 32 elements in 34 bytes
const F32 = 0;

// The model: two source files, a 2-D table big enough to be cut, and small tensors around it.
const table: T = { name: 'per_layer_token_embd.weight', dims: [64, 40], type: Q8_0, data: bytes(tensorBytes(Q8_0, [64, 40]), 1) };
const small = (name: string, seed: number, dims = [32, 3]): T => ({ name, dims, type: F32, data: bytes(tensorBytes(F32, dims), seed) });
const meta: Kv[] = [
  kvStr('general.architecture', 'qwen4exp'),
  kvU32('general.alignment', 32),
  kvF32('qwen4exp.rope.freq_base', 1e6),
  kvBool('qwen4exp.flag', true),
  kvStrArr('tokenizer.ggml.tokens', ['<s>', 'hello', 'wörld', '']),
  kvI32Arr('tokenizer.ggml.token_type', [3, 1, 1, -1]),
  kvU16('split.no', 0), kvU16('split.count', 2), [ 'split.tensors.count', 5, num(4, (d) => d.setInt32(0, 4, true)) ],
];
const file0 = gguf(meta, [small('token_embd.weight', 2), table]);
const file1 = gguf([kvU16('split.no', 1), kvU16('split.count', 2), ['split.tensors.count', 5, num(4, (d) => d.setInt32(0, 4, true))]],
  [small('blk.0.attn_q.weight', 3, [32, 1]), small('output.weight', 4, [32, 5])]);

async function sources(): Promise<GgufHeader[]> {
  return [await parseGguf(reader(file0), 0, 16), await parseGguf(reader(file1), 1, 16)];
}

describe('gguf-resplit', () => {
  it('reads every key-value type and the tensors of a GGUF header', async () => {
    const [h0, h1] = await sources();
    expect(h0.version).toBe(3);
    expect(h0.alignment).toBe(32);
    expect(h0.kvs.map((k) => k.key)).toEqual(meta.map((m) => m[0]));
    expect(h0.tensors.map((t) => t.name)).toEqual(['token_embd.weight', 'per_layer_token_embd.weight']);
    const t = h0.tensors[1];
    expect(t.nbytes).toBe(40 * 2 * 34);
    expect(file0.slice(t.start, t.start + t.nbytes)).toEqual(table.data);
    expect(h1.tensors[1].file).toBe(1);
  });

  it('rejects a file that is not GGUF and one cut short', async () => {
    await expect(parseGguf(reader(enc.encode('not a model at all')))).rejects.toThrow('not a GGUF file');
    await expect(parseGguf(reader(file0.slice(0, 60)), 0, 16)).rejects.toThrow('ends early');
  });

  it('cuts a large table into row ranges and packs parts under the limit', async () => {
    const src = await sources();
    // a row of Q8_0 with 64 columns is 2 blocks of 34 bytes: a 1000-byte cap gives 14 rows a part, 3 parts for 40 rows
    const plan = planResplit(src, 'm', { maxPartBytes: 1700, maxTensorBytes: 1000 });
    expect(plan.every((p) => p.size <= 1700)).toBe(true);
    expect(plan.map((p) => p.name)).toEqual(plan.map((_, i) => `m-${String(i + 1).padStart(5, '0')}-of-${String(plan.length).padStart(5, '0')}.gguf`));

    const parts = await Promise.all(plan.map(async (p) => {
      const bytesOut = assemble(p, [file0, file1]);
      expect(bytesOut.length).toBe(p.size);
      return { bytes: bytesOut, header: await parseGguf(reader(bytesOut), 0, 16) };
    }));

    // every part carries its own split keys; only the first one has the model's metadata
    parts.forEach((p, i) => {
      expect(new DataView(kvValue(p.header, 'split.no')!.buffer).getUint16(0, true)).toBe(i);
      expect(new DataView(kvValue(p.header, 'split.count')!.buffer).getUint16(0, true)).toBe(plan.length);
      expect(p.header.kvs.filter((k) => k.key.startsWith('split.')).length).toBe(3);
    });
    expect(parts[0].header.kvs.map((k) => k.key)).toContain('tokenizer.ggml.tokens');
    expect(parts.slice(1).every((p) => p.header.kvs.length === 3)).toBe(true);
    for (const key of ['general.architecture', 'qwen4exp.rope.freq_base', 'qwen4exp.flag', 'tokenizer.ggml.tokens', 'tokenizer.ggml.token_type']) {
      expect(kvValue(parts[0].header, key)).toEqual(kvValue(src[0], key));
    }

    // the tensors, in order, with the table as row ranges whose bytes are the original rows
    const all = parts.flatMap((p) => p.header.tensors.map((t) => ({ t, data: p.bytes.slice(t.start, t.start + t.nbytes) })));
    const count = new DataView(kvValue(parts[0].header, 'split.tensors.count')!.buffer).getInt32(0, true);
    expect(all.length).toBe(count);
    const names = all.map((x) => x.t.name);
    const cut = names.filter((n) => n.startsWith('per_layer_token_embd.part'));
    expect(cut).toEqual(cut.map((_, i) => partName('per_layer_token_embd.weight', i)));
    expect(cut.length).toBe(Math.ceil(40 / 14));
    expect(names).toEqual(['token_embd.weight', ...cut, 'blk.0.attn_q.weight', 'output.weight']);

    const rows = all.filter((x) => x.t.name.startsWith('per_layer_token_embd.part'));
    expect(rows.reduce((a, x) => a + x.t.dims[1], 0)).toBe(40);
    expect(rows.every((x) => x.t.dims[0] === 64 && x.t.type === Q8_0)).toBe(true);
    expect(cat(rows.map((x) => x.data))).toEqual(table.data);
    expect(all.find((x) => x.t.name === 'output.weight')!.data).toEqual(bytes(tensorBytes(F32, [32, 5]), 4));
    expect(all.find((x) => x.t.name === 'token_embd.weight')!.data).toEqual(bytes(tensorBytes(F32, [32, 3]), 2));
  });

  it('keeps a model that already fits as one part, unchanged in content', async () => {
    const src = await sources();
    const plan = planResplit(src, 'whole');
    expect(plan.length).toBe(1);
    expect(plan[0].name).toBe('whole-00001-of-00001.gguf');
    const h = await parseGguf(reader(assemble(plan[0], [file0, file1])), 0, 16);
    expect(h.tensors.map((t) => t.name)).toEqual(['token_embd.weight', 'per_layer_token_embd.weight', 'blk.0.attn_q.weight', 'output.weight']);
  });

  it('writes the stream-dense key into the first part only, and replaces one the source has', async () => {
    const src = await sources();
    const plan = planResplit(src, 'phone', { maxPartBytes: 4096, maxTensorBytes: 1000, streamDense: true });
    expect(plan.length).toBeGreaterThan(1);
    const h0 = await parseGguf(reader(assemble(plan[0], [file0, file1])), 0, 16);
    expect(kvValue(h0, STREAM_DENSE_KEY)).toEqual(new Uint8Array([1]));
    expect(h0.kvs.filter((k) => k.key === STREAM_DENSE_KEY).length).toBe(1);
    expect(kvValue(h0, 'general.architecture')).toBeDefined();
    for (let i = 1; i < plan.length; i++) {
      const h = await parseGguf(reader(assemble(plan[i], [file0, file1])), 0, 16);
      expect(kvValue(h, STREAM_DENSE_KEY)).toBeUndefined();
    }
    // a source that already carries the key gets the new value, once
    const off = planResplit([{ ...src[0], kvs: [...src[0].kvs, ...h0.kvs.filter((k) => k.key === STREAM_DENSE_KEY)] }, src[1]], 'off', { streamDense: false });
    const h = await parseGguf(reader(assemble(off[0], [file0, file1])), 0, 16);
    expect(h.kvs.filter((k) => k.key === STREAM_DENSE_KEY).length).toBe(1);
    expect(kvValue(h, STREAM_DENSE_KEY)).toEqual(new Uint8Array([0]));
    // without the option the parts carry no key
    const none = planResplit(src, 'plain');
    expect(kvValue(await parseGguf(reader(assemble(none[0], [file0, file1])), 0, 16), STREAM_DENSE_KEY)).toBeUndefined();
  });

  it('refuses a tensor it cannot place or cut', async () => {
    const src = await sources();
    expect(() => planResplit(src, 'm', { maxPartBytes: 200, maxTensorBytes: 10_000 })).toThrow('does not fit in one part');
    const cube = await parseGguf(reader(gguf([kvU32('general.alignment', 32)], [{ name: 'per_layer_token_embd.weight', dims: [32, 4, 4], type: F32, data: bytes(2048, 9) }])));
    expect(() => planResplit([cube], 'm', { maxTensorBytes: 1024 })).toThrow('only a 2-D tensor');
  });

  it('cuts only the tensors the engine reads in row ranges', async () => {
    const src = await sources();
    // output.weight (640 bytes) is over the cap but the engine cannot read it in parts: it stays whole
    const plan = planResplit(src, 'm', { maxTensorBytes: 600 });
    const names = (await Promise.all(plan.map((p) => parseGguf(reader(assemble(p, [file0, file1])), 0, 16)))).flatMap((h) => h.tensors.map((t) => t.name));
    expect(names).toContain('output.weight');
    expect(names).not.toContain('per_layer_token_embd.weight');
    expect(names).toContain(partName('per_layer_token_embd.weight', 0));
  });

  it('knows the sizes of the quantised types the models use', () => {
    expect(tensorBytes(20, [128, 1])).toBe(72); // IQ4_NL, the n-gram table's rows
    expect(tensorBytes(16, [256, 2])).toBe(132); // IQ2_XXS
    expect(tensorBytes(12, [256, 1])).toBe(144); // Q4_K
    expect(() => tensorBytes(8, [33, 1])).toThrow('whole number');
    expect(() => tensorBytes(999, [32])).toThrow('unknown GGML type');
  });
});
