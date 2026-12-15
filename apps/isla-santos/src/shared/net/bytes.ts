/**
 * Byte-level primitives for the binary protocol: a growable writer and a bounds-checked
 * reader with LEB128 varints and zigzag signed integers. Shared by client and server.
 *
 * Every read is bounds-checked and throws ProtocolError, so a truncated or hostile buffer can
 * never read past its end or allocate unbounded memory. Writers are meant to be reused
 * (reset()) so encoding in the snapshot hot path does not allocate.
 */

export class ProtocolError extends Error {
  constructor(readonly code: string, message?: string) {
    super(message ? `${code}: ${message}` : code);
    this.name = 'ProtocolError';
  }
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

/** Zigzag-map a signed safe integer to an unsigned one (0,-1,1,-2.. -> 0,1,2,3..). */
export function zigzag(n: number): number {
  return n >= 0 ? n * 2 : -n * 2 - 1;
}

export function unzigzag(u: number): number {
  return u % 2 === 0 ? u / 2 : -(u + 1) / 2;
}

export class ByteWriter {
  #buf: Uint8Array;
  #view: DataView;
  #pos = 0;

  constructor(initialCapacity = 1024) {
    this.#buf = new Uint8Array(initialCapacity);
    this.#view = new DataView(this.#buf.buffer);
  }

  reset(): this {
    this.#pos = 0;
    return this;
  }

  get length(): number {
    return this.#pos;
  }

  #ensure(n: number): void {
    const need = this.#pos + n;
    if (need <= this.#buf.length) return;
    let cap = this.#buf.length * 2;
    while (cap < need) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.#buf.subarray(0, this.#pos));
    this.#buf = next;
    this.#view = new DataView(next.buffer);
  }

  u8(v: number): this {
    this.#ensure(1);
    this.#buf[this.#pos++] = v & 0xff;
    return this;
  }

  u16(v: number): this {
    this.#ensure(2);
    this.#view.setUint16(this.#pos, v & 0xffff, true);
    this.#pos += 2;
    return this;
  }

  u32(v: number): this {
    this.#ensure(4);
    this.#view.setUint32(this.#pos, v >>> 0, true);
    this.#pos += 4;
    return this;
  }

  f32(v: number): this {
    this.#ensure(4);
    this.#view.setFloat32(this.#pos, v, true);
    this.#pos += 4;
    return this;
  }

  /** Unsigned LEB128 varint for 0 <= v <= 2^53 - 1. */
  varu(v: number): this {
    if (!(v >= 0) || v > Number.MAX_SAFE_INTEGER || v !== Math.floor(v)) throw new ProtocolError('encode_range', `varu out of range: ${v}`);
    // 2^53 needs at most 8 groups of 7 bits.
    this.#ensure(8);
    if (v < 0x80) {
      this.#buf[this.#pos++] = v;
      return this;
    }
    while (v >= 0x80) {
      this.#buf[this.#pos++] = (v % 0x80) | 0x80;
      v = Math.floor(v / 0x80);
    }
    this.#buf[this.#pos++] = v;
    return this;
  }

  /** Signed zigzag varint for safe integers. */
  vari(v: number): this {
    return this.varu(zigzag(v));
  }

  bytes(src: Uint8Array): this {
    this.#ensure(src.length);
    this.#buf.set(src, this.#pos);
    this.#pos += src.length;
    return this;
  }

  /** UTF-8 string prefixed with its byte length as a varint. */
  str(s: string): this {
    // Worst case 3 bytes per UTF-16 unit.
    this.#ensure(5 + s.length * 3);
    const lenPos = this.#pos;
    // Reserve one byte for the length; shift if the length needs more.
    const r = textEncoder.encodeInto(s, this.#buf.subarray(lenPos + 1));
    const n = r.written;
    if (n < 0x80) {
      this.#buf[lenPos] = n;
      this.#pos = lenPos + 1 + n;
      return this;
    }
    const encoded = this.#buf.slice(lenPos + 1, lenPos + 1 + n);
    this.#pos = lenPos;
    this.varu(n);
    this.bytes(encoded);
    return this;
  }

  /** View of the written bytes. Valid until the next write/reset; copy to retain. */
  view(): Uint8Array {
    return this.#buf.subarray(0, this.#pos);
  }

  /** Copy of the written bytes. */
  toBytes(): Uint8Array {
    return this.#buf.slice(0, this.#pos);
  }
}

export class ByteReader {
  readonly #buf: Uint8Array;
  readonly #view: DataView;
  #pos: number;
  readonly #end: number;

  constructor(buf: Uint8Array, offset = 0, end = buf.length) {
    this.#buf = buf;
    this.#view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    this.#pos = offset;
    this.#end = Math.min(end, buf.length);
  }

  get position(): number {
    return this.#pos;
  }

  get remaining(): number {
    return this.#end - this.#pos;
  }

  #need(n: number): void {
    if (this.#pos + n > this.#end) throw new ProtocolError('truncated', `need ${n} bytes at ${this.#pos}, have ${this.#end - this.#pos}`);
  }

  u8(): number {
    this.#need(1);
    return this.#buf[this.#pos++]!;
  }

  u16(): number {
    this.#need(2);
    const v = this.#view.getUint16(this.#pos, true);
    this.#pos += 2;
    return v;
  }

  u32(): number {
    this.#need(4);
    const v = this.#view.getUint32(this.#pos, true);
    this.#pos += 4;
    return v;
  }

  f32(): number {
    this.#need(4);
    const v = this.#view.getFloat32(this.#pos, true);
    this.#pos += 4;
    return v;
  }

  /** Unsigned varint; rejects encodings longer than 8 bytes (> 2^56) or non-safe values. */
  varu(): number {
    let result = 0;
    let mul = 1;
    for (let i = 0; i < 8; i++) {
      this.#need(1);
      const b = this.#buf[this.#pos++]!;
      result += (b & 0x7f) * mul;
      if (b < 0x80) {
        if (result > Number.MAX_SAFE_INTEGER) throw new ProtocolError('varint_range');
        return result;
      }
      mul *= 0x80;
    }
    throw new ProtocolError('varint_too_long');
  }

  vari(): number {
    return unzigzag(this.varu());
  }

  /** Varint with an inclusive upper bound (for counts and ids). */
  varuMax(max: number, what = 'value'): number {
    const v = this.varu();
    if (v > max) throw new ProtocolError('limit', `${what} ${v} exceeds ${max}`);
    return v;
  }

  bytes(n: number): Uint8Array {
    this.#need(n);
    const out = this.#buf.subarray(this.#pos, this.#pos + n);
    this.#pos += n;
    return out;
  }

  str(maxBytes: number): string {
    const n = this.varuMax(maxBytes, 'string length');
    const b = this.bytes(n);
    try {
      return textDecoder.decode(b);
    } catch {
      throw new ProtocolError('bad_utf8');
    }
  }

  expectEnd(): void {
    if (this.#pos !== this.#end) throw new ProtocolError('trailing_bytes', `${this.#end - this.#pos} unread bytes`);
  }
}
