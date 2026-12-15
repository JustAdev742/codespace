import { Packr } from 'msgpackr';
import { ProtocolError } from './bytes';
import {
  ClientSchemas, LIMITS, MsgType, ServerSchemas,
  type ClientControlType, type ClientPayload, type ServerControlType, type ServerPayload,
} from './protocol';

/**
 * Encoding and strict decoding of control messages: [u8 type][MessagePack payload].
 *
 * Untrusted bytes never reach msgpackr directly. scanMsgpack() first walks the payload and
 * accepts only plain data (nil, booleans, numbers, strings, binary, arrays, string-keyed maps)
 * within depth/size limits. That matters: msgpackr otherwise honours extension types from the
 * input (record definitions that persist in the decoder, typed arrays, RegExp, Error,
 * bundled strings), which a hostile client could use to corrupt decoder state or allocate
 * memory. After the scan, the decoded value is validated against the message's zod schema.
 */

const packr = new Packr({
  useRecords: false,
  moreTypes: false,
  structuredClone: false,
  mapsAsObjects: true,
  int64AsType: 'number',
  encodeUndefinedAsNil: true,
  // Runtime option (missing from msgpackr's typings): omit undefined-valued keys.
  ...({ skipValues: [undefined] } as object),
});

export interface ScanLimits {
  maxDepth: number;
  maxItems: number;
  maxStringBytes: number;
  maxContainerLength: number;
}

export const DEFAULT_SCAN_LIMITS: ScanLimits = { maxDepth: 8, maxItems: 4096, maxStringBytes: 4096, maxContainerLength: 1024 };
/** Server messages can carry bigger lists (player rosters, garages, inventories). */
export const SERVER_SCAN_LIMITS: ScanLimits = { maxDepth: 10, maxItems: 65536, maxStringBytes: 16384, maxContainerLength: 8192 };

/**
 * Validate that `buf[start..end)` is exactly one MessagePack value made only of plain data.
 * Throws ProtocolError otherwise. Linear in the input size; no recursion beyond maxDepth.
 */
export function scanMsgpack(buf: Uint8Array, start: number, end: number, limits: ScanLimits = DEFAULT_SCAN_LIMITS): void {
  let pos = start;
  let items = 0;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const need = (n: number) => {
    if (pos + n > end) throw new ProtocolError('truncated', 'msgpack truncated');
  };
  const len8 = () => { need(1); return buf[pos++]!; };
  const len16 = () => { need(2); const v = view.getUint16(pos); pos += 2; return v; };
  const len32 = () => { need(4); const v = view.getUint32(pos); pos += 4; return v; };
  const skipStr = (n: number) => {
    if (n > limits.maxStringBytes) throw new ProtocolError('limit', 'string too long');
    need(n);
    pos += n;
  };

  const value = (depth: number, mustBeKey: boolean): void => {
    if (++items > limits.maxItems) throw new ProtocolError('limit', 'too many msgpack items');
    need(1);
    const b = buf[pos++]!;
    const isStr = (b >= 0xa0 && b <= 0xbf) || b === 0xd9 || b === 0xda || b === 0xdb;
    if (mustBeKey && !isStr) throw new ProtocolError('bad_msgpack', 'map keys must be strings');
    if (b <= 0x7f || b >= 0xe0) return; // fixint
    if (b >= 0xa0 && b <= 0xbf) return skipStr(b & 0x1f);
    if (b >= 0x80 && b <= 0x8f) return container(depth, b & 0x0f, true);
    if (b >= 0x90 && b <= 0x9f) return container(depth, b & 0x0f, false);
    switch (b) {
      case 0xc0: case 0xc2: case 0xc3: return;
      case 0xc4: return skipStr(len8());
      case 0xc5: return skipStr(len16());
      case 0xc6: return skipStr(len32());
      case 0xca: need(4); pos += 4; return;
      case 0xcb: need(8); pos += 8; return;
      case 0xcc: case 0xd0: need(1); pos += 1; return;
      case 0xcd: case 0xd1: need(2); pos += 2; return;
      case 0xce: case 0xd2: need(4); pos += 4; return;
      case 0xcf: case 0xd3: need(8); pos += 8; return;
      case 0xd9: return skipStr(len8());
      case 0xda: return skipStr(len16());
      case 0xdb: return skipStr(len32());
      case 0xdc: return container(depth, len16(), false);
      case 0xdd: return container(depth, len32(), false);
      case 0xde: return container(depth, len16(), true);
      case 0xdf: return container(depth, len32(), true);
      default:
        // 0xc1 (never used), 0xc7-0xc9 ext, 0xd4-0xd8 fixext
        throw new ProtocolError('bad_msgpack', `type byte 0x${b.toString(16)} not allowed`);
    }
  };
  const container = (depth: number, n: number, isMap: boolean): void => {
    if (depth + 1 > limits.maxDepth) throw new ProtocolError('limit', 'msgpack nesting too deep');
    if (n > limits.maxContainerLength) throw new ProtocolError('limit', 'msgpack container too long');
    for (let i = 0; i < n; i++) {
      if (isMap) value(depth + 1, true);
      value(depth + 1, false);
    }
  };

  value(0, false);
  if (pos !== end) throw new ProtocolError('trailing_bytes', 'bytes after msgpack value');
}

/** Encode a server -> client control message. */
export function encodeServer<T extends ServerControlType>(type: T, payload: ServerPayload<T>): Uint8Array {
  return frame(type, payload);
}

/** Encode a client -> server control message. */
export function encodeClient<T extends ClientControlType>(type: T, payload: ClientPayload<T>): Uint8Array {
  return frame(type, payload);
}

function frame(type: number, payload: unknown): Uint8Array {
  const body = packr.pack(payload);
  const out = new Uint8Array(body.length + 1);
  out[0] = type;
  out.set(body, 1);
  return out;
}

export type DecodedClient = { [T in ClientControlType]: { type: T; data: ClientPayload<T> } }[ClientControlType];
export type DecodedServer = { [T in ServerControlType]: { type: T; data: ServerPayload<T> } }[ServerControlType];

function decodeBody(bytes: Uint8Array, limits: ScanLimits): unknown {
  scanMsgpack(bytes, 1, bytes.length, limits);
  try {
    return packr.unpack(bytes.subarray(1));
  } catch (e) {
    throw new ProtocolError('bad_msgpack', e instanceof Error ? e.message : 'unpack failed');
  }
}

/**
 * Decode and validate a client control message (not Move: check the type byte first).
 * Throws ProtocolError on anything malformed, oversized or not matching its schema.
 */
export function decodeClient(bytes: Uint8Array): DecodedClient {
  if (bytes.length < 2) throw new ProtocolError('truncated');
  if (bytes.length > LIMITS.maxClientMessageBytes) throw new ProtocolError('too_large');
  const type = bytes[0]!;
  const schema = (ClientSchemas as Record<number, { safeParse(v: unknown): { success: boolean; data?: unknown; error?: { issues: Array<{ path: PropertyKey[]; message: string }> } } }>)[type];
  if (!schema) throw new ProtocolError('unknown_type', `client message type ${type}`);
  const raw = decodeBody(bytes, DEFAULT_SCAN_LIMITS);
  const r = schema.safeParse(raw);
  if (!r.success) throw new ProtocolError('invalid', formatIssues(r.error!.issues));
  return { type, data: r.data } as DecodedClient;
}

/** Decode and validate a server control message (not Snapshot). */
export function decodeServer(bytes: Uint8Array): DecodedServer {
  if (bytes.length < 2) throw new ProtocolError('truncated');
  if (bytes.length > LIMITS.maxServerMessageBytes) throw new ProtocolError('too_large');
  const type = bytes[0]!;
  const schema = (ServerSchemas as Record<number, { safeParse(v: unknown): { success: boolean; data?: unknown; error?: { issues: Array<{ path: PropertyKey[]; message: string }> } } }>)[type];
  if (!schema) throw new ProtocolError('unknown_type', `server message type ${type}`);
  const raw = decodeBody(bytes, SERVER_SCAN_LIMITS);
  const r = schema.safeParse(raw);
  if (!r.success) throw new ProtocolError('invalid', formatIssues(r.error!.issues));
  return { type, data: r.data } as DecodedServer;
}

function formatIssues(issues: Array<{ path: PropertyKey[]; message: string }>): string {
  return issues
    .slice(0, 3)
    .map((i) => `${i.path.map(String).join('.') || '(root)'}: ${i.message}`)
    .join('; ');
}

/** Pack an arbitrary plain value (RPC results, event data) the same way messages are packed. */
export function packValue(v: unknown): Uint8Array {
  return packr.pack(v);
}

export { MsgType };
