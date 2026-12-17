import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { bytesOf } from './fakes';
import { Sha256, sha256Hex } from './sha256';

const text = (s: string) => new TextEncoder().encode(s);

describe('sha256', () => {
  it('matches the FIPS 180-4 test vectors', () => {
    expect(sha256Hex(text(''))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex(text('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex(text('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
    const million = new Uint8Array(1_000_000).fill(0x61);
    expect(sha256Hex(million)).toBe('cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
  });

  it('gives the same digest however the data is split, and agrees with node:crypto', () => {
    const data = bytesOf(200_003, 7);
    const expected = createHash('sha256').update(data).digest('hex');
    for (const sizes of [[1], [63, 1, 64, 65], [4096], [1_000_000]]) {
      const hasher = new Sha256();
      let at = 0;
      let i = 0;
      while (at < data.length) {
        const n = sizes[i++ % sizes.length]!;
        hasher.update(data.subarray(at, at + n));
        at += n;
      }
      expect(hasher.digestHex()).toBe(expected);
    }
  });

  it('carries on from a saved state, as a resumed download does', () => {
    const data = bytesOf(100_000, 3);
    const first = new Sha256().update(data.subarray(0, 33_333));
    const saved = JSON.parse(JSON.stringify(first.exportState()));
    const resumed = Sha256.fromState(saved).update(data.subarray(33_333));
    expect(resumed.digestHex()).toBe(sha256Hex(data));
  });

  it('refuses a state that does not add up', () => {
    expect(() => Sha256.fromState({ h: [1, 2, 3], pending: [], length: 0 })).toThrow();
    expect(() => Sha256.fromState({ h: [0, 0, 0, 0, 0, 0, 0, 0], pending: [1, 2], length: 64 })).toThrow();
  });
});
