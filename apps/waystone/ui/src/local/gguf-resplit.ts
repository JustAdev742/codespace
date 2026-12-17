/**
 * Rewrites a GGUF model as parts that a 32-bit WebAssembly build can open.
 *
 * In 32-bit memory llama.cpp keeps file offsets and tensor sizes in 32 bits, so a model file
 * over 4 GB, or a tensor over the 1 GB buffers of the browser engine, cannot be loaded. This
 * module plans a new split of the same model: every part is a new GGUF header followed by
 * byte ranges of the original files, so nothing is converted or quantised again. A tensor
 * too large for one buffer can be cut into consecutive row ranges, named `<name>.partN`
 * (`per_layer_token_embd.part0`, `.part1`, ...), which the engine reads as one table.
 *
 * The plan is pure data: `header` bytes and `pieces` (ranges of the source files, or zero
 * padding). The caller assembles each part, as a `Blob` of slices or by downloading the
 * ranges into a file.
 */

/** GGML tensor types: [elements per block, bytes per block], from gguf-py's GGML_QUANT_SIZES. */
const TYPE_SIZES: Record<number, [number, number]> = {
  0: [1, 4], 1: [1, 2], 2: [32, 18], 3: [32, 20], 6: [32, 22], 7: [32, 24], 8: [32, 34], 9: [32, 36],
  10: [256, 84], 11: [256, 110], 12: [256, 144], 13: [256, 176], 14: [256, 210], 15: [256, 292],
  16: [256, 66], 17: [256, 74], 18: [256, 98], 19: [256, 50], 20: [32, 18], 21: [256, 110],
  22: [256, 82], 23: [256, 136], 24: [1, 1], 25: [1, 2], 26: [1, 4], 27: [1, 8], 28: [1, 8],
  29: [256, 56], 30: [1, 2], 34: [256, 54], 35: [256, 66], 39: [32, 17], 40: [64, 36], 41: [128, 18],
  42: [64, 18], 43: [1, 1], 143: [128, 28],
};

const GGUF_MAGIC = 0x46554747; // "GGUF" little-endian
const SPLIT_KEYS = new Set(['split.no', 'split.count', 'split.tensors.count']);

/**
 * Written by the planner when asked: the browser engine then reads the layers' dense weights from the files as each layer
 * runs (llama.cpp's layer streamer, engine/llama-expert-pager.patch), so the model needs one layer of them in memory.
 */
export const STREAM_DENSE_KEY = 'wllama.stream_dense';

/**
 * The tensors the engine can read as row ranges `<name>.partN` (llama-expert-pager.patch): Qwen4's n-gram table. Any other
 * tensor stays whole, and a part must be large enough to hold it.
 */
export const CUTTABLE = new Set(['per_layer_token_embd.weight']);

export type ReadRange = (start: number, end: number) => Promise<Uint8Array>;

export interface GgufTensor {
  name: string;
  dims: number[];
  type: number;
  /** Index of the source file. */
  file: number;
  /** Absolute byte offset of the tensor's data in its source file. */
  start: number;
  nbytes: number;
}

export interface GgufHeader {
  version: number;
  /** Each key-value pair as its encoded bytes (key included), in file order. */
  kvs: { key: string; bytes: Uint8Array }[];
  tensors: GgufTensor[];
  alignment: number;
  /** Byte offset of the data section. */
  dataStart: number;
}

export function tensorBytes(type: number, dims: number[]): number {
  const ts = TYPE_SIZES[type];
  if (!ts) throw new Error(`unknown GGML type ${type}`);
  const [blk, size] = ts;
  if (dims[0] % blk !== 0) throw new Error(`row of ${dims[0]} is not a whole number of ${blk}-element blocks`);
  let rows = 1;
  for (let i = 1; i < dims.length; i++) rows *= dims[i];
  return (dims[0] / blk) * size * rows;
}

/** A forward reader over a byte source that fetches more as it goes. */
class Reader {
  private buf = new Uint8Array(0);
  private base = 0; // file offset of buf[0]
  pos = 0; // absolute file offset

  // Plain fields rather than parameter properties: Node loads this module with its type stripping (e2e/web-engine.spec.mjs).
  private readonly read: ReadRange;
  private readonly chunk: number;

  constructor(read: ReadRange, chunk: number) {
    this.read = read;
    this.chunk = chunk;
  }

  private async need(n: number): Promise<void> {
    const end = this.pos + n;
    if (end <= this.base + this.buf.length) return;
    const from = this.base + this.buf.length;
    const want = Math.max(end - from, this.chunk);
    const more = await this.read(from, from + want);
    if (more.length < end - from) throw new Error('GGUF header ends early');
    const next = new Uint8Array(this.buf.length - (this.pos - this.base) + more.length);
    next.set(this.buf.subarray(this.pos - this.base), 0);
    next.set(more, this.buf.length - (this.pos - this.base));
    this.buf = next;
    this.base = this.pos;
  }

  async bytes(n: number): Promise<Uint8Array> {
    await this.need(n);
    const off = this.pos - this.base;
    this.pos += n;
    return this.buf.slice(off, off + n);
  }

  async u32(): Promise<number> {
    const b = await this.bytes(4);
    return new DataView(b.buffer).getUint32(0, true);
  }

  async u64(): Promise<number> {
    const b = await this.bytes(8);
    const v = new DataView(b.buffer).getBigUint64(0, true);
    if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('64-bit value too large');
    return Number(v);
  }

  async str(): Promise<string> {
    const n = await this.u64();
    return new TextDecoder().decode(await this.bytes(n));
  }
}

const SCALAR_SIZE: Record<number, number> = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };

/** Reads one value of a GGUF type, returning its encoded bytes and, for scalars, its number. */
async function readValue(r: Reader, type: number): Promise<{ bytes: Uint8Array[]; num?: number }> {
  if (type in SCALAR_SIZE) {
    const b = await r.bytes(SCALAR_SIZE[type]);
    const dv = new DataView(b.buffer);
    const num = type === 0 ? dv.getUint8(0) : type === 2 ? dv.getUint16(0, true) : type === 4 ? dv.getUint32(0, true)
      : type === 5 ? dv.getInt32(0, true) : type === 10 ? Number(dv.getBigUint64(0, true)) : undefined;
    return { bytes: [b], num };
  }
  if (type === 8) {
    const len = await r.bytes(8);
    const n = Number(new DataView(len.buffer).getBigUint64(0, true));
    return { bytes: [len, await r.bytes(n)] };
  }
  if (type === 9) {
    const head = await r.bytes(12);
    const dv = new DataView(head.buffer);
    const et = dv.getUint32(0, true);
    const n = Number(dv.getBigUint64(4, true));
    const parts: Uint8Array[] = [head];
    if (et in SCALAR_SIZE) {
      parts.push(await r.bytes(n * SCALAR_SIZE[et]));
    } else {
      for (let i = 0; i < n; i++) parts.push(...(await readValue(r, et)).bytes);
    }
    return { bytes: parts };
  }
  throw new Error(`unknown GGUF value type ${type}`);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Parses the header of one GGUF file (`file` is its index among the sources). */
export async function parseGguf(read: ReadRange, file = 0, chunk = 8 << 20): Promise<GgufHeader> {
  const r = new Reader(read, chunk);
  if ((await r.u32()) !== GGUF_MAGIC) throw new Error('not a GGUF file');
  const version = await r.u32();
  if (version !== 3) throw new Error(`GGUF version ${version} is not supported`);
  const nTensors = await r.u64();
  const nKv = await r.u64();
  const kvs: GgufHeader['kvs'] = [];
  let alignment = 32;
  for (let i = 0; i < nKv; i++) {
    const keyStart = r.pos;
    const keyLen = await r.bytes(8);
    const key = new TextDecoder().decode(await r.bytes(Number(new DataView(keyLen.buffer).getBigUint64(0, true))));
    const typeBytes = await r.bytes(4);
    const type = new DataView(typeBytes.buffer).getUint32(0, true);
    const v = await readValue(r, type);
    if (key === 'general.alignment' && v.num !== undefined) alignment = v.num;
    const keyBytes = new TextEncoder().encode(key);
    const enc = concat([u64(keyBytes.length), keyBytes, typeBytes, ...v.bytes]);
    if (enc.length !== r.pos - keyStart) throw new Error('GGUF key-value re-encoding mismatch');
    kvs.push({ key, bytes: enc });
  }
  const infos: { name: string; dims: number[]; type: number; offset: number }[] = [];
  for (let i = 0; i < nTensors; i++) {
    const name = await r.str();
    const nDims = await r.u32();
    const dims: number[] = [];
    for (let d = 0; d < nDims; d++) dims.push(await r.u64());
    const type = await r.u32();
    const offset = await r.u64();
    infos.push({ name, dims, type, offset });
  }
  const dataStart = align(r.pos, alignment);
  const tensors = infos.map((t) => ({ name: t.name, dims: t.dims, type: t.type, file, start: dataStart + t.offset, nbytes: tensorBytes(t.type, t.dims) }));
  return { version, kvs, tensors, alignment, dataStart };
}

export interface PlannedPart {
  /** File name, `<base>-0000i-of-0000n.gguf`. */
  name: string;
  header: Uint8Array;
  /** What follows the header: ranges of a source file, or zero bytes. */
  pieces: ({ file: number; start: number; end: number } | { zeros: number })[];
  size: number;
}

export interface ResplitOptions {
  /** Largest part, in bytes (default 1.9 GiB). */
  maxPartBytes?: number;
  /** Tensors in CUTTABLE larger than this are cut into row ranges named `<name>.partN` (default 900 MiB). */
  maxTensorBytes?: number;
  /** Write `wllama.stream_dense` with this value into the first part (left out when undefined). */
  streamDense?: boolean;
}

function u64(n: number): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(n), true);
  return b;
}

function u32(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
}

function align(n: number, a: number): number {
  return Math.ceil(n / a) * a;
}

function gstr(s: string): Uint8Array {
  const b = new TextEncoder().encode(s);
  return concat([u64(b.length), b]);
}

function kvU16(key: string, v: number): Uint8Array {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, v, true);
  return concat([gstr(key), u32(2), b]);
}

function kvBool(key: string, v: boolean): Uint8Array {
  return concat([gstr(key), u32(7), new Uint8Array([v ? 1 : 0])]);
}

function kvI32(key: string, v: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setInt32(0, v, true);
  return concat([gstr(key), u32(5), b]);
}

/** The new tensor name for row range `i` of a tensor cut into parts. */
export function partName(name: string, i: number): string {
  return `${name.replace(/\.weight$/, '')}.part${i}`;
}

/**
 * Plans the new parts. `sources` are the parsed headers of the original files, in split
 * order; the first one's key-value pairs (without its `split.*` keys) go to the first part.
 */
export function planResplit(sources: GgufHeader[], base: string, opts: ResplitOptions = {}): PlannedPart[] {
  const maxPart = opts.maxPartBytes ?? Math.floor(1.9 * 2 ** 30);
  const maxTensor = opts.maxTensorBytes ?? 900 * 2 ** 20;
  const alignment = sources[0].alignment;

  // the tensors in order, with the large ones the engine reads in row ranges cut into them
  const tensors: GgufTensor[] = [];
  for (const src of sources) {
    for (const t of src.tensors) {
      if (t.nbytes <= maxTensor || !CUTTABLE.has(t.name)) {
        tensors.push(t);
        continue;
      }
      const rows = t.dims.slice(1).reduce((a, b) => a * b, 1);
      if (t.dims.length !== 2) throw new Error(`${t.name}: only a 2-D tensor can be cut into row ranges`);
      const rowBytes = t.nbytes / rows;
      const perPart = Math.max(1, Math.floor(maxTensor / rowBytes));
      for (let i = 0, r0 = 0; r0 < rows; i++, r0 += perPart) {
        const n = Math.min(perPart, rows - r0);
        tensors.push({ name: partName(t.name, i), dims: [t.dims[0], n], type: t.type, file: t.file, start: t.start + r0 * rowBytes, nbytes: n * rowBytes });
      }
    }
  }

  const tensorInfoSize = (t: GgufTensor) => 8 + new TextEncoder().encode(t.name).length + 4 + 8 * t.dims.length + 4 + 8;
  const extra = opts.streamDense === undefined ? [] : [kvBool(STREAM_DENSE_KEY, opts.streamDense)];
  const kvs = sources[0].kvs.filter((kv) => !SPLIT_KEYS.has(kv.key) && kv.key !== STREAM_DENSE_KEY);
  const firstKvBytes = kvs.reduce((a, kv) => a + kv.bytes.length, 0) + extra.reduce((a, b) => a + b.length, 0);
  const splitKvBytes = kvU16('split.no', 0).length + kvU16('split.count', 0).length + kvI32('split.tensors.count', 0).length;

  // greedy: fill each part up to maxPart, counting its header
  const groups: GgufTensor[][] = [];
  let cur: GgufTensor[] = [];
  let curData = 0;
  let curInfo = 0;
  const headerFor = (first: boolean, info: number) => align(24 + (first ? firstKvBytes : 0) + splitKvBytes + info, alignment);
  for (const t of tensors) {
    const add = align(t.nbytes, alignment);
    const info = tensorInfoSize(t);
    if (cur.length > 0 && headerFor(groups.length === 0, curInfo + info) + curData + add > maxPart) {
      groups.push(cur);
      cur = [];
      curData = 0;
      curInfo = 0;
    }
    if (headerFor(groups.length === 0, info) + add > maxPart) throw new Error(`${t.name} does not fit in one part`);
    cur.push(t);
    curData += add;
    curInfo += info;
  }
  if (cur.length > 0) groups.push(cur);

  const n = groups.length;
  const pad = (k: number) => String(k).padStart(5, '0');
  return groups.map((g, i) => {
    const kvParts: Uint8Array[] = [];
    if (i === 0) kvParts.push(...kvs.map((kv) => kv.bytes), ...extra);
    kvParts.push(kvU16('split.no', i), kvU16('split.count', n), kvI32('split.tensors.count', tensors.length));
    const nKv = (i === 0 ? kvs.length + extra.length : 0) + 3;
    const infoParts: Uint8Array[] = [];
    const pieces: PlannedPart['pieces'] = [];
    let off = 0;
    for (const t of g) {
      infoParts.push(gstr(t.name), u32(t.dims.length), ...t.dims.map(u64), u32(t.type), u64(off));
      pieces.push({ file: t.file, start: t.start, end: t.start + t.nbytes });
      const padded = align(t.nbytes, alignment);
      if (padded > t.nbytes) pieces.push({ zeros: padded - t.nbytes });
      off += padded;
    }
    const raw = concat([u32(GGUF_MAGIC), u32(3), u64(g.length), u64(nKv), ...kvParts, ...infoParts]);
    const header = new Uint8Array(align(raw.length, alignment));
    header.set(raw, 0);
    return { name: `${base}-${pad(i + 1)}-of-${pad(n)}.gguf`, header, pieces, size: header.length + off };
  });
}
