import { describe, expect, it } from 'vitest';
import type { PlayerSnapshot } from '../core/contracts';
import { ByteWriter } from '../../shared/net/bytes';
import { MsgType } from '../../shared/net/protocol';
import { EntityFrame, PLAYER_STRIDE, SnapshotDecoder, emptyPlayer, encodeSnapshot, quantisePlayer } from '../../shared/net/snapshot';
import { angleDelta, HISTORY, RemoteHistory } from './interp';

function at(x: number, z: number, heading = 0, vx = 0, vz = 0): PlayerSnapshot {
  const s = emptyPlayer();
  s.position.x = x;
  s.position.z = z;
  s.heading = heading;
  s.velocity.x = vx;
  s.velocity.z = vz;
  s.health = 100;
  return s;
}

describe('RemoteHistory', () => {
  it('interpolates position and heading between the samples around the render time', () => {
    const h = new RemoteHistory();
    h.pushState(at(0, 0, 0, 10, 0), 1_000);
    h.pushState(at(10, 0, 0.5, 10, 0), 2_000);
    const out = emptyPlayer();
    expect(h.sample(1_250, out)).toBe(true);
    expect(out.position.x).toBeCloseTo(2.5, 6);
    expect(out.heading).toBeCloseTo(0.125, 6);
    expect(h.extrapolating).toBe(false);
  });

  it('turns the short way across north (heading wraps at 2 pi)', () => {
    const h = new RemoteHistory();
    h.pushState(at(0, 0, Math.PI * 2 - 0.1), 0);
    h.pushState(at(0, 0, 0.1), 100);
    const out = emptyPlayer();
    h.sample(50, out);
    expect(Math.abs(angleDelta(0, out.heading))).toBeLessThan(1e-6);
  });

  it('extrapolates along the last velocity for at most maxExtrapolationMs, then holds', () => {
    const h = new RemoteHistory(250);
    h.pushState(at(0, 0, 0, 4, 0), 0);
    h.pushState(at(4, 0, 0, 4, 0), 1_000);
    const out = emptyPlayer();
    h.sample(1_100, out);
    expect(h.extrapolating).toBe(true);
    expect(out.position.x).toBeCloseTo(4.4, 6);
    h.sample(5_000, out);
    expect(out.position.x).toBeCloseTo(5, 6); // 250 ms at 4 m/s, no further
  });

  it('ignores late or duplicate samples and keeps the newest HISTORY', () => {
    const h = new RemoteHistory();
    h.pushState(at(1, 0), 100);
    h.pushState(at(9, 0), 50); // older than the newest: dropped
    expect(h.count).toBe(1);
    for (let i = 0; i < HISTORY + 10; i++) h.pushState(at(i, 0), 200 + i * 10);
    expect(h.count).toBe(HISTORY);
    const out = emptyPlayer();
    h.sample(0, out); // before the oldest kept sample: clamps to it
    expect(out.position.x).toBe(10);
    expect(h.newestTime).toBe(200 + (HISTORY + 9) * 10);
  });

  it('interpolates real decoded snapshots and skips repeats of a far player', () => {
    const strings = { intern: () => 0 };
    const unsent = { takeUnsent: () => null };
    const dec = new SnapshotDecoder();
    const w = new ByteWriter(1024);
    const q = new Int32Array(PLAYER_STRIDE);
    const h = new RemoteHistory();
    const send = (seq: number, x: number, moving: boolean): EntityFrame => {
      const f = new EntityFrame();
      f.seq = seq;
      f.tick = seq * 3;
      quantisePlayer(at(x, 5, 0, moving ? 6 : 0, 0), strings, q);
      f.addPlayer(7, q, 0);
      w.reset();
      encodeSnapshot(w, MsgType.Snapshot, f, null, unsent);
      return dec.decode(w.toBytes());
    };
    h.push(dec, send(1, 0, true), 0, 1_000, 0);
    h.push(dec, send(2, 0.6, true), 0, 1_100, 100); // 100 ms later at 6 m/s
    h.push(dec, send(3, 0.6, true), 0, 1_200, 200); // the server repeated a far player's state: skipped
    expect(h.count).toBe(2);
    const out = emptyPlayer();
    h.sample(1_050, out);
    expect(out.position.x).toBeCloseTo(0.3, 2);
    expect(out.position.z).toBeCloseTo(5, 2);
    expect(out.velocity.x).toBeCloseTo(6, 1);
  });
});
