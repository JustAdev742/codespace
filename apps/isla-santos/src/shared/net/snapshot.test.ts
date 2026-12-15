import { describe, expect, it } from 'vitest';
import type { PlayerSnapshot, VehicleSnapshot } from '../../client/core/contracts';
import { ByteReader, ByteWriter, ProtocolError, unzigzag, zigzag } from './bytes';
import { MsgType } from './protocol';
import { dqHeading, packQuat, qHeading, unpackQuat } from './quant';
import {
  EntityFrame, PLAYER_STRIDE, SnapshotDecoder, VEHICLE_STRIDE, emptyPlayer, emptyVehicle,
  encodeSnapshot, quantisePlayer, quantiseVehicle, tuningToJson, type StringInterner, type StringSource,
} from './snapshot';

/** Session-style string table: interning plus per-viewer "already sent" tracking. */
class Strings implements StringInterner {
  readonly ids = new Map<string, number>();
  readonly texts: string[] = [''];
  intern(s: string): number {
    let id = this.ids.get(s);
    if (id === undefined) {
      id = this.texts.length;
      this.texts.push(s);
      this.ids.set(s, id);
    }
    return id;
  }
  viewer(): StringSource {
    const sent = new Set<number>();
    return {
      takeUnsent: (id) => {
        if (sent.has(id)) return null;
        sent.add(id);
        return this.texts[id]!;
      },
    };
  }
}

function player(x: number, z: number, opts: Partial<PlayerSnapshot> = {}): PlayerSnapshot {
  return {
    position: { x, y: 31.27, z }, heading: 1.2345, velocity: { x: 4.12, y: 0, z: -2.5 }, mode: 'onfoot', gait: 2,
    crouched: false, aiming: false, weapon: null, health: 100, armor: 0, vehicle: null, ...opts,
  };
}

function vehicle(x: number, z: number, opts: Partial<VehicleSnapshot> = {}): VehicleSnapshot {
  const h = 0.7;
  return {
    netId: '7', modelId: 'vehicle:sentinel_rx', seat: 0, position: { x, y: 30.5, z }, rotation: [0, Math.sin(h / 2), 0, Math.cos(h / 2)],
    velocity: { x: 18.2, y: 0.1, z: -9.4 }, steer: -0.3, throttle: 0.8, brake: 0, rpm: 4250, lights: true, siren: false, damage: 0.12,
    tuning: { paint: '#a01020', wheels: 3 }, ...opts,
  };
}

const ENC = new ByteWriter();

function encode(cur: EntityFrame, base: EntityFrame | null, src: StringSource): Uint8Array {
  ENC.reset();
  encodeSnapshot(ENC, MsgType.Snapshot, cur, base, src);
  return ENC.toBytes();
}

describe('bytes', () => {
  it('round-trips varints, zigzag and strings at the edges', () => {
    const w = new ByteWriter(4);
    const nums = [0, 1, 127, 128, 16383, 16384, 2 ** 31, 2 ** 32 - 1, Number.MAX_SAFE_INTEGER];
    for (const n of nums) w.varu(n);
    const signed = [0, -1, 1, -64, 63, -1e6, 1e6, -(2 ** 40)];
    for (const n of signed) w.vari(n);
    const strs = ['', 'pistol', 'ñandú 🚗', 'x'.repeat(300)];
    for (const s of strs) w.str(s);
    const r = new ByteReader(w.toBytes());
    for (const n of nums) expect(r.varu()).toBe(n);
    for (const n of signed) expect(r.vari()).toBe(n);
    for (const s of strs) expect(r.str(1000)).toBe(s);
    r.expectEnd();
    for (const n of [-5, 0, 5, 123456]) expect(unzigzag(zigzag(n))).toBe(n);
  });

  it('rejects truncated input, over-long varints and oversized strings', () => {
    expect(() => new ByteReader(new Uint8Array([0x80, 0x80])).varu()).toThrow(ProtocolError);
    expect(() => new ByteReader(new Uint8Array(9).fill(0xff)).varu()).toThrow(/varint/);
    const w = new ByteWriter().str('abcdef');
    expect(() => new ByteReader(w.toBytes()).str(3)).toThrow(/limit|exceeds/);
    expect(() => new ByteReader(new Uint8Array([2, 0xc3, 0x28])).str(10)).toThrow(/utf8/);
  });
});

describe('quantisation', () => {
  it('keeps headings within 0.006 degrees and wraps', () => {
    for (const h of [0, 0.001, 1.2345, Math.PI, 6.28, -0.5, 10]) {
      const back = dqHeading(qHeading(h));
      const norm = ((h % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      const err = Math.min(Math.abs(back - norm), 2 * Math.PI - Math.abs(back - norm));
      expect(err).toBeLessThan((0.006 * Math.PI) / 180 + 1e-9);
    }
  });

  it('packs quaternions with the smallest-three scheme to within 0.25 degrees', () => {
    const out: [number, number, number, number] = [0, 0, 0, 0];
    let worst = 0;
    for (let i = 0; i < 2000; i++) {
      // deterministic pseudo-random unit quaternions
      const a = Math.sin(i * 12.9898) * 43758.5453;
      const r = [a, a * 1.7, a * 2.3, a * 3.1].map((v) => (v - Math.floor(v)) * 2 - 1) as [number, number, number, number];
      const len = Math.hypot(...r);
      const q = r.map((v) => v / len) as [number, number, number, number];
      unpackQuat(packQuat(...q), out);
      const dot = Math.abs(q[0] * out[0] + q[1] * out[1] + q[2] * out[2] + q[3] * out[3]);
      const angle = 2 * Math.acos(Math.min(1, dot));
      worst = Math.max(worst, angle);
    }
    expect((worst * 180) / Math.PI).toBeLessThan(0.25);
  });
});

describe('snapshot codec', () => {
  it('round-trips a full snapshot to centimetre precision', () => {
    const strings = new Strings();
    const frame = new EntityFrame(4, 4);
    frame.seq = 1;
    frame.tick = 900;
    frame.ackMove = 44;
    const q = new Int32Array(PLAYER_STRIDE);
    const qv = new Int32Array(VEHICLE_STRIDE);
    const p1 = player(1234.567, -987.654, { weapon: 'weapon:viper_9mm', aiming: true, health: 87.5, armor: 40 });
    const v = vehicle(-2500.25, 4100.75);
    const p2 = player(-2500.25, 4100.75, { mode: 'vehicle', vehicle: { ...v, seat: 0 } });
    quantisePlayer(p1, strings, q);
    frame.addPlayer(3, q, 0);
    quantisePlayer(p2, strings, q);
    frame.addPlayer(9, q, 0);
    quantiseVehicle(v, strings, tuningToJson(v.tuning), qv);
    frame.addVehicle(7, qv, 0);

    const bytes = encode(frame, null, strings.viewer());
    const dec = new SnapshotDecoder();
    const got = dec.decode(bytes);
    expect(got.seq).toBe(1);
    expect(got.tick).toBe(900);
    expect(got.ackMove).toBe(44);
    expect(got.pCount).toBe(2);
    expect(got.vCount).toBe(1);

    const a = dec.readPlayer(got, got.findPlayer(3), emptyPlayer());
    expect(a.position.x).toBeCloseTo(1234.57, 5);
    expect(a.position.z).toBeCloseTo(-987.65, 5);
    expect(Math.abs(a.position.x - p1.position.x)).toBeLessThanOrEqual(0.005);
    expect(a.weapon).toBe('weapon:viper_9mm');
    expect(a.aiming).toBe(true);
    expect(a.health).toBe(87.5);
    expect(a.armor).toBe(40);
    expect(a.vehicle).toBeNull();

    const b = dec.readPlayer(got, got.findPlayer(9), emptyPlayer());
    expect(b.mode).toBe('vehicle');
    expect(b.vehicle).not.toBeNull();
    expect(b.vehicle!.netId).toBe('7');
    expect(b.vehicle!.modelId).toBe('vehicle:sentinel_rx');
    expect(b.vehicle!.rpm).toBe(4250);
    expect(b.vehicle!.lights).toBe(true);
    expect(b.vehicle!.tuning).toEqual({ paint: '#a01020', wheels: 3 });
    expect(b.vehicle!.steer).toBeCloseTo(-0.3, 2);
    expect(Math.abs(b.vehicle!.position.x - v.position.x)).toBeLessThanOrEqual(0.005);
    const yaw = 2 * Math.atan2(b.vehicle!.rotation[1], b.vehicle!.rotation[3]);
    expect(yaw).toBeCloseTo(0.7, 2);
  });

  it('sends only changes against the acknowledged baseline and handles add/remove', () => {
    const strings = new Strings();
    const view = strings.viewer();
    const dec = new SnapshotDecoder();
    const q = new Int32Array(PLAYER_STRIDE);
    const mk = (seq: number, players: Array<[number, PlayerSnapshot]>) => {
      const f = new EntityFrame();
      f.seq = seq;
      f.tick = seq * 3;
      for (const [id, p] of players) {
        quantisePlayer(p, strings, q);
        f.addPlayer(id, q, 0);
      }
      return f;
    };
    const f1 = mk(1, [[1, player(10, 10)], [2, player(20, 20)], [5, player(50, 50)]]);
    dec.decode(encode(f1, null, view));

    // Player 2 moves, 5 leaves, 8 joins; 1 is unchanged.
    const f2 = mk(2, [[1, player(10, 10)], [2, player(20.35, 19.8)], [8, player(80, 80)]]);
    const delta = encode(f2, f1, view);
    const got = dec.decode(delta);
    expect([...got.pIds.subarray(0, got.pCount)]).toEqual([1, 2, 8]);
    expect(dec.readPlayer(got, got.findPlayer(2), emptyPlayer()).position.x).toBeCloseTo(20.35, 5);
    expect(dec.readPlayer(got, got.findPlayer(1), emptyPlayer()).position.x).toBeCloseTo(10, 5);

    // Nothing changed: a delta is just the header (no entity bytes).
    const f3 = mk(3, [[1, player(10, 10)], [2, player(20.35, 19.8)], [8, player(80, 80)]]);
    const idle = encode(f3, f2, view);
    expect(idle.length).toBeLessThanOrEqual(10);
    dec.decode(idle);
  });

  it('rejects malformed or inconsistent snapshots', () => {
    const strings = new Strings();
    const dec = new SnapshotDecoder();
    const q = new Int32Array(PLAYER_STRIDE);
    const f = new EntityFrame();
    f.seq = 5;
    quantisePlayer(player(1, 2), strings, q);
    f.addPlayer(1, q, 0);
    const full = encode(f, null, strings.viewer());
    // Truncated
    expect(() => new SnapshotDecoder().decode(full.subarray(0, full.length - 2))).toThrow(ProtocolError);
    // Trailing garbage
    const longer = new Uint8Array(full.length + 1);
    longer.set(full);
    expect(() => new SnapshotDecoder().decode(longer)).toThrow(/trailing/);
    // Delta against a baseline the client never had
    const g = new EntityFrame();
    g.seq = 9;
    g.addPlayer(1, q, 0);
    const base = new EntityFrame();
    base.seq = 4;
    base.addPlayer(1, q, 0);
    expect(() => dec.decode(encode(g, base, strings.viewer()))).toThrow(/baseline/);
    // Replayed / stale sequence
    dec.decode(full);
    expect(() => dec.decode(full)).toThrow(/stale/);
  });

  it('measures snapshot sizes (bytes per entity)', () => {
    // Sizes recorded in docs/NETWORK.md. A walking player at 20 Hz; the baseline lags 4 snapshots
    // (200 ms, a typical ack delay), which is the realistic delta case.
    const strings = new Strings();
    const view = strings.viewer();
    const q = new Int32Array(PLAYER_STRIDE);
    const qv = new Int32Array(VEHICLE_STRIDE);
    const frameAt = (seq: number, t: number, n: number, withVehicles: boolean) => {
      const f = new EntityFrame(n, n);
      f.seq = seq;
      f.tick = seq;
      for (let i = 1; i <= n; i++) {
        const heading = 0.3 * i + t * 0.2;
        const px = 100 * i + Math.sin(heading) * 1.4 * t * (withVehicles ? 15 : 1);
        const pz = -50 * i - Math.cos(heading) * 1.4 * t * (withVehicles ? 15 : 1);
        if (withVehicles) {
          const v = vehicle(px, pz, { netId: String(i), velocity: { x: 15 * Math.sin(heading), y: 0, z: -15 * Math.cos(heading) }, rotation: [0, Math.sin(heading / 2), 0, Math.cos(heading / 2)], rpm: 3000 + 100 * Math.sin(t) });
          quantiseVehicle(v, strings, tuningToJson(v.tuning), qv);
          f.addVehicle(i, qv, 0);
          quantisePlayer(player(px, pz, { mode: 'vehicle', heading, vehicle: { ...v, seat: 0 } }), strings, q);
        } else {
          quantisePlayer(player(px, pz, { heading, velocity: { x: 1.4 * Math.sin(heading), y: 0, z: -1.4 * Math.cos(heading) } }), strings, q);
        }
        f.addPlayer(i, q, 0);
      }
      return f;
    };
    const sizes: Record<string, number> = {};
    for (const [label, withVehicles] of [['onfoot', false], ['driving', true]] as const) {
      const n = 32;
      const full = encode(frameAt(1, 0, n, withVehicles), null, view).length;
      const base = frameAt(10, 0.45, n, withVehicles);
      const cur = frameAt(14, 0.65, n, withVehicles);
      const delta = encode(cur, base, view).length;
      sizes[`${label}.full.perEntity`] = Math.round((full / n) * 10) / 10;
      sizes[`${label}.delta.perEntity`] = Math.round((delta / n) * 10) / 10;
    }
    console.info('[snapshot sizes]', JSON.stringify(sizes));
    expect(sizes['onfoot.delta.perEntity']!).toBeLessThan(sizes['onfoot.full.perEntity']!);
    expect(sizes['onfoot.delta.perEntity']!).toBeLessThan(14);
    expect(sizes['driving.delta.perEntity']!).toBeLessThan(32);
  });

  it('decodes frames from the baseline ring after many snapshots', () => {
    const strings = new Strings();
    const view = strings.viewer();
    const dec = new SnapshotDecoder();
    const q = new Int32Array(PLAYER_STRIDE);
    const frames: EntityFrame[] = [];
    let acked: EntityFrame | null = null;
    for (let s = 1; s <= 200; s++) {
      const f = new EntityFrame();
      f.seq = s;
      quantisePlayer(player(s * 0.37, -s * 0.21), strings, q);
      f.addPlayer(1, q, 0);
      if (s % 7 === 0) {
        quantisePlayer(player(5, 5), strings, q);
        f.addPlayer(4, q, 0);
      }
      frames.push(f);
      const got = dec.decode(encode(f, acked, view));
      expect(dec.readPlayer(got, got.findPlayer(1), emptyPlayer()).position.x).toBeCloseTo(s * 0.37, 5);
      expect(got.findPlayer(4) >= 0).toBe(s % 7 === 0);
      // The client acks every 3rd snapshot; the server always uses the newest ack.
      if (s % 3 === 0) acked = f;
    }
    void emptyVehicle;
  });
});
