import { Packr } from 'msgpackr';
import { describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE } from '../../client/core/contracts';
import { ByteWriter, ProtocolError } from './bytes';
import { decodeClient, decodeServer, encodeClient, encodeServer, scanMsgpack } from './messages';
import { decodeMove, emptyMove, encodeMove, moveFromSnapshot } from './move';
import { LIMITS, MsgType, PROTOCOL_VERSION } from './protocol';
import { emptyPlayer, emptyVehicle } from './snapshot';

const rawPackr = new Packr({ useRecords: false });
const frame = (type: number, value: unknown, packr: Packr = rawPackr) => {
  const body = packr.pack(value);
  const out = new Uint8Array(body.length + 1);
  out[0] = type;
  out.set(body, 1);
  return out;
};

describe('control messages', () => {
  it('round-trips client and server messages through msgpack + zod', () => {
    const hello = decodeClient(encodeClient(MsgType.Hello, { v: PROTOCOL_VERSION, token: 'abc.def', client: 'test' }));
    expect(hello).toEqual({ type: MsgType.Hello, data: { v: PROTOCOL_VERSION, token: 'abc.def', client: 'test' } });

    const join = decodeClient(encodeClient(MsgType.Join, { mode: 'create', type: 'private', capacity: 8 }));
    expect(join.data).toEqual({ mode: 'create', type: 'private', capacity: 8 });

    const rpc = decodeClient(encodeClient(MsgType.Rpc, { id: 7, m: 'shop.buyWeapon', idem: 'k-12345678', p: { weaponId: 'weapon:viper_9mm' } }));
    expect(rpc.data).toEqual({ id: 7, m: 'shop.buyWeapon', idem: 'k-12345678', p: { weaponId: 'weapon:viper_9mm' } });

    const joined = decodeServer(encodeServer(MsgType.Joined, {
      sessionId: 'sess_abcdefgh', type: 'public', code: null, capacity: 32, you: 3, resumed: false,
      players: [{ id: 3, accountId: '12', name: 'Rosa Vidal', appearance: DEFAULT_APPEARANCE, repLevel: 1 }],
      spawn: { p: [1, 2, 3], h: 0.5, snap: true }, health: 100, armor: 0,
    }));
    expect(joined.type).toBe(MsgType.Joined);
    // Optional fields that are undefined are omitted, not encoded as msgpack extensions.
    const evt = encodeServer(MsgType.Event, { k: 'ping', d: undefined });
    expect(() => scanMsgpack(evt, 1, evt.length)).not.toThrow();
    expect(decodeServer(evt).data).toEqual({ k: 'ping' });
  });

  it('rejects unknown keys, wrong types, bad versions of fields and unknown message types', () => {
    expect(() => decodeClient(frame(MsgType.Chat, { text: 'hi', admin: true }))).toThrow(/invalid/);
    expect(() => decodeClient(frame(MsgType.Chat, { text: 42 }))).toThrow(/invalid/);
    expect(() => decodeClient(frame(MsgType.Chat, { text: 'x'.repeat(LIMITS.maxChatChars + 1) }))).toThrow(/invalid/);
    expect(() => decodeClient(frame(MsgType.Ping, { t: Infinity }))).toThrow(/invalid/);
    expect(() => decodeClient(frame(MsgType.Ping, { t: NaN }))).toThrow(/invalid/);
    expect(() => decodeClient(frame(99, {}))).toThrow(/unknown_type/);
    // A server-only type sent by a client is unknown to the client decoder.
    expect(() => decodeClient(frame(MsgType.Welcome, {}))).toThrow(/unknown_type/);
    // Economy amounts can never be smuggled into an RPC envelope field.
    expect(() => decodeClient(frame(MsgType.Rpc, { id: 1, m: 'mission.complete', amount: 1e9 }))).toThrow(/invalid/);
  });

  it('rejects msgpack extensions, records, deep nesting and oversized frames before decoding', () => {
    // A msgpackr record definition (extension 0x72) would persist in a shared decoder.
    const recordPackr = new Packr({ useRecords: true });
    expect(() => decodeClient(frame(MsgType.Chat, { text: 'hi' }, recordPackr))).toThrow(/bad_msgpack/);
    // Dates/typed arrays/regexps are extension types.
    expect(() => decodeClient(frame(MsgType.Ping, { t: new Date() }, new Packr({ useRecords: false, moreTypes: true })))).toThrow(/bad_msgpack/);
    let deep: unknown = 1;
    for (let i = 0; i < 20; i++) deep = [deep];
    expect(() => decodeClient(frame(MsgType.Rpc, { id: 1, m: 'x', p: { a: deep } }))).toThrow(/nesting/);
    const big = new Uint8Array(LIMITS.maxClientMessageBytes + 1);
    big[0] = MsgType.Chat;
    expect(() => decodeClient(big)).toThrow(/too_large/);
    // Truncated and trailing bytes.
    const ok = encodeClient(MsgType.Chat, { text: 'hello' });
    expect(() => decodeClient(ok.subarray(0, ok.length - 1))).toThrow(ProtocolError);
    const trailing = new Uint8Array(ok.length + 1);
    trailing.set(ok);
    expect(() => decodeClient(trailing)).toThrow(/trailing/);
    // A map with non-string keys.
    const intKeys = new Uint8Array([MsgType.Chat, 0x81, 0x01, 0xa1, 0x61]);
    expect(() => decodeClient(intKeys)).toThrow(/keys must be strings/);
    // A declared string length beyond the buffer.
    const lying = new Uint8Array([MsgType.Chat, 0x81, 0xa4, 0x74, 0x65, 0x78, 0x74, 0xdb, 0xff, 0xff, 0xff, 0xff]);
    expect(() => decodeClient(lying)).toThrow(ProtocolError);
  });
});

describe('move codec', () => {
  it('round-trips on foot and driving, and measures its size', () => {
    const p = emptyPlayer();
    p.position = { x: -1520.337, y: 42.18, z: 803.9 };
    p.heading = 2.2;
    p.velocity = { x: 5.5, y: -0.2, z: 1.25 };
    p.gait = 2.5;
    p.weapon = 'weapon:viper_9mm';
    const m = moveFromSnapshot(p, emptyMove(), true, null);
    m.seq = 1234;
    m.clientTime = 987654;
    m.ackSnapshot = 777;
    m.correctionAck = 2;
    const w = new ByteWriter();
    const onFoot = encodeMove(w, m).toBytes();
    const back = decodeMove(onFoot, emptyMove());
    expect(back).toEqual(m);

    const v = emptyVehicle();
    v.position = { x: 10, y: 20, z: 30 };
    v.rotation = [0, 0.38268343, 0, 0.92387953];
    v.velocity = { x: 30, y: 0, z: -12 };
    v.throttle = 1;
    v.rpm = 6200;
    v.lights = true;
    p.mode = 'vehicle';
    const mv = moveFromSnapshot(p, emptyMove(), false, v);
    const driving = encodeMove(w.reset(), mv).toBytes();
    const backV = decodeMove(driving, emptyMove());
    expect(backV.hasVehicle).toBe(true);
    expect(backV.vRot).toBe(mv.vRot);
    expect(backV.weapon).toBeUndefined();
    console.info('[move sizes]', JSON.stringify({ onFootWithWeapon: onFoot.length, driving: driving.length }));
    expect(onFoot.length).toBeLessThan(48);
    expect(driving.length).toBeLessThan(64);
  });

  it('rejects malformed moves', () => {
    const w = new ByteWriter();
    const good = encodeMove(w, emptyMove()).toBytes();
    expect(() => decodeMove(good.subarray(0, good.length - 1), emptyMove())).toThrow(ProtocolError);
    const extra = new Uint8Array(good.length + 1);
    extra.set(good);
    expect(() => decodeMove(extra, emptyMove())).toThrow(/trailing/);
    const badMode = good.slice();
    // mode byte sits right after: type, 4 varints (1 byte each when 0), flags, 3 varints, u16, 3 varints
    badMode[1 + 4 + 1 + 3 + 2 + 3] = 9;
    expect(() => decodeMove(badMode, emptyMove())).toThrow(/bad_mode/);
    expect(() => decodeMove(new Uint8Array(300), emptyMove())).toThrow(/too_large/);
  });
});
